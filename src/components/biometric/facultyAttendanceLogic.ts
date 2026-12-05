import {
  AcademicCoreFaceEngineClient,
  AttendanceDetectedFaceDTO,
  AttendancePhotoAnalyzeResponseDTO,
  AttendanceRosterReadinessResponseDTO,
  AttendanceRosterStudentDTO,
  FaceEngineApiError,
} from '../../services/faceEngineClient';
import { isSubjectSectionAuthorized } from '../../lib/subjectSecurity';
import { normalizeSectionCode } from '../../lib/subjectSync';
import { StudentAttendanceStatus, Subject, UserProfile, UserRole } from '../../types';

export const MIN_SAFE_ATTENDANCE_MATCH_SIMILARITY = 0.70;

export type FacultyAiMatchDecisionStatus =
  | 'MATCHED_SAFE'
  | 'BLOCKED_LOW_CONFIDENCE'
  | 'BLOCKED_DUPLICATE_ROSTER_ID'
  | 'BLOCKED_DUPLICATE_FACE'
  | 'BLOCKED_LOW_QUALITY'
  | 'BLOCKED_INELIGIBLE_CONSENT'
  | 'NONE';

export interface RosterStudentAiMatch {
  studentId: string;
  decision: FacultyAiMatchDecisionStatus;
  faceIndex: number | null;
  similarityScore: number | null;
  biometricStatus: AttendanceRosterStudentDTO['biometric_status'] | 'UNKNOWN';
  reason: string;
}

export interface AttendanceReconciliationResult {
  matchesByStudentId: Record<string, RosterStudentAiMatch>;
  matchedStudentIds: string[];
  rejectedOutOfRosterIds: string[];
  duplicateRosterIds: string[];
  ineligibleBlockedStudentIds: string[];
  lowConfidenceBlockedStudentIds: string[];
  duplicateFaceConflictCount: number;
  uncertainFaces: AttendanceDetectedFaceDTO[];
  unknownFaces: AttendanceDetectedFaceDTO[];
  lowQualityBlockedFaces: AttendanceDetectedFaceDTO[];
  unresolvedAmbiguousCount: number;
  updatedRoster: StudentAttendanceStatus[];
}

export interface ReconcileAttendanceParams {
  roster: readonly StudentAttendanceStatus[];
  analysis: AttendancePhotoAnalyzeResponseDTO;
  applySafeSuggestions?: boolean;
  markUnmatchedAbsent?: boolean;
  minSimilarityThreshold?: number;
  manuallyReviewedStudentIds?: ReadonlySet<string>;
}

export interface CommitValidationParams {
  currentUser: UserProfile | null | undefined;
  actualRole: UserRole | null | undefined;
  currentRole: UserRole | null | undefined;
  isSimulatingRole: boolean;
  selectedSubjectId: string;
  selectedSection: string;
  subjects: Subject[];
  roster: readonly StudentAttendanceStatus[];
  classPhoto: string | null | undefined;
  reconciliation?: AttendanceReconciliationResult | null;
  ambiguousResultsReviewed?: boolean;
  aiSuggestionsApplied?: boolean;
  facultyAiApproved?: boolean;
}

export type CommitValidationReasonCode =
  | 'OK'
  | 'UNAUTHENTICATED'
  | 'SIMULATION_UNAUTHORIZED'
  | 'SUBJECT_SECTION_UNAUTHORIZED'
  | 'MISSING_EVIDENCE'
  | 'INVALID_EVIDENCE'
  | 'EMPTY_ROSTER'
  | 'AMBIGUOUS_RESULTS_UNREVIEWED'
  | 'AI_APPROVAL_REQUIRED';

export interface AttendanceCommitValidationResult {
  valid: boolean;
  reasonCode: CommitValidationReasonCode;
  message: string;
}

const IMAGE_DATA_URL_RE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i;

/**
 * Converts a captured/uploaded image data URL (e.g. JPEG/PNG canvas output) into a binary Blob
 * suitable for multipart upload without writing to browser storage or making network fetches.
 */
