export interface HealthResponse {
  status: 'ok';
  service: string;
  version: string;
}

export type ConnectionState = 'loading' | 'connected' | 'disconnected';

export interface BackendHealthSnapshot {
  state: ConnectionState;
  data: HealthResponse | null;
  error: string | null;
  lastCheckedAt: string | null;
}

export type RoleName = 'ADMIN' | 'HOD' | 'FACULTY' | 'STUDENT';

export interface AuthenticatedIdentityResponse {
  user_id: string;
  role: RoleName;
  department_id: string | null;
  assigned_section_ids: string[];
  permissions: string[];
  expires_at: number;
  correlation_id: string | null;
}

export type AuthSessionState = 'unauthenticated' | 'verifying' | 'authenticated' | 'error';

export interface TrustedStudentIdentity {
  student_id: string;
  display_label: string;
  department_id: string;
  section_id: string;
  enrollment_eligible: boolean;
  is_synthetic: boolean;
}

export interface EnrollmentConsentRecord {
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

export interface EnrollmentIdentityStatusItem {
  identity: TrustedStudentIdentity;
  enrollment: EnrollmentConsentRecord | null;
}

export interface EnrollmentIdentityListResponse {
  count: number;
  identities: EnrollmentIdentityStatusItem[];
}

export interface FaceQualityReport {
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

export interface EnrollmentSampleOutcome {
  sample_index: number;
  detector_score: number;
  quality: FaceQualityReport;
}

export interface EnrollmentActionResponse {
  identity: TrustedStudentIdentity;
  record: EnrollmentConsentRecord;
  samples: EnrollmentSampleOutcome[];
  raw_embeddings_exposed: boolean;
  raw_photos_retained: boolean;
}
