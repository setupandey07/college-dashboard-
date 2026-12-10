export class AiTimeoutError extends Error {
  readonly code = 'AI_TIMEOUT';

  constructor(label = 'AI request', timeoutMs?: number) {
    super(
      timeoutMs
        ? `${label} timed out after ${Math.round(timeoutMs / 1000)}s.`
        : `${label} timed out.`
    );
    this.name = 'AiTimeoutError';
  }
}

/**
 * Rejects with AiTimeoutError if the wrapped promise does not settle within timeoutMs.
 */
export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label = 'AI request'
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return promise;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          reject(new AiTimeoutError(label, timeoutMs));
        }, timeoutMs);
      })
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
