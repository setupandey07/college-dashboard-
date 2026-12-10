import { auth } from '../lib/firebase';

export interface AiAssistantClientRequest {
  mode: 'copilot' | 'companion' | 'intelligence';
  prompt: string;
  systemPrompt?: string;
  history?: Array<{ sender: string; text: string }>;
}

export interface AiAssistantClientResult {
  ok: boolean;
  text: string | null;
  errorMessage?: string;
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
        errorMessage: 'Sign in with an active institutional session for live AI responses.'
      };
    }

    if (typeof fetch !== 'function') {
      return {
        ok: false,
        text: null,
        errorMessage: 'Live AI backend endpoint is unavailable in this environment.'
      };
    }

    const idToken = await currentUser.getIdToken();
    const response = await fetch('/api/ai-assistant', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify(request)
    });

    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.ok || typeof payload?.data?.text !== 'string' || !payload.data.text.trim()) {
      return {
        ok: false,
        text: null,
        errorMessage:
          typeof payload?.error === 'string'
            ? payload.error
            : 'Live AI backend is currently unavailable; using verified offline academic assistance.'
      };
    }

    return {
      ok: true,
      text: payload.data.text.trim()
    };
  } catch {
    return {
      ok: false,
      text: null,
      errorMessage: 'Live AI backend is unreachable locally; using verified offline academic assistance.'
    };
  }
}

export function withOfflineAiNotice(fallbackText: string, notice?: string): string {
  if (!notice) return fallbackText;
  return `${fallbackText}\n\n---\n*${notice}*`;
}