export function dataUrlToImageBlob(dataUrl: string): Blob {
  const trimmed = (dataUrl || '').trim();
  const match = IMAGE_DATA_URL_RE.exec(trimmed);
  if (!match) {
    throw new Error('Invalid image data URL: expected a base64-encoded image/jpeg, image/png, or image/webp payload.');
  }

  const rawMime = match[1].toLowerCase();
  const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  const base64Body = match[2].replace(/\s+/g, '');

  let binaryString: string;
  try {
    binaryString = atob(base64Body);
  } catch {
    throw new Error('Invalid image data URL: malformed base64 encoding.');
  }

  if (!binaryString || binaryString.length === 0) {
    throw new Error('Invalid image data URL: image payload is empty.');
  }

  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i += 1) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function normalizeIdentifier(value: string | null | undefined): string {
  return (value || '').trim().toUpperCase();
}

function isUsableFaceQuality(face: AttendanceDetectedFaceDTO): boolean {
  return (
    face.quality.category === 'USABLE' &&
    face.quality.landmarks_valid === true &&
    face.quality.crop_within_bounds === true &&
    face.quality.alignment_success === true
  );
}

function findRosterEntryConsent(
  analysisRoster: readonly AttendanceRosterStudentDTO[],
  face: AttendanceDetectedFaceDTO,
  resolvedRosterStudent: StudentAttendanceStatus
): AttendanceRosterStudentDTO | undefined {
  const exactByResolvedId = analysisRoster.find(
    item => item.student_id === resolvedRosterStudent.studentId
  );
  if (exactByResolvedId) return exactByResolvedId;

  // Never borrow consent from a different candidate UID when exact ID lookup missed
  const candUid = (face.candidate_student_id || '').trim();
  if (candUid) {
    return undefined;
  }

  const candDocId = (face.candidate_student_doc_id || '').trim();
  if (candDocId) {
    const byDocId = analysisRoster.find(item => item.student_doc_id === candDocId);
    if (byDocId && (!byDocId.student_id || byDocId.student_id === resolvedRosterStudent.studentId)) {
      return byDocId;
    }
    return undefined;
  }

  const normUsn = normalizeIdentifier(resolvedRosterStudent.usn);
  if (normUsn) {
    return analysisRoster.find(
      item =>
        normalizeIdentifier(item.roll_number) === normUsn &&
        (!item.student_id || item.student_id === resolvedRosterStudent.studentId)
    );
  }
  return undefined;
}

/**
 * Reconciles Face Engine classroom photo analysis strictly against the existing authorized roster.
 *
 * Security & manual-control guarantees:
 * - Never creates student records or alters student identifiers.
 * - Rejects out-of-roster matches, duplicate roster identifiers, and duplicate face claims.
 * - Never auto-marks UNCERTAIN, UNKNOWN, low-quality, withdrawn, unconsented, or ineligible students present.
 * - Preserves manual attendance decisions and never marks unmatched students absent silently.
 */
