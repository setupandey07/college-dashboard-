import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Info,
  Lock,
  RefreshCw,
  ScanFace,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import {
  AcademicCoreFaceEngineClient,
  AttendancePhotoAnalyzeResponseDTO,
  AttendanceRosterReadinessResponseDTO,
  createFaceEngineClient,
} from '../../services/faceEngineClient';
import { StudentAttendanceStatus, Subject, UserProfile, UserRole } from '../../types';
import {
  ActiveRequestTracker,
  AttendanceReconciliationResult,
  buildAttendanceAnalysisSessionKey,
  evaluateFacultyBiometricAccess,
  invalidateActiveRequest,
  reconcileFaceAnalysisWithRoster,
  runGuardedPhotoAnalysis,
  runGuardedRosterReadiness,
} from './facultyAttendanceLogic';

export interface FacultyAssistInitialSnapshot {
  isAnalyzing?: boolean;
  isLoadingReadiness?: boolean;
  errorMessage?: string | null;
  readiness?: AttendanceRosterReadinessResponseDTO | null;
  analysis?: AttendancePhotoAnalyzeResponseDTO | null;
  ambiguousResultsReviewed?: boolean;
}

export interface FacultyAttendanceAssistPanelProps {
  currentUser: UserProfile | null | undefined;
  actualRole: UserRole | null | undefined;
  currentRole: UserRole | null | undefined;
  isSimulatingRole: boolean;
  subject: Subject | null;
  subjects: Subject[];
  section: string;
  date: string;
  classPhoto: string | null;
  roster: StudentAttendanceStatus[];
  manuallyReviewedStudentIds: ReadonlySet<string>;
  onApplyAiRosterUpdate: (
    nextRoster: StudentAttendanceStatus[],
    reconciliation: AttendanceReconciliationResult
  ) => void;
  onToggleStudentStatus: (studentId: string, status: 'present' | 'absent' | 'late') => void;
  onAnalysisStateChange?: (state: {
    reconciliation: AttendanceReconciliationResult | null;
    ambiguousResultsReviewed: boolean;
    suggestionsApplied?: boolean;
    facultyAiApproved?: boolean;
  }) => void;
  client?: AcademicCoreFaceEngineClient;
  initialSnapshot?: FacultyAssistInitialSnapshot;
}

export const FACULTY_AI_DISCLAIMER =
  'AI recognition provides attendance suggestions only. Faculty must verify and approve all attendance before submission.';

