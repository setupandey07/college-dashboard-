import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Lock,
  RefreshCw,
  RotateCcw,
  ScanFace,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  Video,
  VideoOff,
  XCircle,
} from 'lucide-react';
import {
  createFaceEngineClient,
  EnrollmentActionResponseDTO,
  FaceEngineClient,
  SelfEnrollmentStatusResponseDTO,
} from '../../services/faceEngineClient';
import { UserProfile } from '../../types';
import {
  BIOMETRIC_CONSENT_POLICY_VERSION,
  BiometricPanelState,
  CapturePoseStep,
  deriveInitialPanelFromBackend,
  evaluateStudentBiometricEligibility,
  mapCameraErrorToUserMessage,
  OPTIONAL_EXTRA_STEP,
  REQUIRED_CAPTURE_STEPS,
  runConsentWithdrawal,
  runEnrollmentSubmission,
  runVerifiedDeletion,
  stopCameraMediaStream,
} from './studentEnrollmentLogic';

interface CapturedSample {
  step: CapturePoseStep;
  blob: Blob;
  previewUrl: string;
}

export interface StudentFaceEnrollmentPanelProps {
  isRealStudent: boolean;
  isSimulatingRole: boolean;
  currentUser: UserProfile;
  client?: FaceEngineClient;
}