export function reconcileFaceAnalysisWithRoster(
  params: ReconcileAttendanceParams
): AttendanceReconciliationResult {
  const {
    roster,
    analysis,
    applySafeSuggestions = false,
    markUnmatchedAbsent = false,
    minSimilarityThreshold = MIN_SAFE_ATTENDANCE_MATCH_SIMILARITY,
    manuallyReviewedStudentIds,
  } = params;

  const studentIdCounts = new Map<string, number>();
  const usnCounts = new Map<string, number>();

  for (const row of roster) {
    const sid = (row.studentId || '').trim();
    if (sid) {
      studentIdCounts.set(sid, (studentIdCounts.get(sid) || 0) + 1);
    }
    const normUsn = normalizeIdentifier(row.usn);
    if (normUsn) {
      usnCounts.set(normUsn, (usnCounts.get(normUsn) || 0) + 1);
    }
  }

  const duplicateRosterIdSet = new Set<string>();
  const duplicateUsnSet = new Set<string>();
  for (const [sid, count] of studentIdCounts.entries()) {
    if (count > 1) duplicateRosterIdSet.add(sid);
  }
  for (const [usn, count] of usnCounts.entries()) {
    if (count > 1) duplicateUsnSet.add(usn);
  }

  const resolveUniqueRosterStudent = (
    face: AttendanceDetectedFaceDTO
  ): { status: 'FOUND'; student: StudentAttendanceStatus } | { status: 'DUPLICATE'; key: string } | { status: 'NOT_FOUND' } => {
    const candUid = (face.candidate_student_id || '').trim();
    const candDocId = (face.candidate_student_doc_id || '').trim();
    const candRoll = normalizeIdentifier(face.candidate_roll_number);

    // Strict rule: when a non-empty candidate UID is present, it MUST resolve cleanly by UID alone.
    // Never fall through to USN/roll fallback when UID is missing from roster or conflicts with USN.
    if (candUid) {
      if (duplicateRosterIdSet.has(candUid)) {
        return { status: 'DUPLICATE', key: candUid };
      }
      const exactUidMatches = roster.filter(r => r.studentId.trim() === candUid);
      if (exactUidMatches.length > 1) {
        return { status: 'DUPLICATE', key: candUid };
      }
      if (exactUidMatches.length === 1) {
        const matched = exactUidMatches[0];
        const matchedUsn = normalizeIdentifier(matched.usn);
        if (duplicateUsnSet.has(matchedUsn)) {
          return { status: 'DUPLICATE', key: matched.studentId };
        }
        if (candRoll && matchedUsn && candRoll !== matchedUsn) {
          return { status: 'NOT_FOUND' };
        }
        return { status: 'FOUND', student: matched };
      }
      return { status: 'NOT_FOUND' };
    }

    if (candDocId) {
      if (duplicateRosterIdSet.has(candDocId)) {
        return { status: 'DUPLICATE', key: candDocId };
      }
      const docMatches = roster.filter(r => r.studentId.trim() === candDocId);
      if (docMatches.length > 1) {
        return { status: 'DUPLICATE', key: candDocId };
      }
      if (docMatches.length === 1) {
        const matched = docMatches[0];
        const matchedUsn = normalizeIdentifier(matched.usn);
        if (candRoll && matchedUsn && candRoll !== matchedUsn) {
          return { status: 'NOT_FOUND' };
        }
        return { status: 'FOUND', student: matched };
      }
      return { status: 'NOT_FOUND' };
    }

    // Permitted USN fallback ONLY when backend returned neither candidate_student_id nor candidate_student_doc_id
    if (candRoll) {
      if (duplicateUsnSet.has(candRoll)) {
        return { status: 'DUPLICATE', key: candRoll };
      }
      const rollMatches = roster.filter(r => normalizeIdentifier(r.usn) === candRoll);
      if (rollMatches.length === 1) {
        return { status: 'FOUND', student: rollMatches[0] };
      }
    }

    return { status: 'NOT_FOUND' };
  };

  const uncertainFaces: AttendanceDetectedFaceDTO[] = [];
  const unknownFaces: AttendanceDetectedFaceDTO[] = [];
  const lowQualityBlockedFaces: AttendanceDetectedFaceDTO[] = [];
  const rejectedOutOfRosterIds = new Set<string>();
  const duplicateRosterIds = new Set<string>(duplicateRosterIdSet);
  const ineligibleBlockedStudentIds = new Set<string>();
  const lowConfidenceBlockedStudentIds = new Set<string>();
  const blockedDuplicateFaceStudents = new Set<string>();
  const matchesByStudentId: Record<string, RosterStudentAiMatch> = {};

  // Track candidate MATCHED faces claiming each roster studentId to prevent duplicate assignment
  const claimsByStudentId = new Map<string, { student: StudentAttendanceStatus; faces: AttendanceDetectedFaceDTO[] }>();
  let duplicateFaceConflictCount = 0;

  for (const face of analysis.faces) {
    if (face.match_status === 'UNCERTAIN') {
      uncertainFaces.push(face);
      if (face.duplicate_conflict) {
        duplicateFaceConflictCount += 1;
      }
      continue;
    }

    if (face.match_status === 'UNKNOWN') {
      unknownFaces.push(face);
      continue;
    }

    // Only MATCHED faces reach here
    if (face.duplicate_conflict) {
      duplicateFaceConflictCount += 1;
      const dupTarget = resolveUniqueRosterStudent(face);
      if (dupTarget.status === 'FOUND') {
        blockedDuplicateFaceStudents.add(dupTarget.student.studentId);
      }
      continue;
    }

    const resolution = resolveUniqueRosterStudent(face);
    if (resolution.status === 'NOT_FOUND') {
      const rejectedId = (face.candidate_student_id || face.candidate_student_doc_id || '').trim();
      if (rejectedId) {
        rejectedOutOfRosterIds.add(rejectedId);
      }
      continue;
    }
    if (resolution.status === 'DUPLICATE') {
      duplicateRosterIds.add(resolution.key);
      continue;
    }

    const rosterStudent = resolution.student;
    const entry = claimsByStudentId.get(rosterStudent.studentId) || { student: rosterStudent, faces: [] };
    entry.faces.push(face);
    claimsByStudentId.set(rosterStudent.studentId, entry);
  }

  // Flag any student claimed by >1 MATCHED face inside the same analysis payload
  for (const [sid, claim] of claimsByStudentId.entries()) {
    if (claim.faces.length > 1 || blockedDuplicateFaceStudents.has(sid)) {
      duplicateFaceConflictCount += claim.faces.length;
      matchesByStudentId[sid] = {
        studentId: sid,
        decision: 'BLOCKED_DUPLICATE_FACE',
        faceIndex: claim.faces[0]?.face_index ?? null,
        similarityScore: claim.faces[0]?.similarity_score ?? null,
        biometricStatus: 'UNKNOWN',
        reason: 'Multiple detected faces claimed the same student identity; manual verification required.',
      };
      continue;
    }

    const face = claim.faces[0];
    if (!isUsableFaceQuality(face)) {
      lowQualityBlockedFaces.push(face);
      matchesByStudentId[sid] = {
        studentId: sid,
        decision: 'BLOCKED_LOW_QUALITY',
        faceIndex: face.face_index,
        similarityScore: face.similarity_score,
        biometricStatus: 'UNKNOWN',
        reason: 'Matched face crop quality was not USABLE; automatic present suggestion blocked.',
      };
      continue;
    }

    const ledgerEntry = findRosterEntryConsent(analysis.roster, face, claim.student);
    const consentEligible =
      ledgerEntry !== undefined &&
      ledgerEntry.biometric_status === 'ENROLLED_CONSENTED' &&
      ledgerEntry.consent_status === 'GRANTED' &&
      ledgerEntry.eligible_for_matching === true;

    if (!consentEligible) {
      ineligibleBlockedStudentIds.add(sid);
      matchesByStudentId[sid] = {
        studentId: sid,
        decision: 'BLOCKED_INELIGIBLE_CONSENT',
        faceIndex: face.face_index,
        similarityScore: face.similarity_score,
        biometricStatus: ledgerEntry?.biometric_status ?? 'UNKNOWN',
        reason: 'Student biometric consent or enrollment eligibility is not active.',
      };
      continue;
    }

    const similarity = typeof face.similarity_score === 'number' ? face.similarity_score : 0;
    if (similarity < minSimilarityThreshold) {
      lowConfidenceBlockedStudentIds.add(sid);
      matchesByStudentId[sid] = {
        studentId: sid,
        decision: 'BLOCKED_LOW_CONFIDENCE',
        faceIndex: face.face_index,
        similarityScore: face.similarity_score,
        biometricStatus: ledgerEntry.biometric_status,
        reason: `Match confidence (${Math.round(similarity * 100)}%) is below the ${Math.round(minSimilarityThreshold * 100)}% threshold.`,
      };
      continue;
    }

    matchesByStudentId[sid] = {
      studentId: sid,
      decision: 'MATCHED_SAFE',
      faceIndex: face.face_index,
      similarityScore: face.similarity_score,
      biometricStatus: ledgerEntry.biometric_status,
      reason: 'Single high-confidence face match verified against active consented roster.',
    };
  }

  for (const row of roster) {
    if (!matchesByStudentId[row.studentId]) {
      const isDup =
        duplicateRosterIds.has(row.studentId) ||
        duplicateUsnSet.has(normalizeIdentifier(row.usn));
      if (isDup) {
        duplicateRosterIds.add(row.studentId);
        matchesByStudentId[row.studentId] = {
          studentId: row.studentId,
          decision: 'BLOCKED_DUPLICATE_ROSTER_ID',
          faceIndex: null,
          similarityScore: null,
          biometricStatus: 'UNKNOWN',
          reason: 'Duplicate student identifier in roster prevented automatic matching.',
        };
      }
    }
  }

  const matchedStudentIds = Object.values(matchesByStudentId)
    .filter(m => m.decision === 'MATCHED_SAFE')
    .map(m => m.studentId);
  const safeMatchSet = new Set<string>(matchedStudentIds);

  const updatedRoster: StudentAttendanceStatus[] = roster.map(student => {
    if (!applySafeSuggestions) {
      return { ...student };
    }
    if (manuallyReviewedStudentIds?.has(student.studentId)) {
      return { ...student };
    }
    if (safeMatchSet.has(student.studentId)) {
      return {
        ...student,
        status: 'present',
      };
    }
    if (markUnmatchedAbsent) {
      return {
        ...student,
        status: 'absent',
      };
    }
    // Preserve existing status when markUnmatchedAbsent is not explicitly enabled
    return { ...student };
  });

  const unresolvedAmbiguousCount =
    uncertainFaces.length +
    duplicateFaceConflictCount +
    rejectedOutOfRosterIds.size +
    duplicateRosterIds.size +
    ineligibleBlockedStudentIds.size +
    lowQualityBlockedFaces.length;

  return {
    matchesByStudentId,
    matchedStudentIds,
    rejectedOutOfRosterIds: Array.from(rejectedOutOfRosterIds),
    duplicateRosterIds: Array.from(duplicateRosterIds),
    ineligibleBlockedStudentIds: Array.from(ineligibleBlockedStudentIds),
    lowConfidenceBlockedStudentIds: Array.from(lowConfidenceBlockedStudentIds),
    duplicateFaceConflictCount,
    uncertainFaces,
    unknownFaces,
    lowQualityBlockedFaces,
    unresolvedAmbiguousCount,
    updatedRoster,
  };
}

