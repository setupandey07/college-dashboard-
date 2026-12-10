import { auth } from '../lib/firebase';

export interface AiChatHistoryTurn {
  role: 'user' | 'model';
  text: string;
}

export interface AiAssistantClientRequest {
  mode: 'copilot' | 'companion' | 'intelligence';
  prompt: string;
  systemPrompt?: string;
  history?: Array<{ role?: 'user' | 'model'; sender?: string; text: string }>;
}

export interface AiAssistantClientResult {
  ok: boolean;
  text: string | null;
  source: 'live' | 'offline';
  errorMessage?: string;
}

const MAX_CLIENT_HISTORY_TURNS = 8;

export function normalizeClientChatHistory(
  history?: Array<{ role?: 'user' | 'model'; sender?: string; text: string }>
): AiChatHistoryTurn[] {
  if (!Array.isArray(history)) return [];

  const normalized: AiChatHistoryTurn[] = [];
  for (const item of history) {
    if (!item || typeof item.text !== 'string') continue;
    const text = item.text.trim().slice(0, 2000);
    if (!text) continue;
    const rawRole = (item.role || item.sender || '').toLowerCase();
    normalized.push({
      role: rawRole === 'user' ? 'user' : 'model',
      text
    });
  }
  return normalized.slice(-MAX_CLIENT_HISTORY_TURNS);
}

/**
 * Calls the authenticated server `/api/ai-assistant` proxy using the signed-in Firebase ID token.
 * Browser clients never hold or send Gemini API keys directly.
 */
export async function requestAuthenticatedAiAssistant(
  request: AiAssistantClientRequest
): Promise<AiAssistantClientResult> {
  try {
    const currentUser = auth?.currentUser;
    if (!currentUser || typeof currentUser.getIdToken !== 'function') {
      return {
        ok: false,
        text: null,
        source: 'offline',
        errorMessage: 'Sign in with an active institutional session for live AI responses.'
      };
    }

    if (typeof fetch !== 'function') {
      return {
        ok: false,
        text: null,
        source: 'offline',
        errorMessage: 'Live AI backend endpoint is unavailable in this environment.'
      };
    }

    const idToken = await currentUser.getIdToken();
    const sanitizedHistory = normalizeClientChatHistory(request.history);

    const response = await fetch('/api/ai-assistant', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({
        mode: request.mode,
        prompt: request.prompt,
        systemPrompt: request.systemPrompt,
        history: sanitizedHistory
      })
    });

    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.ok || typeof payload?.data?.text !== 'string' || !payload.data.text.trim()) {
      return {
        ok: false,
        text: null,
        source: 'offline',
        errorMessage:
          typeof payload?.error === 'string'
            ? payload.error
            : 'Live AI backend is currently unavailable; using verified offline academic assistance.'
      };
    }

    return {
      ok: true,
      text: payload.data.text.trim(),
      source: 'live'
    };
  } catch {
    return {
      ok: false,
      text: null,
      source: 'offline',
      errorMessage: 'Live AI backend is unreachable locally; using verified offline academic assistance.'
    };
  }
}

export function withOfflineAiNotice(fallbackText: string, notice?: string): string {
  if (!notice) return fallbackText;
  return `${fallbackText}\n\n---\n*${notice}*`;
}
