import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { App, applicationDefault, cert, getApps, initializeApp, ServiceAccount } from 'firebase-admin/app';
import { DecodedIdToken, getAuth } from 'firebase-admin/auth';
import { Firestore, getFirestore } from 'firebase-admin/firestore';
import { AiTimeoutError, withTimeout } from './aiTimeout.ts';
import { extractSyllabusFromImage } from './syllabusExtraction.ts';

export { AiTimeoutError, withTimeout };

export const MAX_JSON_PAYLOAD_BYTES = 15 * 1024 * 1024; // 15 MB raw JSON cap for <=10 MB base64 uploads
export const ALLOWED_SYLLABUS_STAFF_ROLES = new Set(['faculty', 'hod', 'admin']);
const ADMIN_EMAILS = new Set(['principal@academiccore.edu', 'admin@academiccore.edu']);
const ADMIN_APP_NAME = 'academiccore-serverless-security';
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Resolves a Firebase service account path safely against the project root when relative.
 */
export function resolveServiceAccountFilePath(
  rawPath: string,
  baseDir = PROJECT_ROOT
): string {
  const cleaned = rawPath.trim().replace(/^["']|["']$/g, '');
  if (!cleaned) return '';
  const resolved = path.isAbsolute(cleaned)
    ? path.normalize(cleaned)
    : path.resolve(baseDir, cleaned);
  if (!path.isAbsolute(cleaned)) {
    const rel = path.relative(baseDir, resolved);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new AuthConfigurationError('Configured Firebase credentials path escapes project root.');
    }
  }
  return resolved;
}

export interface HttpResult {
  statusCode: number;
  body: Record<string, any>;
  headers?: Record<string, string>;
}

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

/**
 * In-memory sliding-window rate limiter with bounded stale-key eviction.
 */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly maxKeys = 5000
  ) {}

  consume(key: string, nowMs = Date.now()): RateLimitDecision {
    const cutoff = nowMs - this.windowMs;
    const recent = (this.hits.get(key) || []).filter(ts => ts > cutoff);

    if (recent.length >= this.maxRequests) {
      this.hits.set(key, recent);
      const oldestActive = recent[0];
      const retryAfterMs = Math.max(1000, oldestActive + this.windowMs - nowMs);
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000)
      };
    }

    recent.push(nowMs);
    this.hits.set(key, recent);

    if (this.hits.size > this.maxKeys) {
      this.evictStale(cutoff);
    }

    return { allowed: true, retryAfterSeconds: 0 };
  }

  private evictStale(cutoff: number): void {
    for (const [entryKey, timestamps] of this.hits.entries()) {
      const active = timestamps.filter(ts => ts > cutoff);
      if (active.length === 0) {
        this.hits.delete(entryKey);
      } else {
        this.hits.set(entryKey, active);
      }
    }
  }
}

const uidRateLimiter = new SlidingWindowRateLimiter(10, 60_000);
const ipRateLimiter = new SlidingWindowRateLimiter(25, 60_000);

export interface AdminServices {
  verifyIdToken: (token: string, checkRevoked?: boolean) => Promise<DecodedIdToken>;
  db: Pick<Firestore, 'collection'>;
}

export class AuthConfigurationError extends Error {}

function parseServiceAccountJson(raw: string): ServiceAccount {
  const trimmed = raw.trim();
  const decoded = trimmed.startsWith('{')
    ? trimmed
    : Buffer.from(trimmed, 'base64').toString('utf-8');
  return JSON.parse(decoded) as ServiceAccount;
}

function readDefaultProjectId(): string | undefined {
  try {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const configPath = path.resolve(dir, '..', 'firebase-applet-config.json');
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    return typeof parsed?.projectId === 'string' ? parsed.projectId : undefined;
  } catch {
    return undefined;
  }
}