export function isValidEvidenceValue(value: string | null | undefined): boolean {
  const cleaned = (value || '').trim();
  if (!cleaned) return false;
  if (cleaned.startsWith('https://') || cleaned.startsWith('http://')) {
    return cleaned.length > 10;
  }
  return IMAGE_DATA_URL_RE.test(cleaned);
}

export type FacultyBiometricAccessReasonCode =
  | 'OK'
  | 'UNAUTHORIZED_ROLE'
  | 'SIMULATION_BLOCKED'
  | 'MISSING_SUBJECT'
  | 'MISSING_SECTION'
  | 'SUBJECT_SECTION_UNAUTHORIZED'
  | 'ENGINE_NOT_CONFIGURED'
  | 'MISSING_PHOTO';

export interface FacultyBiometricAccessResult {
  canSeePanel: boolean;
  canReadRoster: boolean;
  canAnalyzePhoto: boolean;
  reasonCode: FacultyBiometricAccessReasonCode;
  message: string;
}

/**
 * Evaluates whether the real authenticated user can inspect and invoke Face Engine
 * faculty attendance analysis for the selected subject, section, and classroom photo.
 */
export function evaluateFacultyBiometricAccess(params: {
  currentUser: UserProfile | null | undefined;
  actualRole: UserRole | null | undefined;
  currentRole: UserRole | null | undefined;
  isSimulatingRole: boolean;
  selectedSubject: Subject | null | undefined;
  selectedSection: string;
  subjects: Subject[];
  classPhoto: string | null | undefined;
  clientConfigured: boolean;
}): FacultyBiometricAccessResult {
  const {
    currentUser,
    actualRole,
    currentRole,
    isSimulatingRole,
    selectedSubject,
    selectedSection,
    subjects,
    classPhoto,
    clientConfigured,
  } = params;

  const realRole = actualRole || currentRole;
  if (!currentUser || !realRole || realRole === 'student') {
    return {
      canSeePanel: false,
      canReadRoster: false,
      canAnalyzePhoto: false,
      reasonCode: 'UNAUTHORIZED_ROLE',
      message: 'Face Recognition attendance assist is restricted to authenticated staff accounts.',
    };
  }

  if (isSimulatingRole) {
    return {
      canSeePanel: true,
      canReadRoster: false,
      canAnalyzePhoto: false,
      reasonCode: 'SIMULATION_BLOCKED',
      message:
        'Role Simulation Active: AI class-photo analysis is disabled during role simulation. Manual attendance remains active.',
    };
  }

  if (!selectedSubject || !selectedSubject.id) {
    return {
      canSeePanel: true,
      canReadRoster: false,
      canAnalyzePhoto: false,
      reasonCode: 'MISSING_SUBJECT',
      message: 'Select an authorized subject before running biometric roster checks or photo analysis.',
    };
  }

  const normSection = normalizeSectionCode(selectedSection);
  if (!normSection || normSection === 'ALL') {
    return {
      canSeePanel: true,
      canReadRoster: false,
      canAnalyzePhoto: false,
      reasonCode: 'MISSING_SECTION',
      message: 'Select a specific class section (e.g. Section A or Section B) to enable biometric analysis.',
    };
  }

  const scopeCheck = isSubjectSectionAuthorized(
    currentUser,
    realRole,
    selectedSubject.id,
    selectedSection,
    subjects
  );
  if (!scopeCheck.authorized) {
    return {
      canSeePanel: false,
      canReadRoster: false,
      canAnalyzePhoto: false,
      reasonCode: 'SUBJECT_SECTION_UNAUTHORIZED',
      message: scopeCheck.reason || 'You are not authorized to analyze attendance for this subject or section.',
    };
  }

  if (!clientConfigured) {
    return {
      canSeePanel: true,
      canReadRoster: false,
      canAnalyzePhoto: false,
      reasonCode: 'ENGINE_NOT_CONFIGURED',
      message:
        'Face Recognition Engine is not configured (VITE_FACE_ENGINE_API_URL missing). Manual attendance continues normally.',
    };
  }

  if (!isValidEvidenceValue(classPhoto)) {
    return {
      canSeePanel: true,
      canReadRoster: true,
      canAnalyzePhoto: false,
      reasonCode: 'MISSING_PHOTO',
      message: 'Capture or upload a classroom photograph above to enable AI face analysis.',
    };
  }

  return {
    canSeePanel: true,
    canReadRoster: true,
    canAnalyzePhoto: true,
    reasonCode: 'OK',
    message: 'Face Recognition assist is ready for the selected subject and section.',
  };
}

