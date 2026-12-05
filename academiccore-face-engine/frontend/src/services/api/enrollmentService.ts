import {
  EnrollmentActionResponse,
  EnrollmentIdentityListResponse
} from '../../types/api';
import { apiGet, apiRequest } from './client';

export async function listScopedIdentities(
  token: string,
  signal?: AbortSignal
): Promise<EnrollmentIdentityListResponse> {
  return apiGet<EnrollmentIdentityListResponse>('/enrollments/identities', signal, {
    Authorization: `Bearer ${token.trim()}`
  });
}

export async function submitEnrollment(params: {
  token: string;
  studentId: string;
  consentGranted: boolean;
  consentPolicyVersion: string;
  files: File[];
  mode?: 'create' | 'replace' | 'append';
}): Promise<EnrollmentActionResponse> {
  const form = new FormData();
  form.append('consent_granted', String(params.consentGranted));
  form.append('consent_policy_version', params.consentPolicyVersion);
  for (const file of params.files) {
    form.append('files', file);
  }

  if (!params.mode || params.mode === 'create') {
    form.append('student_id', params.studentId);
    return apiRequest<EnrollmentActionResponse>('/enrollments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${params.token.trim()}` },
      body: form
    });
  }

  form.append('mode', params.mode);
  return apiRequest<EnrollmentActionResponse>(
    `/enrollments/${encodeURIComponent(params.studentId)}`,
    {
      method: 'PUT',
      headers: { Authorization: `Bearer ${params.token.trim()}` },
      body: form
    }
  );
}

export async function withdrawStudentConsent(
  token: string,
  studentId: string
): Promise<EnrollmentActionResponse> {
  return apiRequest<EnrollmentActionResponse>(
    `/enrollments/${encodeURIComponent(studentId)}/withdraw-consent`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token.trim()}` }
    }
  );
}

export async function deleteStudentEnrollment(
  token: string,
  studentId: string
): Promise<EnrollmentActionResponse> {
  return apiRequest<EnrollmentActionResponse>(
    `/enrollments/${encodeURIComponent(studentId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token.trim()}` }
    }
  );
}
