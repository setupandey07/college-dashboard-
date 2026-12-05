import {
  EnrollmentActionResponseDTO,
  FaceEngineApiError,
  FaceEngineClient,
  SelfEnrollmentStatusResponseDTO,
} from '../../services/faceEngineClient';
import { UserProfile } from '../../types';

export type BiometricPanelState =
  | 'NOT_ENROLLED'
  | 'CONSENT_PENDING'
  | 'CONSENT_GRANTED'
  | 'CAPTURE_IN_PROGRESS'
  | 'QUALITY_VALIDATION'
  | 'ENROLLMENT_IN_PROGRESS'
  | 'ENROLLED'
  | 'WITHDRAWN'
  | 'DELETION_IN_PROGRESS'
  | 'ERROR';

export interface CapturePoseStep {
  index: number;
  key: 'front' | 'left' | 'right' | 'extra';
  label: string;
  instruction: string;
}

export const REQUIRED_CAPTURE_STEPS: readonly CapturePoseStep[] = [
  {
    index: 0,
    key: 'front',
    label: 'Front-Facing',
    instruction: 'Look straight into the camera with even lighting and neutral expression.',
  },
  {
    index: 1,
    key: 'left',
    label: 'Slight Left Angle',
    instruction: 'Turn your head gently to the left (~15 degrees) while keeping your face visible.',
  },
  {
    index: 2,
    key: 'right',
    label: 'Slight Right Angle',
    instruction: 'Turn your head gently to the right (~15 degrees) with both eyes visible.',
  },
];

export const OPTIONAL_EXTRA_STEP: CapturePoseStep = {
  index: 3,
  key: 'extra',
  label: 'Additional Front/Tilt Check',
  instruction: 'Optional slightly raised/lowered head sample for multi-angle robustness.',
};

export const BIOMETRIC_CONSENT_POLICY_VERSION = 'v1.0-academiccore-biometric';

export interface AccessEligibilityCheck {
  allowed: boolean;
  reasonCode: 'OK' | 'NOT_STUDENT' | 'SIMULATION_BLOCKED' | 'PROFILE_INCOMPLETE' | 'ENGINE_NOT_CONFIGURED';
  message: string;
}

export function evaluateStudentBiometricEligibility(params: {
  isRealStudent: boolean;
  isSimulatingRole: boolean;
  currentUser: Pick<UserProfile, 'role' | 'departmentCode' | 'section' | 'semester'>;
  clientConfigured: boolean;
}): AccessEligibilityCheck {
  if (!params.isRealStudent || params.currentUser.role !== 'student') {
    return {
      allowed: false,
      reasonCode: 'NOT_STUDENT',
      message: 'Self-service biometric enrollment is available exclusively for authenticated student accounts.',
    };
  }
  if (params.isSimulatingRole) {
    return {
      allowed: false,
      reasonCode: 'SIMULATION_BLOCKED',
      message:
        'Admin Role Simulation Active: Biometric self-enrollment, consent capture, and template deletion are disabled during role simulation.',
    };
  }
  const dept = (params.currentUser.departmentCode || '').trim().toUpperCase();
  if (!dept || dept === 'UNASSIGNED' || !params.currentUser.section || !params.currentUser.semester) {
    return {
      allowed: false,
      reasonCode: 'PROFILE_INCOMPLETE',
      message:
        'Complete your institutional academic profile (Department, Semester, and Section) before enrolling in Face Recognition.',
    };
  }
  if (!params.clientConfigured) {
    return {
      allowed: false,
      reasonCode: 'ENGINE_NOT_CONFIGURED',
      message:
        'Face Recognition service URL (VITE_FACE_ENGINE_API_URL) is not configured yet. Standard manual attendance remains active.',
    };
  }
  return {
    allowed: true,
    reasonCode: 'OK',
    message: 'Eligible for self-service biometric consent management.',
  };
}

export interface MediaStreamLike {
  getTracks: () => Array<{ stop: () => void }>;
}

export function stopCameraMediaStream(stream: MediaStreamLike | null | undefined): void {
  if (!stream) return;
  try {
    const tracks = stream.getTracks();
    for (const track of tracks) {
      try {
        track.stop();
      } catch {
        // Best-effort track cleanup on unmount or error
      }
    }
  } catch {
    // Ignore cleanup errors on already-stopped tracks
  }
}

export function mapCameraErrorToUserMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'name' in err) {
    const name = String((err as { name?: unknown }).name || '');
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Camera permission was denied. Enable webcam access in your browser site permissions and retry, or continue using standard manual attendance.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No webcam device was detected on this device. Connect a camera to enroll or continue using manual attendance.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'Camera is currently in use by another application. Close other camera apps and retry.';
    }
  }
  return 'Unable to start browser camera preview. Manual attendance remains unaffected.';
}

export interface EnrollmentWorkflowSnapshot {
  panelState: BiometricPanelState;
  statusPayload: SelfEnrollmentStatusResponseDTO | null;
  actionRecord: EnrollmentActionResponseDTO | null;
  errorMessage: string | null;
  errorCode: string | null;
}