/**
 * Generates a deterministic fingerprint of the active attendance context so any change
 * to subject, section, date, or attached classroom photo invalidates stale AI results.
 */
export function buildAttendanceAnalysisSessionKey(params: {
  subjectId: string | null | undefined;
  section: string | null | undefined;
  date: string | null | undefined;
  classPhoto: string | null | undefined;
}): string {
  const subj = (params.subjectId || '').trim();
  const sec = normalizeSectionCode(params.section || '');
  const dt = (params.date || '').trim();
  const photo = (params.classPhoto || '').trim();
  const photoSig = photo ? `${photo.length}:${photo.slice(0, 32)}:${photo.slice(-32)}` : 'none';
  return `${subj}|${sec}|${dt}|${photoSig}`;
}

export interface ActiveRequestTracker {
  requestId: number;
  key: string;
  abortController: AbortController;
}

export function invalidateActiveRequest(trackerRef: { current: ActiveRequestTracker | null }): void {
  const active = trackerRef.current;
  trackerRef.current = null;
  if (active) {
    try {
      active.abortController.abort();
    } catch {
      // Ignore abort errors during cleanup
    }
  }
}

export type GuardedPhotoAnalysisOutcome =
  | { status: 'IGNORED_IN_FLIGHT' }
  | { status: 'STALE_IGNORED' }
  | {
      status: 'COMPLETED';
      analysis: AttendancePhotoAnalyzeResponseDTO;
      reconciliation: AttendanceReconciliationResult;
    }
  | { status: 'ERROR'; errorCode: string; errorMessage: string };

