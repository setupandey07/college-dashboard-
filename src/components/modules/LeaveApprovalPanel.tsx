import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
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
  ClipboardCheck,
  Clock,
  ExternalLink,
  FileCheck2,
  Phone,
  Search,
  ShieldAlert,
  Stethoscope,
  ThumbsUp,
  User,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { openStoredDocumentUrl } from '../../lib/imageCompression';
import {
  reviewStudentLeaveRequest,
  subscribeAllLeaveRequests,
  subscribeDepartmentLeaveRequests,
} from '../../services/firestore/leaves';
import {
  LeaveCategory,
  LeaveRequestStatus,
  StudentLeaveRequest,
} from '../../types';

type FilterStatusTab = 'all' | LeaveRequestStatus;
type FilterCategory = 'all' | LeaveCategory;

const CATEGORY_OPTIONS: { value: FilterCategory; label: string }[] = [
  { value: 'all', label: 'All Categories' },
  { value: 'medical', label: 'Medical' },
  { value: 'on_duty_hackathon', label: 'Hackathon OD' },
  { value: 'on_duty_sports', label: 'Sports OD' },
  { value: 'on_duty_conference', label: 'Conference OD' },
  { value: 'on_duty_nss_ncc', label: 'NSS/NCC OD' },
  { value: 'other_official', label: 'Other OD' },
];