export function deriveInitialPanelFromBackend(
  statusResp: SelfEnrollmentStatusResponseDTO
): BiometricPanelState {
  if (
    statusResp.enrolled &&
    statusResp.status === 'ENROLLED' &&
    statusResp.record?.enrollment_status === 'ACTIVE' &&
    statusResp.record?.vault_template_present
  ) {
    return 'ENROLLED';
  }
  if (statusResp.status === 'WITHDRAWN' || statusResp.record?.consent_status === 'WITHDRAWN') {
    return statusResp.record?.deletion_status === 'DELETED' && statusResp.record?.enrollment_status === 'DELETED'
      ? 'NOT_ENROLLED'
      : 'WITHDRAWN';
  }
  return 'NOT_ENROLLED';
}

export async function runEnrollmentSubmission(params: {
  client: FaceEngineClient;
  files: Blob[];
  consentGranted: boolean;
  consentPolicyVersion: string;
  reenroll: boolean;
  onStateChange: (state: BiometricPanelState) => void;
}): Promise<EnrollmentWorkflowSnapshot> {
  params.onStateChange('QUALITY_VALIDATION');
  params.onStateChange('ENROLLMENT_IN_PROGRESS');
  try {
    const result = await params.client.submitSelfEnrollment({
      files: params.files,
      consentGranted: params.consentGranted,
      consentPolicyVersion: params.consentPolicyVersion,
      reenroll: params.reenroll,
    });
    const isActuallyEnrolled =
      result.record.enrollment_status === 'ACTIVE' &&
      result.record.consent_status === 'GRANTED' &&
      result.record.vault_template_present;

    if (!isActuallyEnrolled) {
      params.onStateChange('ERROR');
      return {
        panelState: 'ERROR',
        statusPayload: null,
        actionRecord: null,
        errorMessage: 'Server did not confirm active encrypted biometric template storage.',
        errorCode: 'ENROLLMENT_NOT_CONFIRMED',
      };
    }

    params.onStateChange('ENROLLED');
    return {
      panelState: 'ENROLLED',
      statusPayload: {
        identity: result.identity,
        enrolled: true,
        status: 'ENROLLED',
        record: result.record,
        raw_embeddings_exposed: false,
        raw_photos_retained: false,
      },
      actionRecord: result,
      errorMessage: null,
      errorCode: null,
    };
  } catch (err: unknown) {
    params.onStateChange('ERROR');
    const code = err instanceof FaceEngineApiError ? err.code : 'ENROLLMENT_FAILED';
    const message = err instanceof Error ? err.message : 'Enrollment request failed.';
    return {
      panelState: 'ERROR',
      statusPayload: null,
      actionRecord: null,
      errorMessage: message,
      errorCode: code,
    };
  }
}

export async function runConsentWithdrawal(params: {
  client: FaceEngineClient;
  onStateChange: (state: BiometricPanelState) => void;
}): Promise<EnrollmentWorkflowSnapshot> {
  try {
    const result = await params.client.withdrawSelfConsent();
    if (result.record.consent_status !== 'WITHDRAWN' || result.record.vault_template_present) {
      params.onStateChange('ERROR');
      return {
        panelState: 'ERROR',
        statusPayload: null,
        actionRecord: null,
        errorMessage: 'Consent withdrawal could not be verified on the server.',
        errorCode: 'WITHDRAWAL_NOT_CONFIRMED',
      };
    }
    params.onStateChange('WITHDRAWN');
    return {
      panelState: 'WITHDRAWN',
      statusPayload: {
        identity: result.identity,
        enrolled: false,
        status: 'WITHDRAWN',
        record: result.record,
        raw_embeddings_exposed: false,
        raw_photos_retained: false,
      },
      actionRecord: result,
      errorMessage: null,
      errorCode: null,
    };
  } catch (err: unknown) {
    params.onStateChange('ERROR');
    return {
      panelState: 'ERROR',
      statusPayload: null,
      actionRecord: null,
      errorMessage: err instanceof Error ? err.message : 'Unable to withdraw biometric consent.',
      errorCode: err instanceof FaceEngineApiError ? err.code : 'WITHDRAWAL_FAILED',
    };
  }
}

export async function runVerifiedDeletion(params: {
  client: FaceEngineClient;
  previousState: BiometricPanelState;
  onStateChange: (state: BiometricPanelState) => void;
}): Promise<EnrollmentWorkflowSnapshot> {
  params.onStateChange('DELETION_IN_PROGRESS');
  try {
    const result = await params.client.deleteSelfEnrollment();
    if (result.record.deletion_status !== 'DELETED' || result.record.vault_template_present) {
      params.onStateChange('ERROR');
      return {
        panelState: 'ERROR',
        statusPayload: null,
        actionRecord: null,
        errorMessage: 'Biometric deletion could not be verified. Existing record status must be rechecked.',
        errorCode: 'DELETION_VERIFICATION_FAILED',
      };
    }
    params.onStateChange('NOT_ENROLLED');
    return {
      panelState: 'NOT_ENROLLED',
      statusPayload: {
        identity: result.identity,
        enrolled: false,
        status: 'NOT_ENROLLED',
        record: result.record,
        raw_embeddings_exposed: false,
        raw_photos_retained: false,
      },
      actionRecord: result,
      errorMessage: null,
      errorCode: null,
    };
  } catch (err: unknown) {
    // Do NOT report deletion success on failure; show ERROR cleanly
    params.onStateChange('ERROR');
    return {
      panelState: 'ERROR',
      statusPayload: null,
      actionRecord: null,
      errorMessage: err instanceof Error ? err.message : 'Permanent biometric deletion failed.',
      errorCode: err instanceof FaceEngineApiError ? err.code : 'DELETION_FAILED',
    };
  }
}
