import { HealthResponse } from '../../types/api';
import { apiGet, ApiClientError } from './client';

export async function fetchBackendHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const payload = await apiGet<unknown>('/health', signal);

  if (
    !payload ||
    typeof payload !== 'object' ||
    (payload as Record<string, unknown>).status !== 'ok' ||
    typeof (payload as Record<string, unknown>).service !== 'string' ||
    typeof (payload as Record<string, unknown>).version !== 'string'
  ) {
    throw new ApiClientError('Received an unexpected health payload from the backend.');
  }

  return payload as HealthResponse;
}
