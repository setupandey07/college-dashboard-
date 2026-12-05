import { auth } from '../lib/firebase';

export type FaceEnrollmentLifecycleStatus = 'NOT_ENROLLED' | 'ENROLLED' | 'WITHDRAWN';

export interface TrustedStudentIdentityDTO {
  student_id: string;
  display_label: string;
  department_id: string;
  section_id: string;
  enrollment_eligible: boolean;
  is_synthetic: boolean;
  roll_number?: string | null;
  semester?: number | null;
  year?: number | null;
}

export interface EnrollmentConsentRecordDTO {
  student_id: string;
  department_id: string;
  section_id: string;
  consent_status: 'GRANTED' | 'WITHDRAWN';
  consent_timestamp: string;
  consent_policy_version: string;
  consent_granted_by: string;
  withdrawal_timestamp: string | null;
  enrollment_timestamp: string;
  updated_timestamp: string;
  template_version: string;
  key_id: string;
  sample_count: number;
  enrollment_status: 'ACTIVE' | 'WITHDRAWN' | 'DELETED';
  deletion_status: 'NOT_DELETED' | 'DELETED';
  deleted_at: string | null;
  vault_template_present: boolean;
}

export interface FaceQualityDTO {
  category: 'USABLE' | 'LOW_QUALITY' | 'UNUSABLE';
  bbox_width: number;
  bbox_height: number;
  min_side_px: number;
  blur_score: number;
  brightness_mean: number;
  landmarks_valid: boolean;
  crop_within_bounds: boolean;
  alignment_success: boolean;
  reasons: string[];
  guarantees_recognition_accuracy: boolean;
}

export interface EnrollmentSampleOutcomeDTO {
  sample_index: number;
  detector_score: number;
  quality: FaceQualityDTO;
}

export interface SelfEnrollmentStatusResponseDTO {
  identity: TrustedStudentIdentityDTO;
  enrolled: boolean;
  status: FaceEnrollmentLifecycleStatus;
  record: EnrollmentConsentRecordDTO | null;
  raw_embeddings_exposed: boolean;
  raw_photos_retained: boolean;
}

export interface EnrollmentActionResponseDTO {
  identity: TrustedStudentIdentityDTO;
  record: EnrollmentConsentRecordDTO;
  samples: EnrollmentSampleOutcomeDTO[];
  raw_embeddings_exposed: boolean;
  raw_photos_retained: boolean;
}

export type FaceEngineErrorCode =
  | 'FACE_ENGINE_NOT_CONFIGURED'
  | 'UNAUTHENTICATED'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'INVALID_RESPONSE'
  | string;

export class FaceEngineApiError extends Error {
  public readonly status: number;
  public readonly code: FaceEngineErrorCode;

  constructor(message: string, status = 0, code: FaceEngineErrorCode = 'FACE_ENGINE_ERROR') {
    super(message);
    this.name = 'FaceEngineApiError';
    this.status = status;
    this.code = code;
  }
}

export interface SubmitSelfEnrollmentParams {
  files: Blob[];
  consentGranted: boolean;
  consentPolicyVersion: string;
  reenroll?: boolean;
}

export interface AttendanceRosterSummaryDTO {
  total_students: number;
  enrolled_consented_count: number;
  not_enrolled_count: number;
  withdrawn_count: number;
}

export type AttendanceBiometricReadinessStatus = 'ENROLLED_CONSENTED' | 'NOT_ENROLLED' | 'WITHDRAWN';
export type AttendanceConsentLedgerState = 'GRANTED' | 'WITHDRAWN' | 'NONE';

export interface AttendanceRosterStudentDTO {
  student_id: string;
  student_doc_id?: string | null;
  roll_number?: string | null;
  display_label: string;
  department_id: string;
  section_id: string;
  semester?: number | null;
  biometric_status: AttendanceBiometricReadinessStatus;
  consent_status: AttendanceConsentLedgerState;
  eligible_for_matching: boolean;
}