/**
 * Executes classroom photo analysis with request generation tracking, AbortController cancellation,
 * duplicate same-session click suppression, unmount safety, and stale-session invalidation.
 */
export async function runGuardedPhotoAnalysis(params: {
  client: Pick<AcademicCoreFaceEngineClient, 'analyzeAttendanceGroupPhoto'>;
  roster: readonly StudentAttendanceStatus[];
  photoDataUrl: string;
  departmentId: string;
  sectionId: string;
  subjectId: string;
  semester?: number;
  expectedSessionKey: string;
  getCurrentSessionKey: () => string;
  isMounted: () => boolean;
  inFlightRef?: { current: boolean };
  requestTrackerRef?: { current: ActiveRequestTracker | null };
  nextRequestIdRef?: { current: number };
  onLoadingChange?: (loading: boolean) => void;
}): Promise<GuardedPhotoAnalysisOutcome> {
  if (params.requestTrackerRef) {
    if (params.requestTrackerRef.current?.key === params.expectedSessionKey) {
      return { status: 'IGNORED_IN_FLIGHT' };
    }
    invalidateActiveRequest(params.requestTrackerRef);
  } else if (params.inFlightRef?.current) {
    return { status: 'IGNORED_IN_FLIGHT' };
  }

  const requestId = params.nextRequestIdRef ? (params.nextRequestIdRef.current += 1) : 1;
  const abortController = new AbortController();
  if (params.requestTrackerRef) {
    params.requestTrackerRef.current = {
      requestId,
      key: params.expectedSessionKey,
      abortController,
    };
  }
  if (params.inFlightRef) {
    params.inFlightRef.current = true;
  }

  const isStillCurrent = () =>
    params.isMounted() &&
    params.getCurrentSessionKey() === params.expectedSessionKey &&
    (!params.requestTrackerRef || params.requestTrackerRef.current?.requestId === requestId);

  params.onLoadingChange?.(true);

  try {
    const fileBlob = dataUrlToImageBlob(params.photoDataUrl);
    const analysis = await params.client.analyzeAttendanceGroupPhoto({
      file: fileBlob,
      filename: 'classroom_evidence.jpg',
      departmentId: params.departmentId,
      sectionId: params.sectionId,
      subjectId: params.subjectId,
      semester: params.semester,
      useTiling: true,
      topK: 3,
      signal: abortController.signal,
    });

    if (!isStillCurrent()) {
      return { status: 'STALE_IGNORED' };
    }

    const reconciliation = reconcileFaceAnalysisWithRoster({
      roster: params.roster,
      analysis,
      applySafeSuggestions: false,
    });
    return {
      status: 'COMPLETED',
      analysis,
      reconciliation,
    };
  } catch (err: unknown) {
    if (!isStillCurrent() || (err instanceof FaceEngineApiError && err.code === 'REQUEST_CANCELLED')) {
      return { status: 'STALE_IGNORED' };
    }
    const errorCode = err instanceof FaceEngineApiError ? err.code : 'ANALYSIS_FAILED';
    const errorMessage =
      err instanceof Error ? err.message : 'Unable to analyze classroom photograph.';
    return {
      status: 'ERROR',
      errorCode,
      errorMessage,
    };
  } finally {
    if (params.requestTrackerRef?.current?.requestId === requestId) {
      params.requestTrackerRef.current = null;
      if (params.isMounted()) {
        params.onLoadingChange?.(false);
      }
    } else if (!params.requestTrackerRef) {
      if (params.inFlightRef) {
        params.inFlightRef.current = false;
      }
      if (params.isMounted() && params.getCurrentSessionKey() === params.expectedSessionKey) {
        params.onLoadingChange?.(false);
      }
    }
  }
}

