const DEFAULT_API_BASE_URL = 'http://localhost:8000/api/v1';
const DEFAULT_API_TIMEOUT_MS = 5000;

export function getApiBaseUrl(): string {
  const raw = import.meta.env.VITE_API_BASE_URL;
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.trim().replace(/\/+$/, '');
  }
  return DEFAULT_API_BASE_URL;
}

export function getApiTimeoutMs(): number {
  const raw = import.meta.env.VITE_API_TIMEOUT_MS;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 500 && parsed <= 60000) {
    return Math.round(parsed);
  }
  return DEFAULT_API_TIMEOUT_MS;
}

export function getAppEnvironmentMode(): string {
  return import.meta.env.MODE || 'development';
}