function getOrInitializeAdminApp(env: Record<string, string | undefined>): App {
  const existing = getApps().find(app => app.name === ADMIN_APP_NAME);
  if (existing) return existing;

  const projectId =
    env.FIREBASE_PROJECT_ID ||
    env.VITE_FIREBASE_PROJECT_ID ||
    readDefaultProjectId();

  const rawJson =
    env.FIREBASE_CREDENTIALS_JSON ||
    env.FIREBASE_SERVICE_ACCOUNT_JSON ||
    env.FIREBASE_SERVICE_ACCOUNT_BASE64;
  if (rawJson && rawJson.trim()) {
    return initializeApp(
      {
        credential: cert(parseServiceAccountJson(rawJson)),
        projectId
      },
      ADMIN_APP_NAME
    );
  }

  const credPath = env.FIREBASE_SERVICE_ACCOUNT_PATH || env.GOOGLE_APPLICATION_CREDENTIALS;
  if (credPath && credPath.trim()) {
    const resolvedPath = resolveServiceAccountFilePath(credPath);
    if (!resolvedPath || !fs.existsSync(resolvedPath)) {
      throw new AuthConfigurationError('Configured Firebase credentials file was not found.');
    }
    const fileJson = fs.readFileSync(resolvedPath, 'utf-8');
    return initializeApp(
      {
        credential: cert(JSON.parse(fileJson) as ServiceAccount),
        projectId
      },
      ADMIN_APP_NAME
    );
  }

  try {
    return initializeApp(
      {
        credential: applicationDefault(),
        projectId
      },
      ADMIN_APP_NAME
    );
  } catch {
    throw new AuthConfigurationError('Firebase Admin credentials are not configured.');
  }
}

export function getFirebaseAdminServices(
  env: Record<string, string | undefined> = process.env
): AdminServices {
  const app = getOrInitializeAdminApp(env);
  const auth = getAuth(app);
  const db = getFirestore(app);
  return {
    verifyIdToken: (token: string, checkRevoked = true) => auth.verifyIdToken(token, checkRevoked),
    db
  };
}

/**
 * Extracts and validates the `Bearer <jwt>` token from an HTTP Authorization header.
 */