export type GuardedReadinessOutcome =
  | { status: 'STALE_IGNORED' }
  | { status: 'COMPLETED'; readiness: AttendanceRosterReadinessResponseDTO }
  | { status: 'ERROR'; errorCode: string; errorMessage: string };

/**
 * Executes roster biometric readiness check with AbortController cancellation,
 * generation tracking, and stale-scope loading state protection.
 */
export async function runGuardedRosterReadiness(params: {
  client: Pick<AcademicCoreFaceEngineClient, 'getAttendanceRosterReadiness'>;
  departmentId: string;
  sectionId: string;
  subjectId: string;
  semester?: number;
  expectedScopeKey: string;
  getCurrentScopeKey: () => string;
  isMounted: () => boolean;
  requestTrackerRef: { current: ActiveRequestTracker | null };
  nextRequestIdRef: { current: number };
  onLoadingChange?: (loading: boolean) => void;
}): Promise<GuardedReadinessOutcome> {
  invalidateActiveRequest(params.requestTrackerRef);
  const requestId = (params.nextRequestIdRef.current += 1);
  const abortController = new AbortController();
  params.requestTrackerRef.current = {
    requestId,
    key: params.expectedScopeKey,
    abortController,
  };

  const isStillCurrent = () =>
    params.isMounted() &&
    params.getCurrentScopeKey() === params.expectedScopeKey &&
    params.requestTrackerRef.current?.requestId === requestId;

  params.onLoadingChange?.(true);

  try {
    const readiness = await params.client.getAttendanceRosterReadiness({
      departmentId: params.departmentId,
      sectionId: params.sectionId,
      subjectId: params.subjectId,
      semester: params.semester,
      signal: abortController.signal,
    });
    if (!isStillCurrent()) {
      return { status: 'STALE_IGNORED' };
    }
    return { status: 'COMPLETED', readiness };
  } catch (err: unknown) {
    if (!isStillCurrent() || (err instanceof FaceEngineApiError && err.code === 'REQUEST_CANCELLED')) {
      return { status: 'STALE_IGNORED' };
    }
    const errorCode = err instanceof FaceEngineApiError ? err.code : 'READINESS_FAILED';
    const errorMessage =
      err instanceof FaceEngineApiError || err instanceof Error
        ? err.message
        : 'Unable to load biometric consent readiness.';
    return { status: 'ERROR', errorCode, errorMessage };
  } finally {
    if (params.requestTrackerRef.current?.requestId === requestId) {
      params.requestTrackerRef.current = null;
      if (params.isMounted()) {
        params.onLoadingChange?.(false);
      }
    }
  }
}

