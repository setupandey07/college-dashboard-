import { AuthenticatedIdentityResponse } from '../../types/api';
import { apiGet } from './client';

export async function fetchCurrentIdentity(
  token: string,
  signal?: AbortSignal
): Promise<AuthenticatedIdentityResponse> {
  return apiGet<AuthenticatedIdentityResponse>('/auth/me', signal, {
    Authorization: `Bearer ${token.trim()}`
  });
}