const STATUS_META: Record<LeaveRequestStatus, { label: string; cls: string }> = {
  submitted: { label: 'Submitted', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  faculty_recommended: {
    label: 'Faculty Recommended',
    cls: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  approved: { label: 'Approved & Synced', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  rejected: { label: 'Rejected', cls: 'bg-red-50 text-red-700 border-red-200' },
};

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

function isProbablyImageUrl(url?: string): boolean {
  if (!url) return false;
  return url.startsWith('data:image/') || /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url);
}

export const LeaveApprovalPanel: React.FC<SearchSeedProps> = ({
  initialSearchQuery,
  searchSeedKey,
}) => {
  const { currentUser, firebaseUser, actualRole, currentRole, isSimulatingRole } = useAuth();
  const reviewerUid = firebaseUser?.uid || '';
  const deptCode = (currentUser?.departmentCode || currentUser?.department || '')
    .trim()
    .toUpperCase();

  const canReadQueue =
    actualRole === 'admin' || actualRole === 'hod' || actualRole === 'faculty';
  const canMutate =
    !isSimulatingRole &&
    Boolean(reviewerUid) &&
    (actualRole === 'admin' || actualRole === 'hod' || actualRole === 'faculty');

  const isFacultyView = currentRole === 'faculty';
  const isHodOrAdminView = currentRole === 'hod' || currentRole === 'admin';

  const [leaves, setLeaves] = useState<StudentLeaveRequest[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters & Search
  const [statusTab, setStatusTab] = useState<FilterStatusTab>('all');
  const [categoryFilter, setCategoryFilter] = useState<FilterCategory>('all');
  const [searchQuery, setSearchQuery] = useState<string>(initialSearchQuery || '');
  const deferredSearchQuery = useDeferredValue(searchQuery);

  useEffect(() => {
    if (initialSearchQuery && searchSeedKey) {
      setSearchQuery(initialSearchQuery);
      setStatusTab('all');
    }
  }, [initialSearchQuery, searchSeedKey]);

  // Modal state
  const [reviewingLeave, setReviewingLeave] = useState<StudentLeaveRequest | null>(null);
  const [remarksInput, setRemarksInput] = useState<string>('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);

  useEffect(() => {
    if (!canReadQueue) {
      setLeaves([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);

    const unsub =
      actualRole === 'admin'
        ? subscribeAllLeaveRequests(
            (list) => {
              setLeaves(list);
              setLoading(false);
            },
            (err) => {
              setLoadError(err.message || 'Unable to load leave applications.');
              setLoading(false);
            }
          )
        : subscribeDepartmentLeaveRequests(
            deptCode,
            (list) => {
              setLeaves(list);
              setLoading(false);
            },
            (err) => {
              setLoadError(err.message || 'Unable to load departmental leave applications.');
              setLoading(false);
            }
          );

    return () => unsub();
  }, [canReadQueue, actualRole, deptCode]);

  useEffect(() => {
    if (!reviewingLeave) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isProcessing) {
        setReviewingLeave(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [reviewingLeave, isProcessing]);

  const kpi = useMemo(() => {
    let submitted = 0;
    let facultyRecommended = 0;
    let approved = 0;
    let rejected = 0;

    for (const item of leaves) {
      if (item.status === 'submitted') submitted += 1;
      else if (item.status === 'faculty_recommended') facultyRecommended += 1;
      else if (item.status === 'approved') approved += 1;
      else if (item.status === 'rejected') rejected += 1;
    }

    return {
      submitted,
      facultyRecommended,
      approved,
      rejected,
      total: leaves.length,
    };
  }, [leaves]);

  const filteredLeaves = useMemo(() => {
    return leaves.filter((item) => {
      if (statusTab !== 'all' && item.status !== statusTab) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;

      return matchesSearchTokens(deferredSearchQuery, [
        item.leaveCode,
        item.studentName,
        item.usn,
        item.issuerOrOrganizer,
        item.title,
        ...(item.affectedCourseCodes || []),
      ]);
    });
  }, [leaves, statusTab, categoryFilter, deferredSearchQuery]);

  const openReviewModal = (item: StudentLeaveRequest) => {
    setReviewingLeave(item);
    setRemarksInput(
      isFacultyView
        ? item.facultyRemarks || ''
        : item.finalRemarks || ''
    );
    setActionError(null);
  };

  const handleDecision = async (nextStatus: 'faculty_recommended' | 'approved' | 'rejected') => {
    if (!reviewingLeave) return;
    setActionError(null);

    if (!canMutate) {
      setActionError(
        'Leave approval actions are blocked while Admin Role-Simulation mode is active.'
      );
      return;
    }

    if (isFacultyView && nextStatus === 'approved') {
      setActionError('Faculty can recommend or reject only. Final approval requires HOD or Admin.');
      return;
    }

    if (nextStatus === 'rejected' && !remarksInput.trim()) {
      setActionError('Please enter remarks explaining why this leave application is being rejected.');
      return;
    }

    const targetLeave = reviewingLeave;
    const prevSnapshot = leaves;
    const code = targetLeave.leaveCode || targetLeave.id;
    const nowIso = new Date().toISOString();

    // Optimistic UI update + immediate modal close
    setLeaves((prev) =>
      prev.map((item) =>
        item.id === targetLeave.id
          ? {
              ...item,
              status: nextStatus,
              reviewedAt: nowIso,
              updatedAt: nowIso,
              ...(nextStatus === 'approved' ? { attendanceSynced: true, finalRemarks: remarksInput.trim() } : {}),
              ...(nextStatus === 'faculty_recommended' ? { facultyRemarks: remarksInput.trim() } : {})
            }
          : item
      )
    );
    setReviewingLeave(null);
    setActionSuccess(
      nextStatus === 'approved'
        ? `Leave ${code} approved and synced for ${targetLeave.studentName}.`
        : nextStatus === 'faculty_recommended'
        ? `Leave ${code} recommended to HOD for final approval.`
        : `Leave ${code} marked as rejected.`
    );

    setIsProcessing(true);
    try {
      await reviewStudentLeaveRequest(targetLeave.id, {
        status: nextStatus,
        reviewerUid,
        reviewerName: currentUser?.name || 'Academic Reviewer',
        reviewerRole: actualRole || currentRole,
        remarks: remarksInput.trim(),
        ...(nextStatus === 'approved' ? { attendanceSynced: true } : {}),
      });
    } catch (err: any) {
      setLeaves(prevSnapshot);
      setActionSuccess(null);
      setActionError(err?.message || 'Unable to update leave review status. Changes were rolled back.');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-[#DCE8E0] p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
            <Stethoscope className="w-3.5 h-3.5" />
            Medical &amp; On-Duty Leave Verification
          </div>
          <h1 className="text-xl font-bold text-[#14382C] tracking-tight">
            Medical &amp; OD Leave Approvals
          </h1>
          <p className="text-xs text-slate-500 max-w-2xl">
            {actualRole === 'admin'
              ? 'Institution-wide Medical and Official On-Duty leave approval queue with attendance sync tracking.'
              : `Department (${deptCode || 'ALL'}) Medical and Official On-Duty leave review queue.`}
          </p>
        </div>

        <div className="text-xs bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl px-4 py-2.5 text-slate-600 self-start md:self-auto">
          Reviewer Role: <strong className="text-[#14382C] uppercase">{currentRole}</strong>
        </div>
      </div>

      {/* Admin Simulation Guard */}
      {isSimulatingRole && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 text-xs text-amber-900 shadow-xs">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">Admin Role-Simulation Mode Active — Write Actions Blocked</p>
            <p className="text-amber-800">
              Previewing as {currentRole.toUpperCase()}. Approval, recommendation, and rejection actions are disabled until you return to your primary role.
            </p>
          </div>
        </div>
      )}

      {actionSuccess && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 flex items-center justify-between gap-3 text-xs text-emerald-800">
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            {actionSuccess}
          </span>
          <button
            type="button"
            onClick={() => setActionSuccess(null)}
            className="text-emerald-700 hover:text-emerald-900 font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-blue-700 uppercase tracking-wide flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" /> Awaiting Faculty Review
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{kpi.submitted}</p>
        </div>
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-indigo-700 uppercase tracking-wide flex items-center gap-1.5">
            <ThumbsUp className="w-3.5 h-3.5" /> Recommended for HOD
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{kpi.facultyRecommended}</p>
        </div>
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-emerald-700 uppercase tracking-wide flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" /> Approved &amp; Synced
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{kpi.approved}</p>
        </div>
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-red-700 uppercase tracking-wide flex items-center gap-1.5">
            <XCircle className="w-3.5 h-3.5" /> Rejected
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{kpi.rejected}</p>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: `All (${kpi.total})` },
              { id: 'submitted', label: `Submitted (${kpi.submitted})` },
              { id: 'faculty_recommended', label: `Faculty Recommended (${kpi.facultyRecommended})` },
              { id: 'approved', label: `Approved (${kpi.approved})` },
              { id: 'rejected', label: `Rejected (${kpi.rejected})` },
            ] as { id: FilterStatusTab; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusTab(tab.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                statusTab === tab.id
                  ? 'bg-[#14382C] text-white'
                  : 'bg-[#F4F8F5] text-[#3D6052] hover:bg-[#E4EFE8]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <ModuleSearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search leaveCode, studentName, USN, hospital/organizer, or course code..."
            className="md:col-span-8"
          />

          <div className="md:col-span-4">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as FilterCategory)}
              className="w-full px-3 py-2 text-xs bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
            >
              {CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {loadError && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-2.5 text-xs text-red-800">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Leave Queue */}
      <div className="bg-white rounded-2xl border border-[#DCE8E0] shadow-xs overflow-hidden">
        {loading ? (
          <div className="py-12 text-center text-xs text-slate-400">Loading leave applications...</div>
        ) : filteredLeaves.length === 0 ? (
          <div className="p-6">
            <SearchEmptyState
              query={searchQuery}
              onClear={() => {
                setSearchQuery('');
                setStatusTab('all');
                setCategoryFilter('all');
              }}
              contextLabel="leave applications"
            />
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredLeaves.map((item) => {
              const statusInfo = STATUS_META[item.status] || STATUS_META.submitted;
              return (
                <div
                  key={item.id}
                  className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="space-y-2 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-slate-900 text-white">
                        {item.leaveCode || item.id}
                      </span>
                      <span className="text-sm font-bold text-[#14382C]">{item.studentName}</span>
                      <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                        {item.usn}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {item.departmentCode} • Sem {item.semester} ({item.section})
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                        {formatCategoryLabel(item.category)}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${statusInfo.cls}`}
                      >
                        {statusInfo.label}
                      </span>
                    </div>

                    <div>
                      <p className="text-xs font-bold text-slate-800">{item.title}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        <strong className="text-slate-700">{item.issuerOrOrganizer}</strong> •{' '}
                        {formatReadableDate(item.fromDate)} → {formatReadableDate(item.toDate)} (
                        <strong className="text-emerald-800">
                          {item.totalDays} {item.totalDays === 1 ? 'Day' : 'Days'}
                        </strong>
                        )
                      </p>
                    </div>

                    {item.affectedCourseCodes.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-slate-400">Courses:</span>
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
                  </div>

                  <div className="shrink-0">
                    <button
                      type="button"
                      onClick={() => openReviewModal(item)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#14382C] text-white hover:bg-[#1B4D3D] transition-colors shadow-xs"
                    >
                      <ClipboardCheck className="w-3.5 h-3.5" />
                      Review &amp; Decide
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Review & Decision Modal */}
      {reviewingLeave && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!isProcessing) setReviewingLeave(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-[#DCE8E0] shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="bg-[#14382C] text-white px-6 py-4 flex items-center justify-between">
              <div className="space-y-0.5">
                <p className="text-[11px] uppercase tracking-wider text-emerald-200 font-semibold font-mono">
                  {reviewingLeave.leaveCode || reviewingLeave.id} • {formatCategoryLabel(reviewingLeave.category)}
                </p>
                <h2 className="text-base font-bold leading-tight">{reviewingLeave.title}</h2>
              </div>
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => setReviewingLeave(null)}
                aria-label="Close leave review modal"
                className="p-1.5 rounded-lg text-emerald-100 hover:bg-emerald-900 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-xs">
              {actionError && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-3 flex items-start gap-2 text-red-800">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{actionError}</span>
                </div>
              )}

              {/* Student & Leave Metadata */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200/80 space-y-1.5">
                  <p className="font-bold text-[#14382C] flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-emerald-700" />
                    Applicant Metadata
                  </p>
                  <p className="text-slate-700 font-semibold">{reviewingLeave.studentName}</p>
                  <p className="text-slate-600 font-mono">USN: {reviewingLeave.usn}</p>
                  <p className="text-slate-600">
                    Dept: {reviewingLeave.departmentCode} • Sem {reviewingLeave.semester} (Sec{' '}
                    {reviewingLeave.section})
                  </p>
                  <p className="text-slate-600 flex items-center gap-1">
                    <Phone className="w-3 h-3 text-slate-400" />
                    {reviewingLeave.studentPhone}
                  </p>
                </div>

                <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200/80 space-y-1.5">
                  <p className="font-bold text-[#14382C] flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-emerald-700" />
                    Leave Window &amp; Authority
                  </p>
                  <p className="text-slate-700">
                    <span className="text-slate-400">From:</span>{' '}
                    {formatReadableDate(reviewingLeave.fromDate)}
                  </p>
                  <p className="text-slate-700">
                    <span className="text-slate-400">To:</span>{' '}
                    {formatReadableDate(reviewingLeave.toDate)}
                  </p>
                  <p className="text-emerald-800 font-bold">
                    Duration: {reviewingLeave.totalDays}{' '}
                    {reviewingLeave.totalDays === 1 ? 'Day' : 'Days'}
                  </p>
                  <p className="text-slate-700 flex items-center gap-1">
                    <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                    {reviewingLeave.issuerOrOrganizer}
                  </p>
                </div>
              </div>

              {/* Affected Courses & Reason */}
              <div className="bg-[#F4F8F5] rounded-xl p-4 border border-[#DCE8E0] space-y-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold text-[#14382C] inline-flex items-center gap-1 mr-1">
                    <BookOpen className="w-3.5 h-3.5 text-emerald-700" />
                    Affected Courses:
                  </span>
                  {reviewingLeave.affectedCourseCodes.map((code) => (
                    <span
                      key={code}
                      className="font-mono text-[11px] font-bold px-2.5 py-0.5 rounded bg-white border border-[#CEE7D8] text-[#14382C]"
                    >
                      {code}
                    </span>
                  ))}
                </div>
                <p className="text-slate-700 leading-relaxed whitespace-pre-line">
                  <strong className="text-slate-900">Reason: </strong>
                  {reviewingLeave.reason}
                </p>
              </div>

              {/* Attached Proof Preview / Link */}
              {reviewingLeave.documentUrl && (
                <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-800">
                      Supporting Medical / OD Proof Document
                    </span>
                    <a
                      href={reviewingLeave.documentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => {
                        if (reviewingLeave.documentUrl?.startsWith('data:')) {
                          e.preventDefault();
                          openStoredDocumentUrl(reviewingLeave.documentUrl);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-[#14382C] text-white hover:bg-[#1B4D3D]"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      View / Open Attached Proof
                    </a>
                  </div>
                  {isProbablyImageUrl(reviewingLeave.documentUrl) && (
                    <a
                      href={reviewingLeave.documentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => {
                        if (reviewingLeave.documentUrl?.startsWith('data:')) {
                          e.preventDefault();
                          openStoredDocumentUrl(reviewingLeave.documentUrl);
                        }
                      }}
                      className="block"
                    >
                      <img
                        src={reviewingLeave.documentUrl}
                        alt="Uploaded leave proof preview"
                        loading="lazy"
                        decoding="async"
                        className="max-h-48 rounded-lg object-contain border border-slate-200 bg-white mx-auto"
                      />
                    </a>
                  )}
                </div>
              )}

              {/* Prior Faculty Recommendation Summary (Visible to HOD & Admin) */}
              {isHodOrAdminView && (reviewingLeave.facultyReviewerName || reviewingLeave.facultyRemarks) && (
                <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-3.5 space-y-1 text-indigo-950">
                  <p className="font-bold flex items-center gap-1.5">
                    <ThumbsUp className="w-3.5 h-3.5 text-indigo-700" />
                    Faculty Recommendation Summary
                  </p>
                  {reviewingLeave.facultyReviewerName && (
                    <p className="text-[11px]">
                      Reviewed by: <strong>{reviewingLeave.facultyReviewerName}</strong>
                    </p>
                  )}
                  {reviewingLeave.facultyRemarks && (
                    <p className="text-[11px] text-indigo-900">
                      Remarks: {reviewingLeave.facultyRemarks}
                    </p>
                  )}
                </div>
              )}

              {/* Decision Remarks Input */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isFacultyView ? 'Faculty Recommendation / Rejection Remarks' : 'HOD / Admin Remarks'}{' '}
                  <span className="text-slate-400 font-normal">(Required when rejecting)</span>
                </label>
                <textarea
                  rows={2}
                  value={remarksInput}
                  onChange={(e) => setRemarksInput(e.target.value)}
                  disabled={isProcessing || !canMutate}
                  maxLength={400}
                  placeholder="Enter verification notes, attendance instructions, or rejection reason..."
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 resize-none"
                />
              </div>
            </div>

            {/* Footer Action Buttons (Role-Aware) */}
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
              <button
                type="button"
                disabled={isProcessing || !canMutate}
                onClick={() => handleDecision('rejected')}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                <XCircle className="w-3.5 h-3.5" />
                Reject
              </button>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => setReviewingLeave(null)}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200/70 transition-colors"
                >
                  Cancel
                </button>

                {isFacultyView ? (
                  <button
                    type="button"
                    disabled={isProcessing || !canMutate}
                    onClick={() => handleDecision('faculty_recommended')}
                    className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-bold bg-indigo-700 text-white hover:bg-indigo-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-xs"
                  >
                    <ThumbsUp className="w-3.5 h-3.5" />
                    {isProcessing ? 'Submitting...' : 'Recommend to HOD'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isProcessing || !canMutate}
                    onClick={() => handleDecision('approved')}
                    className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-bold bg-[#14382C] text-white hover:bg-[#1B4D3D] disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-xs"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {isProcessing ? 'Approving & Syncing...' : 'Final Approve & Sync Attendance'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