/**
 * Validates that faculty subject/section authorization, actual authenticated identity,
 * classroom photo evidence, and manual review of ambiguous matches are all satisfied
 * before delegating to the existing AttendanceModule commit pipeline.
 *
 * Pure function: never calls markAttendance() or performs any Firestore write.
 */
export function validateAttendanceCommitReadiness(
  params: CommitValidationParams
): AttendanceCommitValidationResult {
  const {
    currentUser,
    actualRole,
    currentRole,
    isSimulatingRole,
    selectedSubjectId,
    selectedSection,
    subjects,
    roster,
    classPhoto,
    reconciliation,
    ambiguousResultsReviewed = false,
    aiSuggestionsApplied = false,
    facultyAiApproved = false,
  } = params;

  if (!currentUser || (!actualRole && !currentRole)) {
    return {
      valid: false,
      reasonCode: 'UNAUTHENTICATED',
      message: 'Sign in with an authorized AcademicCore faculty account before committing attendance.',
    };
  }

  // Enforce backend-equivalent identity check: never let role simulation bypass actual authorization
  const effectiveActualRole = actualRole || currentRole;
  if (!effectiveActualRole || effectiveActualRole === 'student') {
    return {
      valid: false,
      reasonCode: isSimulatingRole ? 'SIMULATION_UNAUTHORIZED' : 'UNAUTHENTICATED',
      message: isSimulatingRole
        ? 'Role-simulated faculty actions are blocked because your authenticated account is not authorized faculty.'
        : 'Student accounts are not permitted to submit class attendance.',
    };
  }

  const actualAuth = isSubjectSectionAuthorized(
    currentUser,
    effectiveActualRole,
    selectedSubjectId,
    selectedSection,
    subjects
  );
  if (!actualAuth.authorized) {
    return {
      valid: false,
      reasonCode: isSimulatingRole ? 'SIMULATION_UNAUTHORIZED' : 'SUBJECT_SECTION_UNAUTHORIZED',
      message:
        actualAuth.reason ||
        'Your authenticated faculty identity is not authorized for this subject and section.',
    };
  }

  if (!classPhoto || !classPhoto.trim()) {
    return {
      valid: false,
      reasonCode: 'MISSING_EVIDENCE',
      message: 'Classroom photo evidence is required before committing attendance.',
    };
  }

  if (!isValidEvidenceValue(classPhoto)) {
    return {
      valid: false,
      reasonCode: 'INVALID_EVIDENCE',
      message: 'Classroom photo evidence format is invalid. Capture or upload a valid image.',
    };
  }

  if (!roster || roster.length === 0) {
    return {
      valid: false,
      reasonCode: 'EMPTY_ROSTER',
      message: 'Cannot commit attendance without at least one student in the authorized roster.',
    };
  }

  if (reconciliation && reconciliation.unresolvedAmbiguousCount > 0 && !ambiguousResultsReviewed) {
    return {
      valid: false,
      reasonCode: 'AMBIGUOUS_RESULTS_UNREVIEWED',
      message: `${reconciliation.unresolvedAmbiguousCount} ambiguous or blocked face detection result(s) require manual faculty review before committing attendance.`,
    };
  }

  if (aiSuggestionsApplied && !facultyAiApproved) {
    return {
      valid: false,
      reasonCode: 'AI_APPROVAL_REQUIRED',
      message: 'Faculty permission & approval confirmation is required after applying AI attendance suggestions before committing.',
    };
  }

  return {
    valid: true,
    reasonCode: 'OK',
    message: 'Attendance session is reviewed and ready for commit through the standard save workflow.',
  };
}