export const FacultyAttendanceAssistPanel: React.FC<FacultyAttendanceAssistPanelProps> = ({
  currentUser,
  actualRole,
  currentRole,
  isSimulatingRole,
  subject,
  subjects,
  section,
  date,
  classPhoto,
  roster,
  manuallyReviewedStudentIds,
  onApplyAiRosterUpdate,
  onToggleStudentStatus,
  onAnalysisStateChange,
  client: injectedClient,
  initialSnapshot,
}) => {
  const client = useMemo(() => injectedClient ?? createFaceEngineClient(), [injectedClient]);

  const access = useMemo(
    () =>
      evaluateFacultyBiometricAccess({
        currentUser,
        actualRole,
        currentRole,
        isSimulatingRole,
        selectedSubject: subject,
        selectedSection: section,
        subjects,
        classPhoto,
        clientConfigured: client.isConfigured(),
      }),
    [currentUser, actualRole, currentRole, isSimulatingRole, subject, section, subjects, classPhoto, client]
  );

  const sessionKey = useMemo(
    () =>
      buildAttendanceAnalysisSessionKey({
        subjectId: subject?.id,
        section,
        date,
        classPhoto,
      }),
    [subject?.id, section, date, classPhoto]
  );

  const scopeKey = useMemo(
    () =>
      buildAttendanceAnalysisSessionKey({
        subjectId: subject?.id,
        section,
        date,
        classPhoto: null,
      }),
    [subject?.id, section, date]
  );

  const [readiness, setReadiness] = useState<AttendanceRosterReadinessResponseDTO | null>(
    initialSnapshot?.readiness ?? null
  );
  const [isLoadingReadiness, setIsLoadingReadiness] = useState<boolean>(
    initialSnapshot?.isLoadingReadiness ?? false
  );
  const [readinessError, setReadinessError] = useState<string | null>(null);

  const [analysis, setAnalysis] = useState<AttendancePhotoAnalyzeResponseDTO | null>(
    initialSnapshot?.analysis ?? null
  );
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(
    initialSnapshot?.isAnalyzing ?? false
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(
    initialSnapshot?.errorMessage ?? null
  );
  const [ambiguousResultsReviewed, setAmbiguousResultsReviewed] = useState<boolean>(
    initialSnapshot?.ambiguousResultsReviewed ?? false
  );
  const [suggestionsApplied, setSuggestionsApplied] = useState<boolean>(false);
  const [facultyAiApproved, setFacultyAiApproved] = useState<boolean>(false);

  const isMountedRef = useRef<boolean>(true);
  const sessionKeyRef = useRef<string>(sessionKey);
  const scopeKeyRef = useRef<string>(scopeKey);
  const activeAnalysisRef = useRef<ActiveRequestTracker | null>(null);
  const activeReadinessRef = useRef<ActiveRequestTracker | null>(null);
  const nextAnalysisIdRef = useRef<number>(0);
  const nextReadinessIdRef = useRef<number>(0);
  const prevScopeKeyRef = useRef<string>(scopeKey);
  const prevSessionKeyRef = useRef<string>(sessionKey);

  useEffect(() => {
    sessionKeyRef.current = sessionKey;
  }, [sessionKey]);

  useEffect(() => {
    scopeKeyRef.current = scopeKey;
  }, [scopeKey]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      invalidateActiveRequest(activeAnalysisRef);
      invalidateActiveRequest(activeReadinessRef);
    };
  }, []);

  // Recompute reconciliation whenever active analysis or roster changes (never mutates roster automatically)
  const reconciliation = useMemo<AttendanceReconciliationResult | null>(() => {
    if (!analysis) return null;
    return reconcileFaceAnalysisWithRoster({
      roster,
      analysis,
      applySafeSuggestions: false,
      manuallyReviewedStudentIds,
    });
  }, [analysis, roster, manuallyReviewedStudentIds]);

  // Notify parent AttendanceModule of current AI review state cleanly
  useEffect(() => {
    onAnalysisStateChange?.({
      reconciliation,
      ambiguousResultsReviewed,
      suggestionsApplied,
      facultyAiApproved,
    });
  }, [reconciliation, ambiguousResultsReviewed, suggestionsApplied, facultyAiApproved, onAnalysisStateChange]);

  // Invalidate stale AI analysis results & abort any in-flight analysis when subject, section, date, or photo changes
  useEffect(() => {
    if (prevSessionKeyRef.current === sessionKey) return;
    prevSessionKeyRef.current = sessionKey;
    invalidateActiveRequest(activeAnalysisRef);
    setIsAnalyzing(false);
    setAnalysis(null);
    setErrorMessage(null);
    setAmbiguousResultsReviewed(false);
    setSuggestionsApplied(false);
    setFacultyAiApproved(false);
  }, [sessionKey]);

  const fetchRosterReadiness = useCallback(async () => {
    if (!access.canReadRoster || !subject) {
      invalidateActiveRequest(activeReadinessRef);
      setIsLoadingReadiness(false);
      return;
    }
    const dept = (subject.departmentCode || subject.department || currentUser?.departmentCode || '').trim();
    if (!dept) {
      invalidateActiveRequest(activeReadinessRef);
      setIsLoadingReadiness(false);
      return;
    }

    const capturedScopeKey = scopeKeyRef.current;
    setReadinessError(null);
    const outcome = await runGuardedRosterReadiness({
      client,
      departmentId: dept,
      sectionId: section,
      subjectId: subject.id,
      semester: subject.semester || undefined,
      expectedScopeKey: capturedScopeKey,
      getCurrentScopeKey: () => scopeKeyRef.current,
      isMounted: () => isMountedRef.current,
      requestTrackerRef: activeReadinessRef,
      nextRequestIdRef: nextReadinessIdRef,
      onLoadingChange: setIsLoadingReadiness,
    });

    if (outcome.status === 'COMPLETED') {
      setReadiness(outcome.readiness);
    } else if (outcome.status === 'ERROR') {
      setReadiness(null);
      setReadinessError(outcome.errorMessage);
    }
  }, [access.canReadRoster, subject, currentUser?.departmentCode, client, section]);

  // Clear stale readiness when subject/section/date or authorization changes and refresh cleanly when authorized
  useEffect(() => {
    if (prevScopeKeyRef.current !== scopeKey) {
      prevScopeKeyRef.current = scopeKey;
      invalidateActiveRequest(activeReadinessRef);
      setIsLoadingReadiness(false);
      setReadiness(null);
      setReadinessError(null);
    }
    if (!access.canReadRoster) {
      invalidateActiveRequest(activeReadinessRef);
      setIsLoadingReadiness(false);
      return;
    }
    if (!initialSnapshot?.readiness) {
      void fetchRosterReadiness();
    }
  }, [scopeKey, access.canReadRoster, fetchRosterReadiness, initialSnapshot?.readiness]);

  const handleAnalyzePhoto = async () => {
    if (!access.canAnalyzePhoto || !subject || !classPhoto) return;

    const dept = (subject.departmentCode || subject.department || currentUser?.departmentCode || '').trim();
    if (!dept) {
      setErrorMessage('Subject department code is missing. Use manual attendance.');
      return;
    }

    const expectedKey = sessionKeyRef.current;
    setErrorMessage(null);
    setAmbiguousResultsReviewed(false);
    setSuggestionsApplied(false);
    setFacultyAiApproved(false);

    const outcome = await runGuardedPhotoAnalysis({
      client,
      roster,
      photoDataUrl: classPhoto,
      departmentId: dept,
      sectionId: section,
      subjectId: subject.id,
      semester: subject.semester || undefined,
      expectedSessionKey: expectedKey,
      getCurrentSessionKey: () => sessionKeyRef.current,
      isMounted: () => isMountedRef.current,
      requestTrackerRef: activeAnalysisRef,
      nextRequestIdRef: nextAnalysisIdRef,
      onLoadingChange: setIsAnalyzing,
    });

    if (outcome.status === 'COMPLETED') {
      setAnalysis(outcome.analysis);
      // Immediately populate the UI draft (>=70% Present, <70% or unmatched Absent) without submitting.
      // Faculty consent checkbox remains unchecked so commit stays strictly blocked until approved.
      if (roster.length > 0) {
        const draft = reconcileFaceAnalysisWithRoster({
          roster,
          analysis: outcome.analysis,
          applySafeSuggestions: true,
          markUnmatchedAbsent: true,
          manuallyReviewedStudentIds,
        });
        setSuggestionsApplied(true);
        setFacultyAiApproved(false);
        onApplyAiRosterUpdate(draft.updatedRoster, draft);
      }
    } else if (outcome.status === 'ERROR') {
      setErrorMessage(outcome.errorMessage);
    }
  };

  const handleApplySafeSuggestions = () => {
    if (!analysis || !reconciliation || roster.length === 0) return;
    const applied = reconcileFaceAnalysisWithRoster({
      roster,
      analysis,
      applySafeSuggestions: true,
      markUnmatchedAbsent: true,
      manuallyReviewedStudentIds,
    });
    setSuggestionsApplied(true);
    setFacultyAiApproved(false);
    onApplyAiRosterUpdate(applied.updatedRoster, applied);
  };

  if (!access.canSeePanel) {
    return null;
  }

  const readinessSummary = analysis?.roster_summary ?? readiness?.roster_summary ?? null;
  const noEligibleStudents =
    readinessSummary !== null &&
    (readinessSummary.total_students === 0 || readinessSummary.enrolled_consented_count === 0);

  return (
    <div
      data-testid="faculty-attendance-assist-panel"
      className="rounded-lg border border-indigo-200 bg-white overflow-hidden shadow-2xs space-y-0"
    >
      {/* 1. Face Recognition Status Header */}
      <div className="p-3.5 bg-indigo-50/50 border-b border-indigo-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-xs font-bold text-[#0F172A] uppercase tracking-wider flex items-center gap-1.5">
              <ScanFace className="w-4 h-4 text-[#4F46E5]" />
              <span>Face Recognition Attendance Assist</span>
            </h3>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                client.isConfigured()
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-slate-100 text-slate-600 border-slate-200'
              }`}
            >
              {client.isConfigured() ? 'Face Engine Connected' : 'Engine Not Configured'}
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                access.reasonCode === 'OK' || access.reasonCode === 'MISSING_PHOTO'
                  ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {access.reasonCode === 'SIMULATION_BLOCKED' ? (
                <>
                  <Lock className="w-3 h-3" />
                  <span>Simulation Disabled</span>
                </>
              ) : access.canReadRoster ? (
                <>
                  <ShieldCheck className="w-3 h-3" />
                  <span>Authorized Scope</span>
                </>
              ) : (
                <>
                  <ShieldAlert className="w-3 h-3" />
                  <span>Assist Inactive</span>
                </>
              )}
            </span>
          </div>

          <p className="text-[11px] text-slate-600">
            Context:{' '}
            {subject ? (
              <strong>
                {subject.code} — {subject.name} • {section}
                {subject.semester ? ` • Sem ${subject.semester}` : ''}
              </strong>
            ) : (
              <span className="text-amber-700 font-medium">No subject selected</span>
            )}
          </p>
        </div>

        {/* 2. Analyze Class Photo Action (reuses captured/uploaded classPhoto) */}
        <div className="flex items-center gap-2 shrink-0">
          {access.canReadRoster && (
            <button
              type="button"
              onClick={() => void fetchRosterReadiness()}
              disabled={isLoadingReadiness || isAnalyzing}
              className="px-2.5 py-1.5 rounded-md bg-white hover:bg-slate-50 border border-[#E2E8F0] text-slate-700 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              title="Refresh non-biometric biometric consent readiness"
            >
              <RefreshCw className={`w-3 h-3 ${isLoadingReadiness ? 'animate-spin' : ''}`} />
              <span>Readiness</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleAnalyzePhoto()}
            disabled={!access.canAnalyzePhoto || isAnalyzing || roster.length === 0}
            className="px-3.5 py-1.5 rounded-md bg-[#4F46E5] hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isAnalyzing ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Analyzing Class Photo...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                <span>Analyze Class Photo</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Status / Readiness / Error / No Eligible Students Notices */}
      <div className="p-3.5 space-y-3 text-xs">
        {!access.canAnalyzePhoto && (
          <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200 text-slate-700 flex items-start gap-2 text-[11px]">
            <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
            <span>{access.message}</span>
          </div>
        )}

        {readinessSummary && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] bg-slate-50 border border-slate-200 rounded-md p-2.5">
            <span className="font-bold text-slate-800 flex items-center gap-1 mr-1">
              <Users className="w-3.5 h-3.5 text-indigo-600" />
              Roster Consent Readiness:
            </span>
            <span className="px-2 py-0.5 rounded bg-white border border-slate-200 font-semibold text-slate-700">
              Total: {readinessSummary.total_students}
            </span>
            <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 font-semibold text-emerald-700">
              Consented & Enrolled: {readinessSummary.enrolled_consented_count}
            </span>
            <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 font-medium text-slate-600">
              Not Enrolled: {readinessSummary.not_enrolled_count}
            </span>
            <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 font-medium text-amber-800">
              Withdrawn: {readinessSummary.withdrawn_count}
            </span>
          </div>
        )}

        {noEligibleStudents && (
          <div className="p-2.5 rounded-md bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2 text-[11px]">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              No eligible consented students are currently enrolled for this section. You may continue marking all students manually below.
            </span>
          </div>
        )}

        {readinessError && (
          <div className="p-2.5 rounded-md bg-amber-50 border border-amber-200 text-amber-900 text-[11px]">
            Biometric readiness notice: {readinessError}
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="p-2.5 rounded-md bg-red-50 border border-red-200 text-red-800 flex items-start gap-2 text-[11px]"
          >
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* 3. Recognition Results Breakdown */}
        {analysis && reconciliation && (
          <div className="space-y-3 pt-1">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px]">
              <div className="p-2 rounded border border-emerald-200 bg-emerald-50/70">
                <span className="block text-[10px] text-emerald-700 font-medium">Matched Students</span>
                <strong className="text-sm text-emerald-900">{reconciliation.matchedStudentIds.length}</strong>
              </div>
              <div className="p-2 rounded border border-amber-200 bg-amber-50/70">
                <span className="block text-[10px] text-amber-700 font-medium">Uncertain</span>
                <strong className="text-sm text-amber-900">{reconciliation.uncertainFaces.length}</strong>
              </div>
              <div className="p-2 rounded border border-slate-200 bg-slate-50">
                <span className="block text-[10px] text-slate-600 font-medium">Unknown</span>
                <strong className="text-sm text-slate-800">{reconciliation.unknownFaces.length}</strong>
              </div>
              <div className="p-2 rounded border border-orange-200 bg-orange-50/70">
                <span className="block text-[10px] text-orange-700 font-medium">Low-Quality</span>
                <strong className="text-sm text-orange-900">{reconciliation.lowQualityBlockedFaces.length}</strong>
              </div>
              <div className="p-2 rounded border border-rose-200 bg-rose-50/70">
                <span className="block text-[10px] text-rose-700 font-medium">Duplicate Conflicts</span>
                <strong className="text-sm text-rose-900">
                  {reconciliation.duplicateFaceConflictCount + reconciliation.duplicateRosterIds.length}
                </strong>
              </div>
              <div className="p-2 rounded border border-purple-200 bg-purple-50/70">
                <span className="block text-[10px] text-purple-700 font-medium">Ineligible / Unconsented</span>
                <strong className="text-sm text-purple-900">{reconciliation.ineligibleBlockedStudentIds.length}</strong>
              </div>
            </div>

            {reconciliation.rejectedOutOfRosterIds.length > 0 && (
              <div className="p-2 rounded bg-amber-50 border border-amber-200 text-amber-900 text-[11px]">
                Rejected {reconciliation.rejectedOutOfRosterIds.length} backend match(es) not belonging to the current section roster.
              </div>
            )}

            {/* 4. Faculty Review Table */}
            <div className="border border-[#E2E8F0] rounded-md overflow-hidden">
              <div className="p-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-[#0F172A] flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Faculty AI Review & Manual Adjustment ({roster.length} Students)</span>
                </span>
                <div className="flex items-center gap-2">
                  {suggestionsApplied && (
                    <span className="text-[10px] font-semibold text-emerald-700 inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" />
                      Safe matches applied
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleApplySafeSuggestions}
                    disabled={roster.length === 0}
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Apply Safe Match Suggestions ({reconciliation.matchedStudentIds.length}) — ≥70% Present, Rest Absent
                  </button>
                </div>
              </div>

              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 bg-white">
                {roster.map((student) => {
                  const matchInfo = reconciliation.matchesByStudentId[student.studentId];
                  const isManualOverride = manuallyReviewedStudentIds.has(student.studentId);
                  const isSafeMatch = matchInfo?.decision === 'MATCHED_SAFE';
                  const isBlocked = matchInfo !== undefined && matchInfo.decision !== 'MATCHED_SAFE' && matchInfo.decision !== 'NONE';

                  return (
                    <div
                      key={student.studentId}
                      className="p-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 font-bold">
                          {student.usn}
                        </span>
                        <span className="font-semibold text-slate-900 truncate">{student.studentName}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                            student.status === 'present'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-red-100 text-red-800'
                          }`}
                        >
                          Status: {student.status}
                        </span>
                        {isSafeMatch && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                            AI Suggestion: Present
                            {matchInfo.similarityScore !== null
                              ? ` (${Math.round(matchInfo.similarityScore * 100)}%)`
                              : ''}
                          </span>
                        )}
                        {isBlocked && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200">
                            {matchInfo.decision === 'BLOCKED_LOW_CONFIDENCE'
                              ? `Below 70% (${matchInfo.similarityScore !== null ? Math.round(matchInfo.similarityScore * 100) : 0}%) — Absent`
                              : `Blocked: ${matchInfo.decision.replace('BLOCKED_', '').replace(/_/g, ' ')}`}
                          </span>
                        )}
                        <span className="text-[10px] text-slate-500">
                          {isManualOverride
                            ? 'Manual Override'
                            : isSafeMatch
                            ? 'Safe Match — Review'
                            : 'Manual Review'}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onToggleStudentStatus(student.studentId, 'present')}
                          className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                            student.status === 'present'
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          Present
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleStudentStatus(student.studentId, 'absent')}
                          className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                            student.status === 'absent'
                              ? 'bg-red-600 text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          Absent
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {suggestionsApplied && (
              <label className="flex items-start gap-2 p-2.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-950 text-[11px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={facultyAiApproved}
                  onChange={(e) => setFacultyAiApproved(e.target.checked)}
                  className="mt-0.5 rounded border-emerald-400 text-emerald-600"
                />
                <span>
                  <strong>Faculty Permission Required:</strong> I have reviewed the AI attendance draft (≥70% Present, rest Absent) and approve committing this attendance to student records.
                </span>
              </label>
            )}

            {reconciliation.unresolvedAmbiguousCount > 0 && (
              <label className="flex items-start gap-2 p-2.5 rounded-md bg-amber-50 border border-amber-200 text-amber-900 text-[11px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={ambiguousResultsReviewed}
                  onChange={(e) => setAmbiguousResultsReviewed(e.target.checked)}
                  className="mt-0.5 rounded border-amber-400 text-indigo-600"
                />
                <span>
                  I have manually reviewed all {reconciliation.unresolvedAmbiguousCount} uncertain, low-quality, or blocked face detection(s) and verified the attendance roster above.
                </span>
              </label>
            )}
          </div>
        )}

        {/* 5. Mandatory Disclaimer */}
        <div className="p-2 rounded bg-slate-50 border border-slate-200 text-[11px] text-slate-600 flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span>{FACULTY_AI_DISCLAIMER}</span>
        </div>
      </div>
    </div>
  );
};