export function extractBearerToken(authorizationHeader?: string | string[]): string | null {
  const header = Array.isArray(authorizationHeader) ? authorizationHeader[0] : authorizationHeader;
  if (!header || typeof header !== 'string') return null;

  const match = header.trim().match(/^Bearer\s+([A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+)$/i);
  return match ? match[1] : null;
}

/**
 * Resolves a verified caller's role from custom claims, admin emails, or Firestore `users` with fail-closed ambiguity checks.
 */
export async function resolveCallerRole(
  decodedToken: Pick<DecodedIdToken, 'uid' | 'email' | 'email_verified'> & Record<string, any>,
  db: Pick<Firestore, 'collection'>
): Promise<{ role: string; userDocId: string } | null> {
  const email = typeof decodedToken.email === 'string' ? decodedToken.email.trim().toLowerCase() : '';
  const emailVerified = decodedToken.email_verified !== false;

  if (
    decodedToken.role === 'admin' ||
    decodedToken.admin === true ||
    (emailVerified && email && ADMIN_EMAILS.has(email))
  ) {
    return { role: 'admin', userDocId: decodedToken.uid };
  }

  const usersCol = db.collection('users');

  const directSnap = await usersCol.doc(decodedToken.uid).get();
  if (directSnap.exists) {
    const role = String(directSnap.data()?.role || '').trim().toLowerCase();
    return role ? { role, userDocId: directSnap.id } : null;
  }

  const uidQuerySnap = await usersCol.where('uid', '==', decodedToken.uid).limit(2).get();
  if (uidQuerySnap.docs.length > 1) {
    // Fail closed if multiple AcademicCore user documents claim the same Auth UID
    return null;
  }
  if (uidQuerySnap.docs.length === 1) {
    const docSnap = uidQuerySnap.docs[0];
    const role = String(docSnap.data()?.role || '').trim().toLowerCase();
    return role ? { role, userDocId: docSnap.id } : null;
  }

  if (email && emailVerified) {
    const emailQuerySnap = await usersCol.where('email', '==', email).limit(2).get();
    if (emailQuerySnap.docs.length === 1) {
      const docSnap = emailQuerySnap.docs[0];
      const role = String(docSnap.data()?.role || '').trim().toLowerCase();
      return role ? { role, userDocId: docSnap.id } : null;
    }
  }

  return null;
}

export interface ExtractSyllabusSecurityDeps {
  adminServices?: AdminServices;
  extractFn?: typeof extractSyllabusFromImage;
  uidLimiter?: SlidingWindowRateLimiter;
  ipLimiter?: SlidingWindowRateLimiter;
  env?: Record<string, string | undefined>;
}

/**
 * Authenticates, authorizes (faculty/hod/admin), rate-limits, validates, and delegates syllabus extraction.
 */
export async function executeSecuredSyllabusExtraction(
  params: {
    method?: string;
    headers: Record<string, string | string[] | undefined>;
    body: unknown;
    clientIp?: string;
    rawByteLength?: number;
  },
  deps: ExtractSyllabusSecurityDeps = {}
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

  if (typeof params.rawByteLength === 'number' && params.rawByteLength > MAX_JSON_PAYLOAD_BYTES) {
    return {
      statusCode: 413,
      body: { ok: false, error: 'Payload exceeds maximum allowed upload size.' }
    };
  }

  const bearerToken = extractBearerToken(params.headers['authorization']);
  if (!bearerToken) {
    return {
      statusCode: 401,
      body: { ok: false, error: 'Authentication required. Please sign in and retry.' }
    };
  }

  let services: AdminServices;
  try {
    services = deps.adminServices || getFirebaseAdminServices(deps.env || process.env);
  } catch (err) {
    console.warn('[APISecurity] Admin initialization unavailable:', err instanceof Error ? err.message : 'error');
    return {
      statusCode: 503,
      body: { ok: false, error: 'Authentication service is temporarily unavailable.' }
    };
  }

function decodeJwtClaimsForDiagnostics(token: string): {
  aud?: string;
  iss?: string;
  exp?: number;
  iat?: number;
} {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return {};
    const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
    const parsed = JSON.parse(payloadJson);
    return {
      aud: typeof parsed?.aud === 'string' ? parsed.aud : undefined,
      iss: typeof parsed?.iss === 'string' ? parsed.iss : undefined,
      exp: typeof parsed?.exp === 'number' ? parsed.exp : undefined,
      iat: typeof parsed?.iat === 'number' ? parsed.iat : undefined,
    };
  } catch {
    return {};
  }
}

  let decodedToken: DecodedIdToken;
  try {
    decodedToken = await services.verifyIdToken(bearerToken, true);
  } catch (err: any) {
    const claims = decodeJwtClaimsForDiagnostics(bearerToken);
    console.warn('[APISecurity] verifyIdToken failed:', {
      code: typeof err?.code === 'string' ? err.code : 'unknown',
      message: typeof err?.message === 'string' ? err.message.slice(0, 250) : 'Unknown verification error',
      tokenAud: claims.aud,
      tokenIss: claims.iss,
      tokenExpired: typeof claims.exp === 'number' ? claims.exp * 1000 < Date.now() : undefined,
      expectedProjectId:
        (deps.env || process.env).FIREBASE_PROJECT_ID ||
        (deps.env || process.env).VITE_FIREBASE_PROJECT_ID ||
        readDefaultProjectId(),
    });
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

  if (!callerProfile || !ALLOWED_SYLLABUS_STAFF_ROLES.has(callerProfile.role)) {
    return {
      statusCode: 403,
      body: {
        ok: false,
        error: 'Access denied. Only authorized faculty, HOD, or admin staff can extract syllabi.'
      }
    };
  }

  const activeUidLimiter = deps.uidLimiter || uidRateLimiter;
  const activeIpLimiter = deps.ipLimiter || ipRateLimiter;

  const uidDecision = activeUidLimiter.consume(`extract-syllabus:${decodedToken.uid}`);
  if (!uidDecision.allowed) {
    return {
      statusCode: 429,
      headers: { 'Retry-After': String(uidDecision.retryAfterSeconds) },
      body: { ok: false, error: 'Rate limit exceeded. Please wait before retrying.' }
    };
  }

  if (params.clientIp) {
    const ipDecision = activeIpLimiter.consume(`extract-syllabus:${params.clientIp}`);
    if (!ipDecision.allowed) {
      return {
        statusCode: 429,
        headers: { 'Retry-After': String(ipDecision.retryAfterSeconds) },
        body: { ok: false, error: 'Too many requests from this network. Please retry shortly.' }
      };
    }
  }

  if (!params.body || typeof params.body !== 'object' || Array.isArray(params.body)) {
    return { statusCode: 400, body: { ok: false, error: 'Malformed JSON request body.' } };
  }

  // Bind verified Firebase Auth UID so untrusted body fields cannot spoof another teacher ID
  const sanitizedPayload = {
    ...(params.body as Record<string, any>),
    teacherId: callerProfile.userDocId || decodedToken.uid
  };

  const env = deps.env || process.env;
  const geminiApiKey = env.GEMINI_API_KEY || '';
  const extractFn = deps.extractFn || extractSyllabusFromImage;
  const extractionResult = await extractFn(sanitizedPayload, geminiApiKey);
  return {
    statusCode: extractionResult.statusCode,
    body: extractionResult.body
  };
}

export function extractClientIp(
  headers: Record<string, string | string[] | undefined>,
  remoteAddress?: string
): string | undefined {
  const forwarded = headers['x-forwarded-for'];
  const firstForwarded = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (firstForwarded && typeof firstForwarded === 'string') {
    const candidate = firstForwarded.split(',')[0].trim();
    if (candidate) return candidate;
  }
  return remoteAddress;
}

/**
 * Shared Node HTTP POST JSON dispatcher used by Vite dev API middlewares.
 */
export function handleNodeJsonPost(
  req: IncomingMessage,
  res: ServerResponse,
  maxBytes: number,
  executor: (params: {
    method?: string;
    headers: Record<string, string | string[] | undefined>;
    body: unknown;
    rawByteLength: number;
    clientIp?: string;
  }) => Promise<HttpResult>,
  unexpectedErrorMessage = 'Unexpected server error while processing API request.'
): void {
  const sendJson = (statusCode: number, body: Record<string, any>, extraHeaders?: Record<string, string>) => {
    if (res.writableEnded) return;
    res.statusCode = statusCode;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    if (extraHeaders) {
      for (const [k, v] of Object.entries(extraHeaders)) {
        res.setHeader(k, v);
      }
    }
    res.end(JSON.stringify(body));
  };

  if ((req.method || '').toUpperCase() !== 'POST') {
    sendJson(405, { ok: false, error: 'Method not allowed. Use POST.' });
    return;
  }

  const contentLengthHeader = Number(req.headers['content-length'] || 0);
  if (Number.isFinite(contentLengthHeader) && contentLengthHeader > maxBytes) {
    sendJson(413, { ok: false, error: 'Payload exceeds maximum allowed upload size.' });
    req.destroy();
    return;
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;

  req.on('data', (chunk: Buffer) => {
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) {
      sendJson(413, { ok: false, error: 'Payload exceeds maximum allowed upload size.' });
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });

  req.on('end', async () => {
    if (res.writableEnded) return;
    let parsedBody: unknown;
    try {
      const rawBody = Buffer.concat(chunks).toString('utf-8');
      parsedBody = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      sendJson(400, { ok: false, error: 'Malformed JSON request body.' });
      return;
    }

    try {
      const result = await executor({
        method: req.method,
        headers: req.headers,
        body: parsedBody,
        rawByteLength: totalBytes,
        clientIp: extractClientIp(req.headers, req.socket?.remoteAddress)
      });
      sendJson(result.statusCode, result.body, result.headers);
    } catch {
      sendJson(500, { ok: false, error: unexpectedErrorMessage });
    }
  });

  req.on('error', () => {
    sendJson(400, { ok: false, error: 'Request stream interrupted.' });
  });
}

/**
 * Shared Node HTTP middleware handler for Vite dev server /api/extract-syllabus.
 */
export function handleNodeSyllabusRequest(
  req: IncomingMessage,
  res: ServerResponse,
  env: Record<string, string | undefined>
): void {
  handleNodeJsonPost(
    req,
    res,
    MAX_JSON_PAYLOAD_BYTES,
    (params) => executeSecuredSyllabusExtraction(params, { env }),
    'Unexpected server error while processing syllabus extraction.'
  );
}
