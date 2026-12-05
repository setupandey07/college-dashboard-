import { getApiBaseUrl, getApiTimeoutMs } from '../../utils/env';

export class ApiClientError extends Error {
  readonly statusCode: number | null;
  readonly isTimeout: boolean;
  readonly isNetworkError: boolean;

  constructor(
    message: string,
    options?: {
      statusCode?: number | null;
      isTimeout?: boolean;
      isNetworkError?: boolean;
    }
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.statusCode = options?.statusCode ?? null;
    this.isTimeout = options?.isTimeout ?? false;
    this.isNetworkError = options?.isNetworkError ?? false;
  }
}

export async function apiRequest<T>(
  path: string,
  options: {
    method: 'GET' | 'POST' | 'PUT' | 'DELETE';
    headers?: Record<string, string>;
    body?: BodyInit;
    signal?: AbortSignal;
  }
): Promise<T> {
  const baseUrl = getApiBaseUrl();
  const timeoutMs = getApiTimeoutMs();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${baseUrl}${normalizedPath}`;

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      controller.abort();
    } else {
      options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, {
      method: options.method,
      headers: {
        Accept: 'application/json',
        ...options.headers
      },
      body: options.body,
      signal: controller.signal
    });

    if (!response.ok) {
      let detail = `Backend returned HTTP ${response.status}`;
      try {
        const errJson = await response.json();
        if (errJson?.error?.message) {
          detail = String(errJson.error.message);
        }
      } catch {
        // Ignore non-JSON error body
      }
      throw new ApiClientError(detail, { statusCode: response.status });
    }

    return (await response.json()) as T;
  } catch (err: unknown) {
    if (err instanceof ApiClientError) {
      throw err;
    }

    if (err instanceof DOMException && err.name === 'AbortError') {
      if (timedOut) {
        throw new ApiClientError(
          `Request timed out after ${timeoutMs} ms while connecting to the backend.`,
          { isTimeout: true }
        );
      }
      throw new ApiClientError('Request was cancelled.');
    }

    throw new ApiClientError(
      'Unable to reach the Face Engine backend service. Verify that Uvicorn is running.',
      { isNetworkError: true }
    );
  } finally {
    window.clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function apiGet<T>(
  path: string,
  externalSignal?: AbortSignal,
  extraHeaders?: Record<string, string>
): Promise<T> {
  return apiRequest<T>(path, {
    method: 'GET',
    headers: extraHeaders,
    signal: externalSignal
  });
}