const STATE_BADGE_MAP: Record<BiometricPanelState, { label: string; cls: string }> = {
  NOT_ENROLLED: { label: 'Not Enrolled', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  CONSENT_PENDING: { label: 'Consent Pending', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  CONSENT_GRANTED: { label: 'Consent Granted', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  CAPTURE_IN_PROGRESS: { label: 'Camera Capture Active', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  QUALITY_VALIDATION: { label: 'Validating Face Samples', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  ENROLLMENT_IN_PROGRESS: { label: 'Encrypting & Enrolling', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  ENROLLED: { label: 'Enrolled (Active)', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  WITHDRAWN: { label: 'Consent Withdrawn', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  DELETION_IN_PROGRESS: { label: 'Deleting Templates', cls: 'bg-red-50 text-red-700 border-red-200' },
  ERROR: { label: 'Action Required', cls: 'bg-red-50 text-red-700 border-red-200' },
};

export const StudentFaceEnrollmentPanel: React.FC<StudentFaceEnrollmentPanelProps> = ({
  isRealStudent,
  isSimulatingRole,
  currentUser,
  client: injectedClient,
}) => {
  const client = useMemo(() => injectedClient ?? createFaceEngineClient(), [injectedClient]);

  const eligibility = useMemo(
    () =>
      evaluateStudentBiometricEligibility({
        isRealStudent,
        isSimulatingRole,
        currentUser,
        clientConfigured: client.isConfigured(),
      }),
    [isRealStudent, isSimulatingRole, currentUser, client]
  );

  const [panelState, setPanelState] = useState<BiometricPanelState>('NOT_ENROLLED');
  const [statusData, setStatusData] = useState<SelfEnrollmentStatusResponseDTO | null>(null);
  const [lastActionResult, setLastActionResult] = useState<EnrollmentActionResponseDTO | null>(null);
  const [loadingStatus, setLoadingStatus] = useState<boolean>(false);
  const [consentChecked, setConsentChecked] = useState<boolean>(false);
  const [isReenrolling, setIsReenrolling] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<'withdraw' | 'delete' | null>(null);

  // Webcam state (memory-only; never written to localStorage/sessionStorage or Firebase Storage)
  const isMountedRef = useRef<boolean>(true);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [captures, setCaptures] = useState<Record<number, CapturedSample>>({});
  const capturesRef = useRef<Record<number, CapturedSample>>({});
  const [activeCaptureIndex, setActiveCaptureIndex] = useState<number>(0);

  const releaseAllCaptureUrls = useCallback((items: Record<number, CapturedSample>) => {
    Object.values(items).forEach((item) => {
      try {
        URL.revokeObjectURL(item.previewUrl);
      } catch {
        // ignore
      }
    });
  }, []);

  const stopCamera = useCallback(() => {
    stopCameraMediaStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  // Keep capturesRef synced for cleanup on unmount
  useEffect(() => {
    capturesRef.current = captures;
  }, [captures]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopCamera();
      releaseAllCaptureUrls(capturesRef.current);
    };
  }, [stopCamera, releaseAllCaptureUrls]);

  const clearCapturedSamples = useCallback(() => {
    releaseAllCaptureUrls(capturesRef.current);
    capturesRef.current = {};
    setCaptures({});
    setActiveCaptureIndex(0);
  }, [releaseAllCaptureUrls]);

  const loadSelfStatus = useCallback(async () => {
    if (!eligibility.allowed) return;
    setLoadingStatus(true);
    setErrorMsg(null);
    setErrorCode(null);
    try {
      const resp = await client.getSelfEnrollmentStatus();
      setStatusData(resp);
      setPanelState(deriveInitialPanelFromBackend(resp));
    } catch (err: unknown) {
      setPanelState('ERROR');
      setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch biometric enrollment status.');
    } finally {
      setLoadingStatus(false);
    }
  }, [client, eligibility.allowed]);

  useEffect(() => {
    void loadSelfStatus();
  }, [loadSelfStatus]);

  const startWebcam = async () => {
    setCameraError(null);
    setErrorMsg(null);
    setSuccessNotice(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Browser camera access is unavailable in this environment (HTTPS or localhost browser context required).'
      );
      return;
    }
    stopCamera();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      if (!isMountedRef.current) {
        stopCameraMediaStream(stream);
        return;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraActive(true);
      setPanelState('CAPTURE_IN_PROGRESS');
    } catch (err: unknown) {
      stopCamera();
      setCameraError(mapCameraErrorToUserMessage(err));
    }
  };

  useEffect(() => {
    if (cameraActive && videoRef.current && streamRef.current && videoRef.current.srcObject !== streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => {});
    }
  }, [cameraActive, panelState]);

  const allPoseSteps: readonly CapturePoseStep[] = useMemo(
    () => [...REQUIRED_CAPTURE_STEPS, OPTIONAL_EXTRA_STEP],
    []
  );

  const captureFrameForStep = (stepIndex: number) => {
    const video = videoRef.current;
    if (!video || !cameraActive) {
      setCameraError('Start the camera before capturing a face sample.');
      return;
    }
    const width = video.videoWidth || 640;
    const height = video.videoHeight || 480;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setCameraError('Unable to capture frame from webcam canvas.');
      return;
    }
    ctx.drawImage(video, 0, 0, width, height);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setCameraError('Failed to encode captured frame. Please retry.');
          return;
        }
        const step = allPoseSteps[stepIndex] || REQUIRED_CAPTURE_STEPS[0];
        const previewUrl = URL.createObjectURL(blob);
        setCaptures((prev) => {
          const old = prev[stepIndex];
          if (old) {
            try {
              URL.revokeObjectURL(old.previewUrl);
            } catch {
              // ignore
            }
          }
          return {
            ...prev,
            [stepIndex]: { step, blob, previewUrl },
          };
        });
        setErrorMsg(null);
        // Automatically advance focus to the next uncaptured required step
        const nextMissing = REQUIRED_CAPTURE_STEPS.findIndex(
          (s) => s.index > stepIndex && !capturesRef.current[s.index]
        );
        if (nextMissing >= 0) {
          setActiveCaptureIndex(nextMissing);
        }
      },
      'image/jpeg',
      0.92
    );
  };

  const handleRetakeSample = (stepIndex: number) => {
    setCaptures((prev) => {
      const next = { ...prev };
      const old = next[stepIndex];
      if (old) {
        try {
          URL.revokeObjectURL(old.previewUrl);
        } catch {
          // ignore
        }
      }
      delete next[stepIndex];
      return next;
    });
    setActiveCaptureIndex(stepIndex);
    if (!cameraActive) {
      void startWebcam();
    }
  };

  const capturedRequiredCount = REQUIRED_CAPTURE_STEPS.filter((s) => Boolean(captures[s.index])).length;
  const canSubmit =
    consentChecked &&
    capturedRequiredCount === REQUIRED_CAPTURE_STEPS.length &&
    panelState !== 'ENROLLMENT_IN_PROGRESS' &&
    panelState !== 'QUALITY_VALIDATION' &&
    panelState !== 'DELETION_IN_PROGRESS';

  const handleBeginEnrollment = (reenrollFlow: boolean) => {
    clearCapturedSamples();
    setConsentChecked(false);
    setIsReenrolling(reenrollFlow);
    setErrorMsg(null);
    setErrorCode(null);
    setSuccessNotice(null);
    setConfirmAction(null);
    setPanelState('CONSENT_PENDING');
  };

  const handleAcceptConsentAndContinue = () => {
    if (!consentChecked) return;
    setErrorMsg(null);
    setPanelState('CONSENT_GRANTED');
    void startWebcam();
  };

  const handleSubmitEnrollment = async () => {
    if (!canSubmit) return;
    setErrorMsg(null);
    setErrorCode(null);
    setSuccessNotice(null);

    const orderedBlobs = allPoseSteps
      .map((s) => captures[s.index]?.blob)
      .filter((b): b is Blob => Boolean(b));

    const outcome = await runEnrollmentSubmission({
      client,
      files: orderedBlobs,
      consentGranted: consentChecked,
      consentPolicyVersion: BIOMETRIC_CONSENT_POLICY_VERSION,
      reenroll: isReenrolling,
      onStateChange: setPanelState,
    });

    if (outcome.panelState === 'ENROLLED' && outcome.statusPayload) {
      stopCamera();
      clearCapturedSamples();
      setStatusData(outcome.statusPayload);
      setLastActionResult(outcome.actionRecord);
      setIsReenrolling(false);
      setSuccessNotice(
        'Encrypted face templates were created and verified against AcademicCore consent records. Raw capture images were discarded.'
      );
    } else {
      stopCamera();
      setErrorMsg(outcome.errorMessage);
      setErrorCode(outcome.errorCode);
    }
  };

  const handleWithdrawConsent = async () => {
    setConfirmAction(null);
    setErrorMsg(null);
    setErrorCode(null);
    setSuccessNotice(null);
    stopCamera();
    const outcome = await runConsentWithdrawal({
      client,
      onStateChange: setPanelState,
    });
    if (outcome.panelState === 'WITHDRAWN' && outcome.statusPayload) {
      setStatusData(outcome.statusPayload);
      setLastActionResult(outcome.actionRecord);
      setSuccessNotice(
        'Biometric consent withdrawn. Active face templates were immediately purged and matching is disabled.'
      );
    } else {
      setErrorMsg(outcome.errorMessage);
      setErrorCode(outcome.errorCode);
    }
  };

  const handleDeleteBiometricData = async () => {
    setConfirmAction(null);
    setErrorMsg(null);
    setErrorCode(null);
    setSuccessNotice(null);
    stopCamera();
    const prev = panelState;
    const outcome = await runVerifiedDeletion({
      client,
      previousState: prev,
      onStateChange: setPanelState,
    });
    if (outcome.panelState === 'NOT_ENROLLED' && outcome.statusPayload) {
      clearCapturedSamples();
      setConsentChecked(false);
      setStatusData(outcome.statusPayload);
      setLastActionResult(outcome.actionRecord);
      setSuccessNotice(
        'Verified permanent deletion completed: encrypted biometric templates have been erased from the vault.'
      );
    } else {
      setErrorMsg(outcome.errorMessage);
      setErrorCode(outcome.errorCode);
    }
  };

  // Strict Gate Views (Simulation, Non-Student, Incomplete Profile, Unconfigured URL)
  if (!eligibility.allowed) {
    const isWarning = eligibility.reasonCode === 'SIMULATION_BLOCKED' || eligibility.reasonCode === 'PROFILE_INCOMPLETE';
    return (
      <div className="bg-white rounded-lg border border-[#E2E8F0] shadow-2xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ScanFace className="w-4 h-4 text-[#4F46E5]" />
            <h2 className="text-xs font-bold text-[#0F172A] uppercase tracking-wider">
              Face Recognition Biometric Enrollment
            </h2>
          </div>
          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
            Access Restricted
          </span>
        </div>
        <div className="p-5">
          <div
            className={`p-4 rounded-lg border text-xs flex items-start gap-3 ${
              isWarning
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-slate-50 border-slate-200 text-slate-700'
            }`}
          >
            <ShieldAlert className={`w-5 h-5 shrink-0 mt-0.5 ${isWarning ? 'text-amber-600' : 'text-slate-500'}`} />
            <div className="space-y-1">
              <p className="font-bold">
                {eligibility.reasonCode === 'SIMULATION_BLOCKED'
                  ? 'Role Simulation Guard Active'
                  : eligibility.reasonCode === 'ENGINE_NOT_CONFIGURED'
                  ? 'Face Recognition Service Not Configured'
                  : 'Biometric Self-Enrollment Unavailable'}
              </p>
              <p className="text-[11px] leading-relaxed">{eligibility.message}</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const badge = STATE_BADGE_MAP[panelState];
  const activeStep = allPoseSteps[activeCaptureIndex] || REQUIRED_CAPTURE_STEPS[0];
  const record = statusData?.record || lastActionResult?.record || null;

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-lg border border-[#E2E8F0] shadow-2xs overflow-hidden">
        {/* Panel Header */}
        <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <ScanFace className="w-4 h-4 text-[#4F46E5]" />
            <div>
              <h2 className="text-xs font-bold text-[#0F172A] uppercase tracking-wider">
                Face Recognition & Biometric Consent
              </h2>
              <p className="text-[11px] text-slate-500">
                Optional, consent-backed student template enrollment for classroom attendance verification
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className={`text-[10px] font-bold px-2.5 py-1 rounded border ${badge.cls}`}>
              {badge.label}
            </span>
            <button
              type="button"
              onClick={() => void loadSelfStatus()}
              disabled={loadingStatus}
              title="Refresh enrollment status from Face Engine"
              className="p-1.5 rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4 text-xs" aria-live="polite">
          {/* Action Feedback Banners */}
          {successNotice && (
            <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span className="text-[11px] font-medium leading-relaxed">{successNotice}</span>
            </div>
          )}

          {errorMsg && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-900 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-bold text-[11px]">
                    Biometric Operation Failed{errorCode ? ` (${errorCode})` : ''}
                  </p>
                  <p className="text-[11px] leading-relaxed">{errorMsg}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setErrorCode(null);
                }}
                className="text-[10px] font-semibold text-red-700 underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Authoritative Student Record Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
            <div>
              <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                Student Identity
              </span>
              <p className="font-bold text-slate-900 mt-0.5">{currentUser.name}</p>
              <p className="font-mono text-[11px] text-slate-500">{currentUser.regId}</p>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                Academic Placement
              </span>
              <p className="font-bold text-slate-900 mt-0.5">
                {statusData?.identity.department_id || currentUser.departmentCode} • Section{' '}
                {statusData?.identity.section_id || currentUser.section}
              </p>
              <p className="text-[11px] text-slate-500">Semester {currentUser.semester || '-'}</p>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                Privacy Guarantee
              </span>
              <p className="font-semibold text-emerald-700 mt-0.5 flex items-center gap-1">
                <Lock className="w-3 h-3" /> AES-256-GCM Templates Only
              </p>
              <p className="text-[11px] text-slate-500">Raw photos never retained</p>
            </div>
          </div>

          {/* VIEW A: Current Server Status Card (NOT_ENROLLED / ENROLLED / WITHDRAWN) */}
          {(panelState === 'NOT_ENROLLED' ||
            panelState === 'ENROLLED' ||
            panelState === 'WITHDRAWN' ||
            panelState === 'DELETION_IN_PROGRESS' ||
            panelState === 'ERROR') && (
            <div className="space-y-4">
              {record && (
                <div className="p-4 rounded-lg border border-slate-200 bg-white space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-[#4F46E5]" /> Verified Enrollment Metadata
                    </h3>
                    <span className="font-mono text-[10px] text-slate-500">
                      Policy: {record.consent_policy_version}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px]">
                    <div className="p-2.5 rounded bg-slate-50 border border-slate-100">
                      <span className="text-slate-400 block text-[10px] font-semibold">Consent Status</span>
                      <strong className="text-slate-900">{record.consent_status}</strong>
                    </div>
                    <div className="p-2.5 rounded bg-slate-50 border border-slate-100">
                      <span className="text-slate-400 block text-[10px] font-semibold">Enrollment State</span>
                      <strong className="text-slate-900">{record.enrollment_status}</strong>
                    </div>
                    <div className="p-2.5 rounded bg-slate-50 border border-slate-100">
                      <span className="text-slate-400 block text-[10px] font-semibold">Enrolled Samples</span>
                      <strong className="text-slate-900">{record.sample_count}</strong>
                    </div>
                    <div className="p-2.5 rounded bg-slate-50 border border-slate-100">
                      <span className="text-slate-400 block text-[10px] font-semibold">Encrypted Vault</span>
                      <strong className={record.vault_template_present ? 'text-emerald-700' : 'text-slate-600'}>
                        {record.vault_template_present ? 'Active Template Stored' : 'No Active Template'}
                      </strong>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-x-5 gap-y-1 text-[10px] text-slate-500 font-mono">
                    <span>Template: {record.template_version}</span>
                    <span>Enrolled: {new Date(record.enrollment_timestamp).toLocaleString()}</span>
                    {record.withdrawal_timestamp && (
                      <span>Withdrawn: {new Date(record.withdrawal_timestamp).toLocaleString()}</span>
                    )}
                    {record.deleted_at && (
                      <span>Deleted: {new Date(record.deleted_at).toLocaleString()}</span>
                    )}
                  </div>
                </div>
              )}

              {/* Primary CTA Buttons */}
              <div className="flex flex-wrap items-center gap-3">
                {panelState === 'ERROR' && consentChecked && capturedRequiredCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setErrorCode(null);
                      setPanelState('CAPTURE_IN_PROGRESS');
                      void startWebcam();
                    }}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#4F46E5] hover:bg-indigo-700 text-white font-semibold text-xs cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Return to Capture & Retake Samples
                  </button>
                )}

                {panelState !== 'ENROLLED' && (
                  <button
                    type="button"
                    onClick={() => handleBeginEnrollment(false)}
                    disabled={loadingStatus || panelState === 'DELETION_IN_PROGRESS'}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#0F172A] hover:bg-slate-800 text-white font-semibold text-xs cursor-pointer disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5 text-indigo-300" />
                    {panelState === 'WITHDRAWN' ? 'Re-Consent & Enroll Face' : 'Begin Face Enrollment'}
                  </button>
                )}

                {panelState === 'ENROLLED' && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleBeginEnrollment(true)}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#4F46E5] hover:bg-indigo-700 text-white font-semibold text-xs cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Re-Enroll Face Samples
                    </button>

                    <button
                      type="button"
                      onClick={() => setConfirmAction('withdraw')}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 font-semibold text-xs cursor-pointer"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                      Withdraw Consent
                    </button>
                  </>
                )}

                {(panelState === 'ENROLLED' ||
                  panelState === 'WITHDRAWN' ||
                  panelState === 'ERROR' ||
                  panelState === 'DELETION_IN_PROGRESS') && (
                  <button
                    type="button"
                    onClick={() => setConfirmAction('delete')}
                    disabled={panelState === 'DELETION_IN_PROGRESS'}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-semibold text-xs cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {panelState === 'DELETION_IN_PROGRESS'
                      ? 'Deleting Biometric Data...'
                      : 'Delete Biometric Data Permanently'}
                  </button>
                )}
              </div>

              {/* Explicit Confirmation Dialogs (Withdraw vs Permanent Deletion kept clearly separate) */}
              {confirmAction === 'withdraw' && (
                <div className="p-4 rounded-lg bg-amber-50 border border-amber-300 space-y-2.5">
                  <p className="font-bold text-amber-950">Confirm Biometric Consent Withdrawal</p>
                  <p className="text-[11px] text-amber-900 leading-relaxed">
                    Withdrawing consent immediately disables face recognition matching for your account and purges
                    your active biometric templates. Your historical manual attendance remains unaffected.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleWithdrawConsent()}
                      className="px-3.5 py-1.5 rounded bg-amber-700 hover:bg-amber-800 text-white font-semibold text-xs cursor-pointer"
                    >
                      Yes, Withdraw Consent
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmAction(null)}
                      className="px-3 py-1.5 rounded bg-white border border-amber-300 text-amber-900 font-semibold text-xs cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {confirmAction === 'delete' && (
                <div className="p-4 rounded-lg bg-red-50 border border-red-300 space-y-2.5">
                  <p className="font-bold text-red-950">Confirm Permanent Biometric Template Deletion</p>
                  <p className="text-[11px] text-red-900 leading-relaxed">
                    This action permanently deletes your encrypted 128-D face templates from the biometric vault and
                    records verified deletion metadata. You can re-enroll later only by granting fresh consent.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleDeleteBiometricData()}
                      className="px-3.5 py-1.5 rounded bg-red-700 hover:bg-red-800 text-white font-semibold text-xs cursor-pointer"
                    >
                      Yes, Permanently Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmAction(null)}
                      className="px-3 py-1.5 rounded bg-white border border-red-300 text-red-900 font-semibold text-xs cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* VIEW B: Explicit Biometric Consent Notice (STEP 2 & STEP 3) */}
          {panelState === 'CONSENT_PENDING' && (
            <div className="p-4 sm:p-5 rounded-lg border border-indigo-200 bg-indigo-50/40 space-y-4">
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-[#0F172A]">
                  Biometric Face Recognition Informed Consent Notice ({BIOMETRIC_CONSENT_POLICY_VERSION})
                </h3>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Please read these terms carefully before capturing your face samples:
                </p>
              </div>

              <ul className="space-y-2 text-[11px] text-slate-700 list-disc pl-5 leading-relaxed">
                <li>
                  <strong>Purpose:</strong> Your facial geometry templates are used solely to assist authorized course
                  faculty in matching classroom group attendance photographs to enrolled section students.
                </li>
                <li>
                  <strong>Encrypted Storage & Zero Raw Photo Retention:</strong> Captured webcam frames are processed in
                  server memory into 128-dimensional mathematical templates and encrypted at rest using{' '}
                  <strong>AES-256-GCM</strong>. Raw enrollment photos are discarded immediately and never uploaded to
                  Firebase Storage or saved in browser storage.
                </li>
                <li>
                  <strong>Authorized Access:</strong> Only server-authenticated AcademicCore faculty assigned to your
                  department/section may trigger attendance photo analysis; no student or unauthorized staff can access
                  your templates.
                </li>
                <li>
                  <strong>Retention & Erasure Rights:</strong> Templates are retained only while your enrollment consent
                  is active. You can withdraw consent (disabling matching immediately) or request verified permanent
                  deletion here at any time.
                </li>
                <li>
                  <strong>Voluntary Participation:</strong> Participation is optional. Ordinary manual roll-call
                  attendance by faculty remains fully available regardless of enrollment choice.
                </li>
              </ul>

              <label className="flex items-start gap-2.5 p-3 rounded-md bg-white border border-indigo-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-[#4F46E5] focus:ring-[#4F46E5]"
                />
                <span className="text-[11px] font-semibold text-slate-800 leading-relaxed">
                  I have read and explicitly consent to encrypted biometric face template enrollment under{' '}
                  <span className="font-mono">{BIOMETRIC_CONSENT_POLICY_VERSION}</span>.
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleAcceptConsentAndContinue}
                  disabled={!consentChecked}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#4F46E5] hover:bg-indigo-700 text-white font-semibold text-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Agree & Start Camera Capture
                </button>
                <button
                  type="button"
                  onClick={() => void loadSelfStatus()}
                  className="px-3.5 py-2 rounded-md bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold text-xs cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* VIEW C: Multi-Angle Live Webcam Capture & Submission (STEP 4 – STEP 9) */}
          {(panelState === 'CONSENT_GRANTED' ||
            panelState === 'CAPTURE_IN_PROGRESS' ||
            panelState === 'QUALITY_VALIDATION' ||
            panelState === 'ENROLLMENT_IN_PROGRESS') && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Left: Live Webcam Feed */}
                <div className="rounded-lg border border-slate-200 bg-slate-950 text-white overflow-hidden flex flex-col justify-between">
                  <div className="px-3.5 py-2.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between text-[11px]">
                    <span className="font-semibold flex items-center gap-1.5">
                      {cameraActive ? (
                        <>
                          <Video className="w-3.5 h-3.5 text-emerald-400" /> Live Webcam Preview
                        </>
                      ) : (
                        <>
                          <VideoOff className="w-3.5 h-3.5 text-amber-400" /> Camera Standby
                        </>
                      )}
                    </span>
                    <span className="font-mono text-[10px] text-indigo-300">
                      Step {activeStep.index + 1}: {activeStep.label}
                    </span>
                  </div>

                  <div className="relative aspect-[4/3] bg-slate-950 flex items-center justify-center">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
                    />
                    {!cameraActive && (
                      <div className="p-6 text-center space-y-3">
                        <Camera className="w-8 h-8 text-slate-400 mx-auto" />
                        <p className="text-[11px] text-slate-300 max-w-xs mx-auto leading-relaxed">
                          {cameraError || 'Allow camera permission to capture guided face angles.'}
                        </p>
                        <button
                          type="button"
                          onClick={() => void startWebcam()}
                          className="px-3.5 py-1.5 rounded bg-[#4F46E5] hover:bg-indigo-700 text-white font-semibold text-xs cursor-pointer"
                        >
                          Retry Camera Start
                        </button>
                      </div>
                    )}
                    {cameraActive && (
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                        <div className="w-44 h-56 rounded-full border-2 border-dashed border-indigo-300/75" />
                      </div>
                    )}
                  </div>

                  <div className="p-3 bg-slate-900 border-t border-slate-800 space-y-2">
                    <p className="text-[11px] text-slate-300">{activeStep.instruction}</p>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => captureFrameForStep(activeStep.index)}
                        disabled={!cameraActive || panelState === 'ENROLLMENT_IN_PROGRESS'}
                        className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs cursor-pointer disabled:opacity-50"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        Capture {activeStep.label}
                      </button>
                      {cameraActive && (
                        <button
                          type="button"
                          onClick={stopCamera}
                          className="px-3 py-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                        >
                          Stop Camera
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right: Guided Angle Checklist & Thumbnails */}
                <div className="space-y-3">
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                    <p className="font-bold text-slate-800 text-xs">
                      Guided Multi-Angle Samples ({capturedRequiredCount}/{REQUIRED_CAPTURE_STEPS.length} required)
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Capture distinct front, slight left, and slight right angles. Duplicate or blurry shots will be
                      rejected automatically.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    {allPoseSteps.map((step) => {
                      const captured = captures[step.index];
                      const isOptional = step.key === 'extra';
                      const isCurrent = activeCaptureIndex === step.index;
                      return (
                        <div
                          key={step.key}
                          onClick={() => setActiveCaptureIndex(step.index)}
                          className={`p-2.5 rounded-lg border cursor-pointer transition-colors ${
                            isCurrent
                              ? 'border-[#4F46E5] bg-indigo-50/40'
                              : captured
                              ? 'border-emerald-200 bg-emerald-50/30'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between mb-1.5">
                            <span className="text-[11px] font-bold text-slate-800">
                              {step.index + 1}. {step.label}
                            </span>
                            <span className="text-[9px] font-semibold uppercase text-slate-400">
                              {isOptional ? 'Optional' : 'Required'}
                            </span>
                          </div>

                          {captured ? (
                            <div className="space-y-1.5">
                              <img
                                src={captured.previewUrl}
                                alt={`${step.label} preview`}
                                className="w-full h-24 object-cover rounded border border-emerald-200"
                              />
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRetakeSample(step.index);
                                }}
                                className="w-full flex items-center justify-center gap-1 py-1 rounded bg-white border border-slate-200 text-[10px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" /> Retake Angle
                              </button>
                            </div>
                          ) : (
                            <div className="h-24 rounded border border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center text-slate-400 text-[10px] text-center px-2">
                              <Camera className="w-4 h-4 mb-1" />
                              <span>{isCurrent ? 'Selected — Ready to capture' : 'Click to select'}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => void handleSubmitEnrollment()}
                      disabled={!canSubmit}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#0F172A] hover:bg-slate-800 text-white font-semibold text-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Upload className="w-3.5 h-3.5 text-emerald-400" />
                      {panelState === 'ENROLLMENT_IN_PROGRESS' || panelState === 'QUALITY_VALIDATION'
                        ? 'Validating & Encrypting Templates...'
                        : 'Submit & Encrypt Biometric Samples'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        stopCamera();
                        clearCapturedSamples();
                        void loadSelfStatus();
                      }}
                      disabled={panelState === 'ENROLLMENT_IN_PROGRESS'}
                      className="px-3.5 py-2 rounded-md bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold text-xs cursor-pointer disabled:opacity-50"
                    >
                      Cancel Capture
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Last Sample Quality Report (if returned by backend) */}
          {lastActionResult && lastActionResult.samples.length > 0 && (
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
              <p className="text-[11px] font-bold text-slate-700">
                Server Sample Quality Diagnostics ({lastActionResult.samples.length} validated samples)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[10px]">
                {lastActionResult.samples.map((s) => (
                  <div key={s.sample_index} className="p-2 rounded bg-white border border-slate-200">
                    <div className="flex items-center justify-between font-bold text-slate-800">
                      <span>Sample #{s.sample_index + 1}</span>
                      <span className="text-emerald-700">{s.quality.category}</span>
                    </div>
                    <p className="text-slate-500 font-mono mt-0.5">
                      Score: {s.detector_score.toFixed(3)} • Blur: {s.quality.blur_score.toFixed(0)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
