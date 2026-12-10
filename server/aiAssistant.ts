import type { IncomingMessage, ServerResponse } from 'node:http';
import { GoogleGenAI } from '@google/genai';
import { DecodedIdToken } from 'firebase-admin/auth';
import {
  AdminServices,
  extractBearerToken,
  getFirebaseAdminServices,
  handleNodeJsonPost,
  HttpResult,
  resolveCallerRole,
  SlidingWindowRateLimiter
} from './apiSecurity.ts';

export const MAX_AI_ASSISTANT_PAYLOAD_BYTES = 128 * 1024; // 128 KB JSON cap

export const ALLOWED_AI_ASSISTANT_ROLES = new Set([
  'admin',
  'hod',
  'faculty',
  'lab_assistant',
  'caretaker',
  'security_guard',
  'associate_dean',
  'student'
]);

const assistantUidRateLimiter = new SlidingWindowRateLimiter(20, 60_000);
const assistantIpRateLimiter = new SlidingWindowRateLimiter(40, 60_000);

export interface AiAssistantDeps {
  adminServices?: AdminServices;
  uidLimiter?: SlidingWindowRateLimiter;
  ipLimiter?: SlidingWindowRateLimiter;
  env?: Record<string, string | undefined>;
  generateTextFn?: (prompt: string, apiKey: string) => Promise<string>;
}

async function generateWithGeminiServer(prompt: string, apiKey: string): Promise<string> {
  const ai = new GoogleGenAI({ apiKey });
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: prompt
  });
  return (response.text || '').trim();
}

/**
 * Authenticates caller via Firebase ID token, enforces role & rate limits, and invokes Gemini server-side only.
 */