export interface AttendanceRosterReadinessResponseDTO {
  subject_id: string;
  subject_code: string;
  subject_name: string;
  department_id: string;
  section_id: string;
  semester?: number | null;
  roster_summary: AttendanceRosterSummaryDTO;
  students: AttendanceRosterStudentDTO[];
  raw_vectors_exposed: false;
  attendance_marked: false;
  raw_photos_retained?: boolean;
}

export interface BoundingBoxDTO {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MatchCandidateDTO {
  student_id: string;
  label?: string | null;
  similarity: number;
}

export interface ThresholdConfigDTO {
  high: number;
  low: number;
  margin_min: number;
  is_calibrated_probability: boolean;
}

export type FaceMatchClassification = 'MATCHED' | 'UNCERTAIN' | 'UNKNOWN';

export interface AttendanceDetectedFaceDTO {
  face_index: number;
  bbox: BoundingBoxDTO;
  detector_score: number;
  primary_tile_id: string;
  source_tile_ids: string[];
  suppressed_duplicates: number;
  quality: FaceQualityDTO;
  match_status: FaceMatchClassification;
  candidate_student_id: string | null;
  candidate_student_doc_id?: string | null;
  candidate_roll_number?: string | null;
  candidate_display_label?: string | null;
  similarity_score: number | null;
  is_calibrated_probability: boolean;
  duplicate_conflict: boolean;
  match_reason: string;
  candidates: MatchCandidateDTO[];
}

export interface AttendancePhotoAnalyzeResponseDTO {
  processing_id: string;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  department_id: string;
  section_id: string;
  semester?: number | null;
  image_width: number;
  image_height: number;
  working_width: number;
  working_height: number;
  was_resized: boolean;
  tiling_enabled: boolean;
  tile_count: number;
  total_detected_faces: number;
  unique_detected_faces: number;
  duplicate_detections_removed: number;
  enrolled_roster_count: number;
  roster_summary: AttendanceRosterSummaryDTO;
  matched_student_ids: string[];
  roster: AttendanceRosterStudentDTO[];
  faces: AttendanceDetectedFaceDTO[];
  thresholds: ThresholdConfigDTO;
  stage_timings_ms: Record<string, number>;
  processing_ms: number;
  raw_vectors_exposed: false;
  attendance_marked: false;
  raw_photos_retained: false;
}

export interface GetAttendanceRosterReadinessParams {
  departmentId: string;
  sectionId: string;
  subjectId: string;
  semester?: number;
  signal?: AbortSignal;
}

export interface AnalyzeAttendanceGroupPhotoParams {
  file: Blob;
  filename?: string;
  departmentId: string;
  sectionId: string;
  subjectId: string;
  semester?: number;
  useTiling?: boolean;
  topK?: number;
  signal?: AbortSignal;
}

export interface FaceEngineClient {
  isConfigured: () => boolean;
  getSelfEnrollmentStatus: () => Promise<SelfEnrollmentStatusResponseDTO>;
  submitSelfEnrollment: (params: SubmitSelfEnrollmentParams) => Promise<EnrollmentActionResponseDTO>;
  withdrawSelfConsent: () => Promise<EnrollmentActionResponseDTO>;
  deleteSelfEnrollment: () => Promise<EnrollmentActionResponseDTO>;
}

export interface FacultyAttendanceClient {
  isConfigured: () => boolean;
  getAttendanceRosterReadiness: (
    params: GetAttendanceRosterReadinessParams
  ) => Promise<AttendanceRosterReadinessResponseDTO>;
  analyzeAttendanceGroupPhoto: (
    params: AnalyzeAttendanceGroupPhotoParams
  ) => Promise<AttendancePhotoAnalyzeResponseDTO>;
}

export type AcademicCoreFaceEngineClient = FaceEngineClient & FacultyAttendanceClient;

export interface FaceEngineClientOptions {
  baseUrl?: string;
  timeoutMs?: number;
  getIdToken?: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 25000;

export function getConfiguredFaceEngineUrl(overrideUrl?: string): string | null {
  const envUrl =
    overrideUrl !== undefined
      ? overrideUrl
      : ((import.meta as any).env?.VITE_FACE_ENGINE_API_URL as string | undefined);
  const cleaned = (envUrl || '').trim().replace(/\/+$/, '');
  if (!cleaned) return null;
  // Normalize whether caller supplied root URL (http://localhost:8000) or /api/v1 prefix
  return cleaned.endsWith('/api/v1') ? cleaned : `${cleaned}/api/v1`;
}

async function defaultGetFirebaseToken(): Promise<string | null> {
  const user = auth?.currentUser;
  if (!user) return null;
  return user.getIdToken();
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertIdentityDTO(raw: unknown): asserts raw is TrustedStudentIdentityDTO {
  if (
    !isObjectRecord(raw) ||
    typeof raw.student_id !== 'string' ||
    typeof raw.department_id !== 'string' ||
    typeof raw.section_id !== 'string' ||
    typeof raw.enrollment_eligible !== 'boolean'
  ) {
    throw new FaceEngineApiError(
      'Face Engine returned an incomplete student identity payload.',
      502,
      'INVALID_RESPONSE'
    );
  }
}

function assertConsentRecordDTO(raw: unknown): asserts raw is EnrollmentConsentRecordDTO {
  if (
    !isObjectRecord(raw) ||
    typeof raw.student_id !== 'string' ||
    (raw.consent_status !== 'GRANTED' && raw.consent_status !== 'WITHDRAWN') ||
    (raw.enrollment_status !== 'ACTIVE' &&
      raw.enrollment_status !== 'WITHDRAWN' &&
      raw.enrollment_status !== 'DELETED') ||
    (raw.deletion_status !== 'NOT_DELETED' && raw.deletion_status !== 'DELETED') ||
    typeof raw.vault_template_present !== 'boolean' ||
    typeof raw.sample_count !== 'number'
  ) {
    throw new FaceEngineApiError(
      'Face Engine returned an invalid enrollment ledger payload.',
      502,
      'INVALID_RESPONSE'
    );
  }
}

function assertSelfStatusResponse(raw: unknown): SelfEnrollmentStatusResponseDTO {
  if (
    !isObjectRecord(raw) ||
    typeof raw.enrolled !== 'boolean' ||
    (raw.status !== 'NOT_ENROLLED' && raw.status !== 'ENROLLED' && raw.status !== 'WITHDRAWN')
  ) {
    throw new FaceEngineApiError(
      'Face Engine returned a malformed enrollment status response.',
      502,
      'INVALID_RESPONSE'
    );
  }
  assertIdentityDTO(raw.identity);
  if (raw.record !== null && raw.record !== undefined) {
    assertConsentRecordDTO(raw.record);
  }
  return raw as unknown as SelfEnrollmentStatusResponseDTO;
}

function assertEnrollmentActionResponse(raw: unknown): EnrollmentActionResponseDTO {
  if (!isObjectRecord(raw)) {
    throw new FaceEngineApiError(
      'Face Engine returned an unexpected response format.',
      502,
      'INVALID_RESPONSE'
    );
  }
  assertIdentityDTO(raw.identity);
  assertConsentRecordDTO(raw.record);
  if (raw.samples !== undefined && !Array.isArray(raw.samples)) {
    throw new FaceEngineApiError(
      'Face Engine returned invalid sample quality metadata.',
      502,
      'INVALID_RESPONSE'
    );
  }
  return {
    ...(raw as unknown as EnrollmentActionResponseDTO),
    samples: Array.isArray(raw.samples) ? (raw.samples as EnrollmentSampleOutcomeDTO[]) : [],
  };
}

function mapHttpError(status: number, body: unknown): FaceEngineApiError {
  if (isObjectRecord(body) && isObjectRecord(body.error)) {
    const code = typeof body.error.code === 'string' ? body.error.code : `HTTP_${status}`;
    const msg =
      typeof body.error.message === 'string'
        ? body.error.message
        : `Face Engine request failed with HTTP ${status}.`;
    return new FaceEngineApiError(msg, status, code);
  }

  switch (status) {
    case 401:
      return new FaceEngineApiError(
        'Your Firebase authentication session is missing, expired, or revoked. Please sign in again.',
        401,
        'AUTHENTICATION_REQUIRED'
      );
    case 403:
      return new FaceEngineApiError(
        'You are not authorized to access this biometric operation.',
        403,
        'FORBIDDEN'
      );
    case 422:
      return new FaceEngineApiError(
        'Submitted face samples or consent details failed validation.',
        422,
        'VALIDATION_ERROR'
      );
    case 429:
      return new FaceEngineApiError(
        'Too many enrollment requests. Please wait a minute and retry.',
        429,
        'RATE_LIMIT_EXCEEDED'
      );
    default:
      return new FaceEngineApiError(
        status >= 500
          ? 'The Face Recognition service is currently unavailable. Manual attendance remains available.'
          : `Request failed (HTTP ${status}).`,
        status,
        `HTTP_${status}`
      );
  }
}

function assertRosterSummaryDTO(raw: unknown): asserts raw is AttendanceRosterSummaryDTO {
  if (
    !isObjectRecord(raw) ||
    typeof raw.total_students !== 'number' ||
    typeof raw.enrolled_consented_count !== 'number' ||
    typeof raw.not_enrolled_count !== 'number' ||
    typeof raw.withdrawn_count !== 'number'
  ) {
    throw new FaceEngineApiError(
      'Face Engine returned an invalid attendance roster summary payload.',
      502,
      'INVALID_RESPONSE'
    );
  }
}

function assertRosterStudentsArray(raw: unknown): asserts raw is AttendanceRosterStudentDTO[] {
  if (!Array.isArray(raw)) {
    throw new FaceEngineApiError(
      'Face Engine returned an invalid attendance roster student list.',
      502,
      'INVALID_RESPONSE'
    );
  }
  for (const item of raw) {
    if (
      !isObjectRecord(item) ||
      typeof item.student_id !== 'string' ||
      typeof item.display_label !== 'string' ||
      typeof item.department_id !== 'string' ||
      typeof item.section_id !== 'string' ||
      typeof item.eligible_for_matching !== 'boolean' ||
      (item.biometric_status !== 'ENROLLED_CONSENTED' &&
        item.biometric_status !== 'NOT_ENROLLED' &&
        item.biometric_status !== 'WITHDRAWN')
    ) {
      throw new FaceEngineApiError(
        'Face Engine returned a malformed roster student item.',
        502,
        'INVALID_RESPONSE'
      );
    }
  }
}

function assertSecurityResponseFlags(
  raw: Record<string, unknown>,
  options: { requireNoPhotoRetention: boolean }
): void {
  if (raw.raw_vectors_exposed !== false) {
    throw new FaceEngineApiError(
      'Rejected unsafe Face Engine response: biometric vector exposure flag failed closed.',
      502,
      'UNSAFE_BIOMETRIC_RESPONSE'
    );
  }
  if (raw.attendance_marked !== false) {
    throw new FaceEngineApiError(
      'Rejected unsafe Face Engine response: unexpected attendance modification flag.',
      502,
      'UNSAFE_BIOMETRIC_RESPONSE'
    );
  }
  if (
    raw.raw_photos_retained === true ||
    (options.requireNoPhotoRetention && raw.raw_photos_retained !== false)
  ) {
    throw new FaceEngineApiError(
      'Rejected unsafe Face Engine response: classroom photo retention was not disabled.',
      502,
      'UNSAFE_BIOMETRIC_RESPONSE'
    );
  }
}

function assertRosterReadinessResponse(raw: unknown): AttendanceRosterReadinessResponseDTO {
  if (
    !isObjectRecord(raw) ||
    typeof raw.subject_id !== 'string' ||
    typeof raw.department_id !== 'string' ||
    typeof raw.section_id !== 'string'
  ) {
    throw new FaceEngineApiError(
      'Face Engine returned a malformed roster readiness response.',
      502,
      'INVALID_RESPONSE'
    );
  }
  assertSecurityResponseFlags(raw, { requireNoPhotoRetention: false });
  assertRosterSummaryDTO(raw.roster_summary);
  assertRosterStudentsArray(raw.students);
  return raw as unknown as AttendanceRosterReadinessResponseDTO;
}

function assertAttendancePhotoAnalyzeResponse(raw: unknown): AttendancePhotoAnalyzeResponseDTO {
  if (
    !isObjectRecord(raw) ||
    typeof raw.processing_id !== 'string' ||
    typeof raw.subject_id !== 'string' ||
    typeof raw.department_id !== 'string' ||
    typeof raw.section_id !== 'string' ||
    !Array.isArray(raw.matched_student_ids) ||
    !Array.isArray(raw.faces)
  ) {
    throw new FaceEngineApiError(
      'Face Engine returned a malformed classroom photo analysis response.',
      502,
      'INVALID_RESPONSE'
    );
  }
  assertSecurityResponseFlags(raw, { requireNoPhotoRetention: true });
  assertRosterSummaryDTO(raw.roster_summary);
  assertRosterStudentsArray(raw.roster);

  for (const face of raw.faces) {
    if (
      !isObjectRecord(face) ||
      typeof face.face_index !== 'number' ||
      typeof face.duplicate_conflict !== 'boolean' ||
      (face.match_status !== 'MATCHED' &&
        face.match_status !== 'UNCERTAIN' &&
        face.match_status !== 'UNKNOWN') ||
      !isObjectRecord(face.quality) ||
      (face.quality.category !== 'USABLE' &&
        face.quality.category !== 'LOW_QUALITY' &&
        face.quality.category !== 'UNUSABLE')
    ) {
      throw new FaceEngineApiError(
        'Face Engine returned a malformed detected face classification.',
        502,
        'INVALID_RESPONSE'
      );
    }
  }
  return raw as unknown as AttendancePhotoAnalyzeResponseDTO;
}

export function createFaceEngineClient(options: FaceEngineClientOptions = {}): AcademicCoreFaceEngineClient {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const getToken = options.getIdToken ?? defaultGetFirebaseToken;
  const fetchFn = options.fetchImpl ?? fetch;

  const resolveApiUrl = (): string => {
    const apiBase = getConfiguredFaceEngineUrl(options.baseUrl);
    if (!apiBase) {
      throw new FaceEngineApiError(
        'Face Recognition Engine is not configured (VITE_FACE_ENGINE_API_URL is missing). Standard manual attendance remains active.',
        0,
        'FACE_ENGINE_NOT_CONFIGURED'
      );
    }
    return apiBase;
  };

  async function requestJson(
    path: string,
    init: { method: 'GET' | 'POST' | 'DELETE'; body?: FormData; signal?: AbortSignal }
  ): Promise<unknown> {
    const apiBase = resolveApiUrl();
    const token = await getToken();
    if (!token || !token.trim()) {
      throw new FaceEngineApiError(
        'Sign in with your verified AcademicCore account before accessing Face Engine services.',
        401,
        'UNAUTHENTICATED'
      );
    }

    if (init.signal?.aborted) {
      throw new FaceEngineApiError('Face Recognition request was cancelled.', 0, 'REQUEST_CANCELLED');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    init.signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const response = await fetchFn(`${apiBase}${path}`, {
        method: init.method,
        headers: {
          Authorization: `Bearer ${token.trim()}`,
          Accept: 'application/json',
        },
        body: init.body,
        signal: controller.signal,
      });

      let parsedBody: unknown = null;
      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        try {
          parsedBody = await response.json();
        } catch {
          parsedBody = null;
        }
      }

      if (!response.ok) {
        throw mapHttpError(response.status, parsedBody);
      }
      return parsedBody;
    } catch (err: unknown) {
      if (err instanceof FaceEngineApiError) {
        throw err;
      }
      if (init.signal?.aborted) {
        throw new FaceEngineApiError('Face Recognition request was cancelled.', 0, 'REQUEST_CANCELLED');
      }
      if (err instanceof Error && err.name === 'AbortError') {
        throw new FaceEngineApiError(
          'Face Recognition Engine request timed out. Please check your connection and try again.',
          408,
          'TIMEOUT'
        );
      }
      throw new FaceEngineApiError(
        'Unable to reach the Face Recognition Engine server. Manual attendance remains unaffected.',
        0,
        'NETWORK_ERROR'
      );
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  return {
    isConfigured: () => Boolean(getConfiguredFaceEngineUrl(options.baseUrl)),

    async getSelfEnrollmentStatus(): Promise<SelfEnrollmentStatusResponseDTO> {
      const raw = await requestJson('/enrollments/me', { method: 'GET' });
      return assertSelfStatusResponse(raw);
    },

    async submitSelfEnrollment(
      params: SubmitSelfEnrollmentParams
    ): Promise<EnrollmentActionResponseDTO> {
      if (!params.consentGranted) {
        throw new FaceEngineApiError(
          'Explicit biometric consent must be accepted before submitting face samples.',
          422,
          'CONSENT_REQUIRED'
        );
      }
      const formData = new FormData();
      formData.append('consent_granted', String(params.consentGranted));
      formData.append('consent_policy_version', params.consentPolicyVersion);
      formData.append('reenroll', String(Boolean(params.reenroll)));
      params.files.forEach((blob, idx) => {
        formData.append('files', blob, `face_sample_${idx + 1}.jpg`);
      });

      const raw = await requestJson('/enrollments/me', {
        method: 'POST',
        body: formData,
      });
      return assertEnrollmentActionResponse(raw);
    },

    async withdrawSelfConsent(): Promise<EnrollmentActionResponseDTO> {
      const raw = await requestJson('/enrollments/me/withdraw-consent', { method: 'POST' });
      return assertEnrollmentActionResponse(raw);
    },

    async deleteSelfEnrollment(): Promise<EnrollmentActionResponseDTO> {
      const raw = await requestJson('/enrollments/me', { method: 'DELETE' });
      return assertEnrollmentActionResponse(raw);
    },

    async getAttendanceRosterReadiness(
      params: GetAttendanceRosterReadinessParams
    ): Promise<AttendanceRosterReadinessResponseDTO> {
      const dept = params.departmentId.trim();
      const sec = params.sectionId.trim();
      const subj = params.subjectId.trim();
      if (!dept || !sec || !subj) {
        throw new FaceEngineApiError(
          'Department, section, and subject are required to check attendance biometric readiness.',
          422,
          'INVALID_ATTENDANCE_SCOPE'
        );
      }
      const query = new URLSearchParams({
        department_id: dept,
        section_id: sec,
        subject_id: subj,
      });
      if (typeof params.semester === 'number' && Number.isInteger(params.semester) && params.semester > 0) {
        query.set('semester', String(params.semester));
      }
      const raw = await requestJson(`/attendance/roster-readiness?${query.toString()}`, {
        method: 'GET',
        signal: params.signal,
      });
      return assertRosterReadinessResponse(raw);
    },

    async analyzeAttendanceGroupPhoto(
      params: AnalyzeAttendanceGroupPhotoParams
    ): Promise<AttendancePhotoAnalyzeResponseDTO> {
      const dept = params.departmentId.trim();
      const sec = params.sectionId.trim();
      const subj = params.subjectId.trim();
      if (!dept || !sec || !subj) {
        throw new FaceEngineApiError(
          'Department, section, and subject are required before analyzing a classroom photograph.',
          422,
          'INVALID_ATTENDANCE_SCOPE'
        );
      }
      if (!params.file || params.file.size <= 0) {
        throw new FaceEngineApiError(
          'A valid classroom photograph is required for biometric analysis.',
          422,
          'EMPTY_PHOTO'
        );
      }

      const formData = new FormData();
      formData.append('file', params.file, params.filename || 'classroom_attendance.jpg');
      formData.append('department_id', dept);
      formData.append('section_id', sec);
      formData.append('subject_id', subj);
      if (typeof params.semester === 'number' && Number.isInteger(params.semester) && params.semester > 0) {
        formData.append('semester', String(params.semester));
      }
      if (typeof params.useTiling === 'boolean') {
        formData.append('use_tiling', String(params.useTiling));
      }
      if (typeof params.topK === 'number' && Number.isInteger(params.topK) && params.topK >= 1) {
        formData.append('top_k', String(params.topK));
      }

      const raw = await requestJson('/attendance/analyze-photo', {
        method: 'POST',
        body: formData,
        signal: params.signal,
      });
      return assertAttendancePhotoAnalyzeResponse(raw);
    },
  };
}
