import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { matchesSearchTokens, SearchSeedProps } from '../../lib/globalSearch';
import { ModuleSearchInput } from '../common/ModuleSearchInput';
import { SearchEmptyState } from '../common/SearchEmptyState';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCheck2,
  FileText,
  Phone,
  Plus,
  Send,
  ShieldAlert,
  Stethoscope,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { useAcademicData } from '../../context/AcademicDataContext';
import { useAuth } from '../../context/AuthContext';
import {
  MAX_LEAVE_DOCUMENT_BYTES,
  summarizeApprovedLeaveCredits,
  validateLeaveApplicationInput,
} from '../../lib/leaveValidation';
import { handlePhoneKeyDown, normalizePrefillPhone, sanitizePhoneInput } from '../../lib/phoneValidation';
import { openStoredDocumentUrl } from '../../lib/imageCompression';
import { ACADEMIC_SECTIONS, normalizeValidAcademicSection } from '../../lib/academicConstants';
import {
  calculateInclusiveLeaveDays,
  createStudentLeaveRequest,
  subscribeStudentLeaveRequests,
} from '../../services/firestore/leaves';
import { uploadLeaveDocument } from '../../services/storage';
import { UploadProgressBar } from '../common/UploadProgressBar';
import {
  LeaveCategory,
  LeaveRequestStatus,
  StudentLeaveRequest,
} from '../../types';

const CATEGORY_OPTIONS: { value: LeaveCategory; label: string }[] = [
  { value: 'medical', label: 'Medical Leave' },
  { value: 'on_duty_hackathon', label: 'On-Duty: Hackathon' },
  { value: 'on_duty_sports', label: 'On-Duty: Sports' },
  { value: 'on_duty_conference', label: 'On-Duty: Conference / Seminar' },
  { value: 'on_duty_nss_ncc', label: 'On-Duty: NSS / NCC' },
  { value: 'other_official', label: 'Other Official OD' },
];