export async function executeSecuredAiAssistant(
  params: {
    method?: string;
    headers: Record<string, string | string[] | undefined>;
    body: unknown;
    clientIp?: string;
    rawByteLength?: number;
  },
  deps: AiAssistantDeps = {}
): Promise<HttpResult> {
  if ((params.method || '').toUpperCase() !== 'POST') {
    return { statusCode: 405, body: { ok: false, error: 'Method not allowed. Use POST.' } };
  }

  const contentTypeRaw = params.headers['content-type'];
  const contentType = Array.isArray(contentTypeRaw) ? contentTypeRaw[0] : contentTypeRaw;
  if (contentType && !contentType.toLowerCase().includes('application/json')) {
    return {
      statusCode: 415,
      body: { ok: false, error: 'Unsupported Media Type. Expected application/json.' }
    };
  }

  if (typeof params.rawByteLength === 'number' && params.rawByteLength > MAX_AI_ASSISTANT_PAYLOAD_BYTES) {
    return {
      statusCode: 413,
      body: { ok: false, error: 'AI prompt payload exceeds maximum allowed size.' }
    };
  }

  const bearerToken = extractBearerToken(params.headers['authorization']);
  if (!bearerToken) {
    return {
      statusCode: 401,
      body: { ok: false, error: 'Authentication required to use live AI assistance.' }
    };
  }

  let services: AdminServices;
  try {
    services = deps.adminServices || getFirebaseAdminServices(deps.env || process.env);
  } catch {
    return {
      statusCode: 503,
      body: { ok: false, error: 'Authentication service is temporarily unavailable.' }
    };
  }

  let decodedToken: DecodedIdToken;
  try {
    decodedToken = await services.verifyIdToken(bearerToken, true);
  } catch {
    return {
      statusCode: 401,
      body: { ok: false, error: 'Invalid, expired, or revoked authentication session.' }
    };
  }

  let callerProfile: { role: string; userDocId: string } | null = null;
  try {
    callerProfile = await resolveCallerRole(decodedToken, services.db);
  } catch {
    return {
      statusCode: 503,
      body: { ok: false, error: 'Unable to verify caller authorization right now.' }
    };
  }

  if (!callerProfile || !ALLOWED_AI_ASSISTANT_ROLES.has(callerProfile.role)) {
    return {
      statusCode: 403,
      body: { ok: false, error: 'Access denied. Valid institutional account role required.' }
    };
  }

  const activeUidLimiter = deps.uidLimiter || assistantUidRateLimiter;
  const activeIpLimiter = deps.ipLimiter || assistantIpRateLimiter;

  const uidDecision = activeUidLimiter.consume(`ai-assistant:${decodedToken.uid}`);
  if (!uidDecision.allowed) {
    return {
      statusCode: 429,
      headers: { 'Retry-After': String(uidDecision.retryAfterSeconds) },
      body: { ok: false, error: 'AI rate limit exceeded. Please wait briefly before retrying.' }
    };
  }

  if (params.clientIp) {
    const ipDecision = activeIpLimiter.consume(`ai-assistant:${params.clientIp}`);
    if (!ipDecision.allowed) {
      return {
        statusCode: 429,
        headers: { 'Retry-After': String(ipDecision.retryAfterSeconds) },
        body: { ok: false, error: 'Too many AI requests from this network. Please retry shortly.' }
      };
    }
  }

  if (!params.body || typeof params.body !== 'object' || Array.isArray(params.body)) {
    return { statusCode: 400, body: { ok: false, error: 'Malformed JSON request body.' } };
  }

  const body = params.body as Record<string, unknown>;
  const mode = body.mode === 'companion' || body.mode === 'intelligence' ? body.mode : 'copilot';
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';

  if (!prompt || prompt.length > 8000) {
    return {
      statusCode: 400,
      body: { ok: false, error: 'A prompt between 1 and 8000 characters is required.' }
    };
  }

  const env = deps.env || process.env;
  const geminiApiKey = (env.GEMINI_API_KEY || '').trim();
  if (!geminiApiKey) {
    return {
      statusCode: 503,
      body: {
        ok: false,
        error: 'Live AI service is not configured on the server (missing GEMINI_API_KEY).'
      }
    };
  }

  const systemGuidance =
    typeof body.systemPrompt === 'string' && body.systemPrompt.trim()
      ? body.systemPrompt.trim().slice(0, 6000)
      : `You are the AcademicCore AI Assistant. Verified user role: "${callerProfile.role}". Respond concisely and accurately.`;

  const historyEntries = Array.isArray(body.history)
    ? body.history
        .slice(-6)
        .filter((item: any) => item && typeof item.text === 'string' && item.text.trim())
        .map((item: any) => `${item.sender === 'user' ? 'User' : 'Assistant'}: ${String(item.text).trim().slice(0, 1200)}`)
        .join('\n\n')
    : '';

  const assembledPrompt =
    mode === 'copilot'
      ? `${systemGuidance}\n\nUser prompt: ${prompt}`
      : `${systemGuidance}\n\nCONVERSATION HISTORY:\n${historyEntries}\n\nCurrent Query: ${prompt}`;

  try {
    const generator = deps.generateTextFn || generateWithGeminiServer;
    const text = await generator(assembledPrompt, geminiApiKey);
    if (!text || !text.trim()) {
      return {
        statusCode: 502,
        body: { ok: false, error: 'AI assistant returned an empty response.' }
      };
    }
    return {
      statusCode: 200,
      body: { ok: true, data: { text: text.trim() } }
    };
  } catch {
    return {
      statusCode: 502,
      body: { ok: false, error: 'Live AI service encountered an upstream error.' }
    };
  }
}

export function handleNodeAiAssistantRequest(
  req: IncomingMessage,
  res: ServerResponse,
  env: Record<string, string | undefined>
): void {
  handleNodeJsonPost(
    req,
    res,
    MAX_AI_ASSISTANT_PAYLOAD_BYTES,
    (params) => executeSecuredAiAssistant(params, { env }),
    'Unexpected server error while processing AI assistant request.'
  );
}