const STATUS_META: Record<LeaveRequestStatus, { label: string; cls: string }> = {
  submitted: { label: 'Submitted', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  faculty_recommended: {
    label: 'Faculty Recommended',
    cls: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  approved: { label: 'Approved', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  rejected: { label: 'Rejected', cls: 'bg-red-50 text-red-700 border-red-200' },
};

type LeaveFilterTab = 'all' | LeaveRequestStatus;

function formatCategoryLabel(cat: LeaveCategory): string {
  return CATEGORY_OPTIONS.find((c) => c.value === cat)?.label || 'Official Leave';
}

function formatReadableDate(raw?: string): string {
  if (!raw) return '—';
  const d = new Date(raw.includes('T') ? raw : `${raw}T00:00:00`);
  if (isNaN(d.getTime())) return raw;
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function ApprovalStepProgress({ status }: { status: LeaveRequestStatus }) {
  const step1Done = true;
  const step2Done = status === 'faculty_recommended' || status === 'approved';
  const step3Done = status === 'approved';
  const isRejected = status === 'rejected';

  return (
    <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2.5 text-[11px]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-emerald-700">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>Submitted</span>
        </div>
        <div
          className={`flex-1 h-0.5 rounded ${
            step2Done || isRejected ? 'bg-emerald-400' : 'bg-slate-200'
          }`}
        />
        <div
          className={`flex items-center gap-1.5 font-semibold ${
            step2Done
              ? 'text-indigo-700'
              : isRejected
              ? 'text-red-600'
              : 'text-slate-400'
          }`}
        >
          {isRejected ? (
            <XCircle className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <Clock className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>Faculty Rec.</span>
        </div>
        <div className={`flex-1 h-0.5 rounded ${step3Done ? 'bg-emerald-500' : 'bg-slate-200'}`} />
        <div
          className={`flex items-center gap-1.5 font-semibold ${
            step3Done ? 'text-emerald-700' : isRejected ? 'text-red-600' : 'text-slate-400'
          }`}
        >
          {step3Done ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          ) : isRejected ? (
            <XCircle className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <Clock className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{isRejected ? 'Rejected' : 'Approved'}</span>
        </div>
      </div>
      {step1Done && !step2Done && !isRejected && (
        <p className="text-[10px] text-slate-500 mt-1">
          Awaiting Faculty verification before final HOD / Admin approval.
        </p>
      )}
    </div>
  );
}

export const LeaveModule: React.FC<SearchSeedProps> = ({
  initialSearchQuery,
  searchSeedKey,
}) => {
  const { currentUser, firebaseUser, actualRole, isSimulatingRole } = useAuth();
  const { subjects } = useAcademicData();

  const studentUid = firebaseUser?.uid || '';
  const isRealStudentSession = actualRole === 'student' && !isSimulatingRole && Boolean(studentUid);

  // Form State
  const [category, setCategory] = useState<LeaveCategory>('medical');
  const [title, setTitle] = useState<string>('');
  const [issuerOrOrganizer, setIssuerOrOrganizer] = useState<string>('');
  const [reason, setReason] = useState<string>('');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [affectedCourseCodes, setAffectedCourseCodes] = useState<string[]>([]);
  const [courseCodeInput, setCourseCodeInput] = useState<string>('');
  const [studentPhone, setStudentPhone] = useState<string>(() =>
    normalizePrefillPhone(currentUser?.phone)
  );
  const [documentFile, setDocumentFile] = useState<File | null>(null);
  const [documentPreviewUrl, setDocumentPreviewUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [successLeaveCode, setSuccessLeaveCode] = useState<string | null>(null);

  // Tracker State
  const [leaves, setLeaves] = useState<StudentLeaveRequest[]>([]);
  const [loadingLeaves, setLoadingLeaves] = useState<boolean>(false);
  const [leavesError, setLeavesError] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<LeaveFilterTab>('all');
  const [trackerSearch, setTrackerSearch] = useState<string>(initialSearchQuery || '');
  const deferredTrackerSearch = useDeferredValue(trackerSearch);

  useEffect(() => {
    if (initialSearchQuery && searchSeedKey) {
      setTrackerSearch(initialSearchQuery);
      setFilterTab('all');
    }
  }, [initialSearchQuery, searchSeedKey]);

  useEffect(() => {
    if (!studentPhone && currentUser?.phone) {
      setStudentPhone(normalizePrefillPhone(currentUser.phone));
    }
  }, [currentUser]);

  useEffect(() => {
    return () => {
      if (documentPreviewUrl) {
        URL.revokeObjectURL(documentPreviewUrl);
      }
    };
  }, [documentPreviewUrl]);

  // Real-time subscription to student's leaves
  useEffect(() => {
    if (!isRealStudentSession) {
      setLeaves([]);
      setLoadingLeaves(false);
      return;
    }

    setLoadingLeaves(true);
    setLeavesError(null);
    const unsub = subscribeStudentLeaveRequests(
      studentUid,
      (list) => {
        setLeaves(list);
        setLoadingLeaves(false);
      },
      (err) => {
        setLeavesError(err.message || 'Unable to load your leave applications right now.');
        setLoadingLeaves(false);
      }
    );

    return () => unsub();
  }, [isRealStudentSession, studentUid]);

  // Enrolled / departmental subject suggestions
  const suggestedSubjects = useMemo(() => {
    const deptCode = (currentUser?.departmentCode || '').trim().toUpperCase();
    const sem = Number(currentUser?.semester) || 0;

    const deptMatches = (subjects || []).filter((s) => {
      const sDept = (s.departmentCode || s.department || '').trim().toUpperCase();
      return !deptCode || deptCode === 'UNASSIGNED' || sDept === deptCode;
    });

    const semMatches = sem > 0 ? deptMatches.filter((s) => Number(s.semester) === sem) : deptMatches;
    return (semMatches.length > 0 ? semMatches : deptMatches).slice(0, 12);
  }, [subjects, currentUser]);

  const liveTotalDays = useMemo(
    () => calculateInclusiveLeaveDays(fromDate, toDate),
    [fromDate, toDate]
  );

  const statusCounts = useMemo(() => {
    const counts: Record<LeaveFilterTab, number> = {
      all: leaves.length,
      submitted: 0,
      faculty_recommended: 0,
      approved: 0,
      rejected: 0,
    };
    for (const l of leaves) {
      counts[l.status] = (counts[l.status] || 0) + 1;
    }
    return counts;
  }, [leaves]);

  const filteredLeaves = useMemo(() => {
    return leaves.filter((l) => {
      if (filterTab !== 'all' && l.status !== filterTab) return false;
      return matchesSearchTokens(deferredTrackerSearch, [
        l.leaveCode,
        l.title,
        l.issuerOrOrganizer,
        l.category,
        l.status,
        ...(l.affectedCourseCodes || []),
      ]);
    });
  }, [leaves, filterTab, deferredTrackerSearch]);

  const approvedSummary = useMemo(() => summarizeApprovedLeaveCredits(leaves), [leaves]);

  const toggleCourseCode = (rawCode: string) => {
    const code = rawCode.trim().toUpperCase();
    if (!code) return;
    setAffectedCourseCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const addCustomCourseCodes = () => {
    const tokens = courseCodeInput
      .split(/[\s,]+/)
      .map((t) => t.trim().toUpperCase())
      .filter(Boolean);
    if (tokens.length === 0) return;

    setAffectedCourseCodes((prev) => {
      const next = [...prev];
      for (const token of tokens) {
        if (!next.includes(token)) next.push(token);
      }
      return next;
    });
    setCourseCodeInput('');
  };

  const handleDocumentChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormError(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const mime = (file.type || '').toLowerCase();
    if (!mime.startsWith('image/') && mime !== 'application/pdf') {
      setFormError('Supporting proof must be a PDF or image file (JPG, PNG, etc.).');
      return;
    }
    if (file.size >= MAX_LEAVE_DOCUMENT_BYTES) {
      setFormError('Supporting proof file must be smaller than 5 MB.');
      return;
    }

    if (documentPreviewUrl) {
      URL.revokeObjectURL(documentPreviewUrl);
    }
    setDocumentFile(file);
    setDocumentPreviewUrl(mime.startsWith('image/') ? URL.createObjectURL(file) : null);
  };

  const clearDocument = () => {
    if (documentPreviewUrl) {
      URL.revokeObjectURL(documentPreviewUrl);
    }
    setDocumentFile(null);
    setDocumentPreviewUrl(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessLeaveCode(null);

    // Include any pending typed course codes automatically on submit
    const pendingTokens = courseCodeInput
      .split(/[\s,]+/)
      .map((t) => t.trim().toUpperCase())
      .filter(Boolean);
    const mergedCodes = Array.from(new Set([...affectedCourseCodes, ...pendingTokens]));

    const validationError = validateLeaveApplicationInput({
      isRealStudentSession,
      title,
      reason,
      issuerOrOrganizer,
      fromDate,
      toDate,
      affectedCourseCodes: mergedCodes,
      studentPhone,
      documentFile,
    });

    if (validationError) {
      setFormError(validationError);
      return;
    }

    setIsSubmitting(true);
    setUploadProgress(0);
    try {
      const documentUrl = await uploadLeaveDocument(studentUid, documentFile!, setUploadProgress);

      const created = await createStudentLeaveRequest({
        studentUid,
        studentName: currentUser.name,
        usn: currentUser.regId || 'UNASSIGNED',
        departmentCode: (currentUser.departmentCode || currentUser.department || 'GEN')
          .trim()
          .toUpperCase(),
        semester: Number(currentUser.semester) || 1,
        section: normalizeValidAcademicSection(currentUser.section) || ACADEMIC_SECTIONS[0],
        studentPhone: sanitizePhoneInput(studentPhone),
        category,
        title: title.trim(),
        reason: reason.trim(),
        issuerOrOrganizer: issuerOrOrganizer.trim(),
        fromDate,
        toDate,
        affectedCourseCodes: mergedCodes,
        documentUrl,
      });

      setSuccessLeaveCode(created.leaveCode);
      setTitle('');
      setIssuerOrOrganizer('');
      setReason('');
      setFromDate('');
      setToDate('');
      setAffectedCourseCodes([]);
      setCourseCodeInput('');
      setCategory('medical');
      clearDocument();
    } catch (err: any) {
      setFormError(
        err?.message || 'Unable to submit your Medical / OD leave request right now. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
      setUploadProgress(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Module Header */}
      <div className="bg-white rounded-2xl border border-[#DCE8E0] p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
            <Stethoscope className="w-3.5 h-3.5" />
            Academic Leave &amp; Attendance Exemption
          </div>
          <h1 className="text-xl font-bold text-[#14382C] tracking-tight">
            Medical &amp; On-Duty (OD) Leave Management
          </h1>
          <p className="text-xs text-slate-500 max-w-2xl">
            Submit medical certificates or official On-Duty authorization letters for Faculty recommendation and HOD/Admin attendance condonation approval.
          </p>
        </div>

        <div className="text-xs bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl px-4 py-2.5 text-slate-600 self-start md:self-auto">
          Approved Leaves: <strong className="text-[#14382C]">{statusCounts.approved}</strong>
        </div>
      </div>

      {/* Role-Simulation Safety Banner */}
      {!isRealStudentSession && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 text-xs text-amber-900 shadow-xs">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">
              {isSimulatingRole
                ? 'Admin Role-Simulation Mode Active — Submission Disabled'
                : 'Verified Student Session Required'}
            </p>
            <p className="text-amber-800 leading-relaxed">
              Submitting Medical / On-Duty leave documents and tracking personal leave approvals requires signing in directly with an institutional student account.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Application Form */}
        <form
          onSubmit={handleSubmit}
          noValidate
          className="xl:col-span-6 bg-white rounded-2xl border border-[#DCE8E0] p-6 shadow-xs space-y-5"
        >
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-bold text-[#14382C]">Apply for Medical / OD Leave</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Attach valid supporting proof (&lt; 5 MB PDF or image) and select affected course codes.
            </p>
          </div>

          {formError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          {successLeaveCode && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-start gap-3 text-xs text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold">Leave Application Submitted Successfully</p>
                <p>
                  Tracking code:{' '}
                  <span className="font-mono font-bold px-2 py-0.5 rounded bg-white border border-emerald-300 text-emerald-800">
                    {successLeaveCode}
                  </span>
                  . Your application is queued for Faculty review.
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Leave Category <span className="text-red-500">*</span>
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as LeaveCategory)}
                disabled={!isRealStudentSession || isSubmitting}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Contact Phone (10 digits) <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={studentPhone}
                  onKeyDown={handlePhoneKeyDown}
                  onChange={(e) => setStudentPhone(sanitizePhoneInput(e.target.value))}
                  disabled={!isRealStudentSession || isSubmitting}
                  placeholder="10-digit mobile"
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Leave Title <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={!isRealStudentSession || isSubmitting}
              maxLength={120}
              placeholder={
                category === 'medical'
                  ? 'e.g., Acute Viral Fever Recovery Leave'
                  : 'e.g., Smart India Hackathon National Finals OD'
              }
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {category === 'medical'
                ? 'Hospital / Clinic & Doctor Name'
                : 'Event / Organizing Institution'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <Building2 className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={issuerOrOrganizer}
                onChange={(e) => setIssuerOrOrganizer(e.target.value)}
                disabled={!isRealStudentSession || isSubmitting}
                maxLength={140}
                placeholder={
                  category === 'medical'
                    ? 'NITAP Health Centre / Hospital & Doctor Name'
                    : 'Event / Organizing Institution'
                }
                className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
              />
            </div>
          </div>

          {/* Dates & Live Total Days */}
          <div className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  From Date <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="date"
                    value={fromDate}
                    onChange={(e) => setFromDate(e.target.value)}
                    disabled={!isRealStudentSession || isSubmitting}
                    className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  To Date <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="date"
                    value={toDate}
                    onChange={(e) => setToDate(e.target.value)}
                    disabled={!isRealStudentSession || isSubmitting}
                    className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                  />
                </div>
              </div>
            </div>

            {fromDate && toDate && (
              <div className="flex items-center justify-end">
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${
                    liveTotalDays >= 1
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-red-50 text-red-700 border-red-200'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  {liveTotalDays >= 1
                    ? `Total Days: ${liveTotalDays}`
                    : 'Invalid date range (To Date must be on/after From Date)'}
                </span>
              </div>
            )}
          </div>

          {/* Affected Course Codes */}
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold text-slate-700">
              Affected Course Codes <span className="text-red-500">*</span>
            </label>

            {suggestedSubjects.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {suggestedSubjects.map((sub) => {
                  const code = sub.code.trim().toUpperCase();
                  const active = affectedCourseCodes.includes(code);
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      disabled={!isRealStudentSession || isSubmitting}
                      onClick={() => toggleCourseCode(code)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                        active
                          ? 'bg-[#14382C] text-white border-[#14382C]'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-emerald-400'
                      }`}
                    >
                      {code} • {sub.name}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex gap-2">
              <div className="relative flex-1">
                <BookOpen className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={courseCodeInput}
                  onChange={(e) => setCourseCodeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addCustomCourseCodes();
                    }
                  }}
                  disabled={!isRealStudentSession || isSubmitting}
                  placeholder="Add course codes separated by comma (e.g., CS301, CS304)"
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                />
              </div>
              <button
                type="button"
                disabled={!isRealStudentSession || isSubmitting || !courseCodeInput.trim()}
                onClick={addCustomCourseCodes}
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#E8F5EE] text-[#14382C] border border-[#CEE7D8] hover:bg-[#D5ECDF] disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>

            {affectedCourseCodes.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {affectedCourseCodes.map((code) => (
                  <span
                    key={code}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-mono font-bold bg-emerald-50 text-emerald-800 border border-emerald-200"
                  >
                    {code}
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => toggleCourseCode(code)}
                      aria-label={`Remove course ${code}`}
                      className="text-emerald-700 hover:text-red-600"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Detailed Reason <span className="text-red-500">*</span>
            </label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={!isRealStudentSession || isSubmitting}
              maxLength={800}
              placeholder="State symptoms/medical advice or official event participation details..."
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 resize-y"
            />
          </div>

          {/* Mandatory Supporting Proof Upload */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              Supporting Proof Document <span className="text-red-500">*</span>{' '}
              <span className="text-slate-400 font-normal">(PDF, JPG, PNG • &lt; 5 MB)</span>
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,application/pdf"
              onChange={handleDocumentChange}
              className="hidden"
            />

            {documentFile ? (
              <div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50">
                <div className="flex items-center gap-3 min-w-0">
                  {documentPreviewUrl ? (
                    <img
                      src={documentPreviewUrl}
                      alt="Leave proof preview"
                      loading="lazy"
                      decoding="async"
                      className="w-14 h-14 rounded-lg object-cover border border-slate-200 shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-lg bg-red-50 border border-red-200 flex items-center justify-center text-red-700 shrink-0">
                      <FileText className="w-6 h-6" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 truncate">{documentFile.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {(documentFile.size / 1024).toFixed(0)} KB • Ready to upload
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={clearDocument}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white border border-slate-200 text-red-600 hover:bg-red-50 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={!isRealStudentSession || isSubmitting}
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-4 px-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/50 hover:border-emerald-500 hover:bg-emerald-50/20 transition-colors flex items-center justify-center gap-2 text-xs font-semibold text-slate-600 disabled:opacity-50"
              >
                <Upload className="w-4 h-4 text-emerald-700" />
                Upload Medical Certificate / OD Authorization Letter (PDF or Image)
              </button>
            )}
          </div>

          {isSubmitting && uploadProgress !== null && (
            <UploadProgressBar progress={uploadProgress} label="Optimizing & uploading supporting proof..." />
          )}

          <div className="pt-2 border-t border-slate-100 flex justify-end">
            <button
              type="submit"
              disabled={!isRealStudentSession || isSubmitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold bg-[#14382C] text-white hover:bg-[#1B4D3D] disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-xs"
            >
              <Send className="w-3.5 h-3.5" />
              {isSubmitting ? 'Uploading Proof & Submitting...' : 'Submit Leave Application'}
            </button>
          </div>
        </form>

        {/* Right: My Leave & OD Applications Tracker */}
        <div className="xl:col-span-6 bg-white rounded-2xl border border-[#DCE8E0] p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-bold text-[#14382C]">My Leave &amp; OD Applications</h2>
              <p className="text-[11px] text-slate-500">Live multi-stage verification &amp; attendance sync status</p>
            </div>
            <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#E8F5EE] text-[#14382C] self-start sm:self-auto">
              {leaves.length} Total
            </span>
          </div>

          {approvedSummary.totalApprovedRequests > 0 && (
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl px-3.5 py-2.5 text-[11px] text-emerald-950 flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold">
                Approved Attendance Condonation: {approvedSummary.totalApprovedDays}{' '}
                {approvedSummary.totalApprovedDays === 1 ? 'Day' : 'Days'} (
                {approvedSummary.medicalDays} Medical • {approvedSummary.onDutyDays} OD)
              </span>
              <div className="flex flex-wrap gap-1">
                {Object.entries(approvedSummary.creditedDaysByCourse).map(([code, days]) => (
                  <span
                    key={code}
                    className="font-mono font-bold px-2 py-0.5 rounded bg-white border border-emerald-300 text-emerald-800"
                  >
                    {code}: +{days}d
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Filter Tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All (${statusCounts.all})` },
                { id: 'submitted', label: `Submitted (${statusCounts.submitted})` },
                { id: 'faculty_recommended', label: `Faculty Rec. (${statusCounts.faculty_recommended})` },
                { id: 'approved', label: `Approved (${statusCounts.approved})` },
                { id: 'rejected', label: `Rejected (${statusCounts.rejected})` },
              ] as { id: LeaveFilterTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition-colors ${
                  filterTab === tab.id
                    ? 'bg-[#14382C] text-white'
                    : 'bg-[#F4F8F5] text-[#3D6052] hover:bg-[#E4EFE8]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <ModuleSearchInput
            value={trackerSearch}
            onChange={setTrackerSearch}
            placeholder="Search leave code (LVE-...), title, hospital/event, or course code..."
          />

          {leavesError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3 flex items-start gap-2 text-xs text-red-700">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{leavesError}</span>
            </div>
          )}

          {loadingLeaves ? (
            <div className="py-10 text-center text-xs text-slate-400">Loading your leave applications...</div>
          ) : filteredLeaves.length === 0 ? (
            trackerSearch.trim() ? (
              <SearchEmptyState
                query={trackerSearch}
                onClear={() => {
                  setTrackerSearch('');
                  setFilterTab('all');
                }}
                contextLabel="leave applications"
              />
            ) : (
            <div className="py-10 text-center space-y-2 border border-dashed border-slate-200 rounded-xl bg-slate-50/50 px-4">
              <FileCheck2 className="w-7 h-7 text-slate-300 mx-auto" />
              <p className="text-xs font-semibold text-slate-600">
                {leaves.length === 0
                  ? 'No Medical or OD leave applications submitted yet'
                  : 'No leave applications match this filter'}
              </p>
              <p className="text-[11px] text-slate-400">
                Submitted applications track Faculty recommendation and final HOD/Admin approval here.
              </p>
            </div>
            )
          ) : (
            <div className="space-y-3 max-h-[760px] overflow-y-auto pr-1">
              {filteredLeaves.map((item) => {
                const statusInfo = STATUS_META[item.status] || STATUS_META.submitted;
                return (
                  <div
                    key={item.id}
                    className="rounded-xl border border-slate-200 p-4 space-y-3 bg-white hover:border-emerald-300 transition-colors"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-slate-900 text-white">
                          {item.leaveCode || item.id}
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                          {formatCategoryLabel(item.category)}
                        </span>
                        {item.attendanceSynced && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                            <CheckCircle2 className="w-3 h-3" />
                            Attendance Synced
                          </span>
                        )}
                      </div>

                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${statusInfo.cls}`}
                      >
                        {statusInfo.label}
                      </span>
                    </div>

                    <div>
                      <h3 className="text-sm font-bold text-slate-900">{item.title}</h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        <strong className="text-slate-700">{item.issuerOrOrganizer}</strong> •{' '}
                        {formatReadableDate(item.fromDate)} → {formatReadableDate(item.toDate)} (
                        <strong className="text-emerald-800">
                          {item.totalDays} {item.totalDays === 1 ? 'Day' : 'Days'}
                        </strong>
                        )
                      </p>
                      <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{item.reason}</p>
                    </div>

                    {item.affectedCourseCodes.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-slate-400 font-medium">Courses:</span>
                        {item.affectedCourseCodes.map((code) => (
                          <span
                            key={code}
                            className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-[#E8F5EE] text-[#14382C] border border-[#CEE7D8]"
                          >
                            {code}
                          </span>
                        ))}
                      </div>
                    )}

                    <ApprovalStepProgress status={item.status} />

                    {item.documentUrl && (
                      <div>
                        <a
                          href={item.documentUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => {
                            if (item.documentUrl?.startsWith('data:')) {
                              e.preventDefault();
                              openStoredDocumentUrl(item.documentUrl);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-50 border border-slate-200 text-[#14382C] hover:border-emerald-400 hover:bg-emerald-50/40 transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5 text-emerald-700" />
                          View Attached Proof
                        </a>
                      </div>
                    )}

                    {(item.facultyRemarks || item.finalRemarks) && (
                      <div className="bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl p-3 text-[11px] space-y-1">
                        {item.facultyRemarks && (
                          <p className="text-slate-700">
                            <span className="font-bold text-[#14382C]">
                              Faculty{item.facultyReviewerName ? ` (${item.facultyReviewerName})` : ''}:{' '}
                            </span>
                            {item.facultyRemarks}
                          </p>
                        )}
                        {item.finalRemarks && (
                          <p className="text-slate-700">
                            <span className="font-bold text-[#14382C]">
                              Final Review{item.approvedByName ? ` (${item.approvedByName})` : ''}:{' '}
                            </span>
                            {item.finalRemarks}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
