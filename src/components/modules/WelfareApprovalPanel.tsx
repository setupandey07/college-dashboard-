import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Clock,
  Eye,
  FileEdit,
  IndianRupee,
  MapPin,
  Phone,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Ticket,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  CAMPUS_VENUE_LABELS,
  WELFARE_CATEGORY_LABELS,
  calculateTotalSanctionedBudgetInr,
  findVenueTimeSlotConflict,
} from '../../lib/welfareValidation';
import {
  reviewWelfareProposal,
  subscribeAllWelfareProposals,
} from '../../services/firestore/welfare';
import {
  CampusVenue,
  ProposalStatus,
  WelfareEventCategory,
  WelfareEventProposal,
} from '../../types';

type MainTab = 'proposals' | 'venue_schedule';
type StatusFilter = 'all' | ProposalStatus;

const STATUS_BADGES: Record<ProposalStatus, { label: string; cls: string }> = {
  submitted: { label: 'Submitted', cls: 'bg-blue-50 text-blue-800 border-blue-200' },
  under_review: { label: 'Under Review', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  approved: { label: 'Approved', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  revision_requested: {
    label: 'Revision Requested',
    cls: 'bg-orange-50 text-orange-800 border-orange-200',
  },
  rejected: { label: 'Rejected', cls: 'bg-red-50 text-red-700 border-red-200' },
};

function formatInr(amount?: number): string {
  if (typeof amount !== 'number' || isNaN(amount)) return '—';
  return `₹${amount.toLocaleString('en-IN')}`;
}

export const WelfareApprovalPanel: React.FC = () => {
  const { currentUser, firebaseUser, actualRole, currentRole, isSimulatingRole } = useAuth();

  const [proposals, setProposals] = useState<WelfareEventProposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Main View Tabs & Filters
  const [mainTab, setMainTab] = useState<MainTab>('proposals');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | WelfareEventCategory>('all');
  const [venueFilter, setVenueFilter] = useState<'all' | CampusVenue>('all');
  const [scheduleVenueFilter, setScheduleVenueFilter] = useState<'all' | CampusVenue>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);

  // Review Modal State
  const [reviewingProposal, setReviewingProposal] = useState<WelfareEventProposal | null>(null);
  const [sanctionedBudgetInput, setSanctionedBudgetInput] = useState<string>('0');
  const [reviewRemarks, setReviewRemarks] = useState<string>('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const reviewerUid = firebaseUser?.uid || '';
  const isHodReadOnly = currentRole === 'hod' || (actualRole === 'hod' && !isSimulatingRole);
  const canSanctionAndMutate =
    !isSimulatingRole &&
    (actualRole === 'associate_dean' || actualRole === 'admin') &&
    Boolean(reviewerUid);

  useEffect(() => {
    setLoading(true);
    const unsub = subscribeAllWelfareProposals(
      (list) => {
        setProposals(list);
        setLoading(false);
        setLoadError(null);
      },
      (err) => {
        setLoadError(err.message || 'Unable to load Student Welfare proposals.');
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  const kpis = useMemo(() => {
    return {
      awaitingReview: proposals.filter((p) => p.status === 'submitted').length,
      underReview: proposals.filter((p) => p.status === 'under_review').length,
      approved: proposals.filter((p) => p.status === 'approved').length,
      revisionRequested: proposals.filter((p) => p.status === 'revision_requested').length,
      rejected: proposals.filter((p) => p.status === 'rejected').length,
      totalSanctionedBudget: calculateTotalSanctionedBudgetInr(proposals),
    };
  }, [proposals]);

  const filteredProposals = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    return proposals.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (venueFilter !== 'all' && p.venue !== venueFilter) return false;
      if (!q) return true;
      return (
        p.proposalCode.toLowerCase().includes(q) ||
        p.eventTitle.toLowerCase().includes(q) ||
        p.clubOrCouncilName.toLowerCase().includes(q) ||
        p.submittedByName.toLowerCase().includes(q) ||
        p.usn.toLowerCase().includes(q)
      );
    });
  }, [proposals, statusFilter, categoryFilter, venueFilter, deferredSearchQuery]);

  const bookedScheduleProposals = useMemo(() => {
    return proposals
      .filter((p) => {
        if (p.status !== 'approved' && p.status !== 'under_review') return false;
        if (scheduleVenueFilter !== 'all' && p.venue !== scheduleVenueFilter) return false;
        return true;
      })
      .slice()
      .sort((a, b) => {
        const keyA = `${a.eventDate} ${a.startTime}`;
        const keyB = `${b.eventDate} ${b.startTime}`;
        return keyA.localeCompare(keyB);
      });
  }, [proposals, scheduleVenueFilter]);

  const modalConflict = useMemo(() => {
    if (!reviewingProposal) return null;
    return findVenueTimeSlotConflict(proposals, {
      venue: reviewingProposal.venue,
      eventDate: reviewingProposal.eventDate,
      startTime: reviewingProposal.startTime,
      endTime: reviewingProposal.endTime,
      excludeProposalId: reviewingProposal.id,
    });
  }, [proposals, reviewingProposal]);

  const openReviewModal = (proposal: WelfareEventProposal) => {
    setReviewingProposal(proposal);
    const defaultBudget =
      typeof proposal.approvedBudgetInr === 'number'
        ? proposal.approvedBudgetInr
        : proposal.requestedBudgetInr;
    setSanctionedBudgetInput(String(defaultBudget ?? 0));
    setReviewRemarks(proposal.reviewRemarks || '');
    setModalError(null);
  };

  const handleDecision = async (targetStatus: ProposalStatus) => {
    if (!reviewingProposal) return;
    setModalError(null);
    setActionBanner(null);

    if (isSimulatingRole) {
      setModalError(
        'Proposal approval and budget sanction writes are locked in Admin role-simulation preview mode.'
      );
      return;
    }

    if (!canSanctionAndMutate) {
      setModalError('Only the Associate Dean (Student Welfare) or Admin may sanction or reject proposals.');
      return;
    }

    if (
      (targetStatus === 'revision_requested' || targetStatus === 'rejected') &&
      !reviewRemarks.trim()
    ) {
      setModalError(
        targetStatus === 'revision_requested'
          ? 'Please enter specific revision feedback in Review Remarks before requesting changes.'
          : 'Please provide a clear reason in Review Remarks before rejecting this proposal.'
      );
      return;
    }

    let approvedBudgetVal: number | undefined;
    if (targetStatus === 'approved') {
      const parsed = Number(sanctionedBudgetInput);
      if (!Number.isFinite(parsed) || parsed < 0) {
        setModalError('Sanctioned Budget (INR) must be a valid non-negative number (>= 0).');
        return;
      }
      approvedBudgetVal = parsed;
    }

    const targetProposal = reviewingProposal;
    const prevSnapshot = proposals;
    const statusText = STATUS_BADGES[targetStatus]?.label || targetStatus;
    const nowIso = new Date().toISOString();

    setProposals((prev) =>
      prev.map((item) =>
        item.id === targetProposal.id
          ? {
              ...item,
              status: targetStatus,
              ...(typeof approvedBudgetVal === 'number' ? { approvedBudgetInr: approvedBudgetVal } : {}),
              reviewedByUid: reviewerUid,
              reviewedByName: currentUser?.name || 'Associate Dean (SW)',
              reviewerRole: actualRole || 'associate_dean',
              reviewRemarks: reviewRemarks.trim(),
              reviewedAt: nowIso,
              updatedAt: nowIso
            }
          : item
      )
    );
    setActionBanner({
      type: 'success',
      message: `${targetProposal.proposalCode} (${targetProposal.eventTitle}) updated to ${statusText}${
        typeof approvedBudgetVal === 'number'
          ? ` with sanctioned budget ${formatInr(approvedBudgetVal)}`
          : ''
      }.`,
    });
    setReviewingProposal(null);

    setIsProcessing(true);
    try {
      await reviewWelfareProposal(targetProposal.id, {
        status: targetStatus,
        ...(typeof approvedBudgetVal === 'number' ? { approvedBudgetInr: approvedBudgetVal } : {}),
        reviewedByUid: reviewerUid,
        reviewedByName: currentUser?.name || 'Associate Dean (SW)',
        reviewerRole: actualRole || 'associate_dean',
        reviewRemarks: reviewRemarks.trim(),
      });
    } catch (err: any) {
      setProposals(prevSnapshot);
      setActionBanner({ type: 'error', message: err?.message || 'Failed to save proposal decision. Changes rolled back.' });
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl border border-[#DCE8E0] p-6 shadow-xs flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
            <Sparkles className="w-3.5 h-3.5" />
            Associate Dean — Student Welfare Governance
          </div>
          <h1 className="text-xl font-bold text-[#14382C] tracking-tight">
            Club Event Proposals, Budget Sanction &amp; Venue Calendar
          </h1>
          <p className="text-xs text-slate-500">
            Review student club event requests, prevent campus venue double-bookings, and sanction institutional welfare grants.
          </p>
        </div>

        <div className="text-xs text-slate-500 bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl px-4 py-2.5">
          {isHodReadOnly ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-amber-800">
              <Eye className="w-3.5 h-3.5" />
              HOD Read-Only Oversight
            </span>
          ) : (
            <span>
              Reviewing Officer:{' '}
              <strong className="text-[#14382C]">{currentUser?.name || 'Associate Dean (SW)'}</strong>
            </span>
          )}
        </div>
      </div>

      {/* Simulation Guard Banner */}
      {isSimulatingRole && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 text-xs text-amber-900 shadow-xs">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">Admin Role-Simulation Preview Mode</p>
            <p className="text-amber-800">
              You can inspect club proposals, venue schedules, and conflict warnings safely. Approving, budgeting, or rejecting proposals is locked while simulating roles.
            </p>
          </div>
        </div>
      )}

      {actionBanner && (
        <div
          className={`rounded-xl p-3.5 flex items-center justify-between gap-3 text-xs border ${
            actionBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            {actionBanner.message}
          </span>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="font-semibold underline hover:opacity-80"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-blue-700 uppercase tracking-wide flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" /> Awaiting Review
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{kpis.awaitingReview}</p>
        </div>
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-amber-700 uppercase tracking-wide flex items-center gap-1.5">
            <FileEdit className="w-3.5 h-3.5" /> Under Review
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{kpis.underReview}</p>
        </div>
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-emerald-700 uppercase tracking-wide flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" /> Approved Events
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{kpis.approved}</p>
        </div>
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-indigo-700 uppercase tracking-wide flex items-center gap-1.5">
            <IndianRupee className="w-3.5 h-3.5" /> Total Sanctioned Budget
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">
            {formatInr(kpis.totalSanctionedBudget)}
          </p>
        </div>
      </div>

      {/* Main View Switcher */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setMainTab('proposals')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors inline-flex items-center gap-1.5 ${
            mainTab === 'proposals'
              ? 'bg-[#14382C] text-white'
              : 'bg-white text-[#3D6052] border border-[#DCE8E0] hover:bg-[#EBF3EE]'
          }`}
        >
          <Ticket className="w-3.5 h-3.5" />
          Proposals Queue ({proposals.length})
        </button>
        <button
          type="button"
          onClick={() => setMainTab('venue_schedule')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors inline-flex items-center gap-1.5 ${
            mainTab === 'venue_schedule'
              ? 'bg-[#14382C] text-white'
              : 'bg-white text-[#3D6052] border border-[#DCE8E0] hover:bg-[#EBF3EE]'
          }`}
        >
          <CalendarDays className="w-3.5 h-3.5" />
          Venue Booking Schedule ({bookedScheduleProposals.length})
        </button>
      </div>

      {loadError && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-2.5 text-xs text-red-800">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{loadError}</span>
        </div>
      )}

      {mainTab === 'proposals' ? (
        <>
          {/* Filters & Search */}
          <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${proposals.length})` },
                  { id: 'submitted', label: `Submitted (${kpis.awaitingReview})` },
                  { id: 'under_review', label: `Under Review (${kpis.underReview})` },
                  { id: 'approved', label: `Approved (${kpis.approved})` },
                  { id: 'revision_requested', label: `Revision Requested (${kpis.revisionRequested})` },
                  { id: 'rejected', label: `Rejected (${kpis.rejected})` },
                ] as { id: StatusFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                    statusFilter === tab.id
                      ? 'bg-[#14382C] text-white'
                      : 'bg-[#F4F8F5] text-[#3D6052] hover:bg-[#E4EFE8]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-6 relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Code (WEL-...), Event Title, Club, Student, USN..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                />
              </div>

              <div className="md:col-span-3">
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value as 'all' | WelfareEventCategory)}
                  className="w-full px-3 py-2 text-xs bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                >
                  <option value="all">All Categories</option>
                  {(Object.keys(WELFARE_CATEGORY_LABELS) as WelfareEventCategory[]).map((key) => (
                    <option key={key} value={key}>
                      {WELFARE_CATEGORY_LABELS[key]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3">
                <select
                  value={venueFilter}
                  onChange={(e) => setVenueFilter(e.target.value as 'all' | CampusVenue)}
                  className="w-full px-3 py-2 text-xs bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                >
                  <option value="all">All Campus Venues</option>
                  {(Object.keys(CAMPUS_VENUE_LABELS) as CampusVenue[]).map((key) => (
                    <option key={key} value={key}>
                      {CAMPUS_VENUE_LABELS[key]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Proposals Queue List */}
          <div className="bg-white rounded-2xl border border-[#DCE8E0] shadow-xs overflow-hidden">
            {loading ? (
              <div className="py-12 text-center text-xs text-slate-400">
                Loading Student Welfare proposals...
              </div>
            ) : filteredProposals.length === 0 ? (
              <div className="py-12 text-center space-y-2 px-4">
                <Sparkles className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-xs font-semibold text-slate-600">
                  No proposals match the current filters
                </p>
                <p className="text-[11px] text-slate-400">
                  Switch status tabs or clear your search/venue filter to inspect more records.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredProposals.map((item) => {
                  const badge = STATUS_BADGES[item.status] || STATUS_BADGES.submitted;
                  const clash = findVenueTimeSlotConflict(proposals, {
                    venue: item.venue,
                    eventDate: item.eventDate,
                    startTime: item.startTime,
                    endTime: item.endTime,
                    excludeProposalId: item.id,
                  });

                  return (
                    <div
                      key={item.id}
                      className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                    >
                      <div className="space-y-1.5 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-[#EBF3EE] text-[#14382C] border border-[#D0E2D6]">
                            {item.proposalCode}
                          </span>
                          <span className="text-sm font-bold text-[#14382C]">{item.eventTitle}</span>
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                          {clash && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-50 text-red-700 border border-red-200">
                              <AlertTriangle className="w-3 h-3" />
                              Venue Conflict
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                          <span className="font-semibold text-slate-800">{item.clubOrCouncilName}</span>
                          <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 text-[11px] font-medium">
                            {WELFARE_CATEGORY_LABELS[item.category] || item.category}
                          </span>
                          <span className="inline-flex items-center gap-1 text-slate-700">
                            <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                            {CAMPUS_VENUE_LABELS[item.venue] || item.venue}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                            <CalendarClock className="w-3.5 h-3.5" />
                            {item.eventDate} • {item.startTime}–{item.endTime}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                          <span>
                            Coordinator:{' '}
                            <strong className="text-slate-700">
                              {item.submittedByName} ({item.usn})
                            </strong>
                          </span>
                          <span>
                            Expected Crowd: <strong className="text-slate-700">{item.expectedParticipants}</strong>
                          </span>
                          <span>
                            Requested: <strong className="text-slate-800">{formatInr(item.requestedBudgetInr)}</strong>
                          </span>
                          {typeof item.approvedBudgetInr === 'number' && (
                            <span className="text-emerald-700 font-semibold">
                              Sanctioned: {formatInr(item.approvedBudgetInr)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openReviewModal(item)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#14382C] text-white hover:bg-[#1B4D3D] transition-colors shadow-xs"
                        >
                          {isHodReadOnly ? (
                            <>
                              <Eye className="w-3.5 h-3.5" />
                              Inspect Details
                            </>
                          ) : (
                            <>
                              <ShieldCheck className="w-3.5 h-3.5" />
                              Review &amp; Sanction
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      ) : (
        /* Venue Booking Schedule Tab */
        <div className="bg-white rounded-2xl border border-[#DCE8E0] shadow-xs overflow-hidden">
          <div className="p-4 border-b border-[#DCE8E0] bg-[#F8FBF9] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#14382C]">
                Approved &amp; Under-Review Campus Venue Calendar
              </h2>
              <p className="text-[11px] text-slate-500">
                Chronological schedule of time slots currently reserved on campus halls &amp; grounds.
              </p>
            </div>
            <select
              value={scheduleVenueFilter}
              onChange={(e) => setScheduleVenueFilter(e.target.value as 'all' | CampusVenue)}
              className="w-full sm:w-72 px-3 py-2 text-xs bg-white border border-[#DCE8E0] rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
            >
              <option value="all">All Campus Venues</option>
              {(Object.keys(CAMPUS_VENUE_LABELS) as CampusVenue[]).map((v) => (
                <option key={v} value={v}>
                  {CAMPUS_VENUE_LABELS[v]}
                </option>
              ))}
            </select>
          </div>

          {bookedScheduleProposals.length === 0 ? (
            <div className="py-12 text-center space-y-2 px-4">
              <CalendarDays className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-xs font-semibold text-slate-600">
                No venue bookings scheduled for this selection
              </p>
              <p className="text-[11px] text-slate-400">
                Approved and Under Review events automatically reserve their campus venue time slot here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {bookedScheduleProposals.map((booking) => {
                const badge = STATUS_BADGES[booking.status] || STATUS_BADGES.under_review;
                return (
                  <div
                    key={booking.id}
                    className="p-4 sm:px-5 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-slate-50/70"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-lg bg-[#EBF3EE] text-[#14382C] font-bold text-xs inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                          {CAMPUS_VENUE_LABELS[booking.venue] || booking.venue}
                        </span>
                        <span className="font-mono text-xs font-semibold text-slate-800">
                          {booking.eventDate} • {booking.startTime}–{booking.endTime}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700">
                        <strong className="text-slate-900">{booking.eventTitle}</strong> —{' '}
                        {booking.clubOrCouncilName} ({booking.proposalCode}) •{' '}
                        {booking.expectedParticipants} expected participants
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => openReviewModal(booking)}
                      className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-white border border-[#DCE8E0] text-[#14382C] hover:bg-[#EBF3EE] transition-colors shrink-0"
                    >
                      Open Proposal
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Review & Budget Sanction Modal */}
      {reviewingProposal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!isProcessing) setReviewingProposal(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-[#DCE8E0] shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden"
          >
            {/* Modal Header */}
            <div className="bg-[#14382C] text-white px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-emerald-300" />
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-emerald-200 font-semibold">
                    {reviewingProposal.proposalCode} •{' '}
                    {WELFARE_CATEGORY_LABELS[reviewingProposal.category] || reviewingProposal.category}
                  </p>
                  <h2 className="text-base font-bold leading-tight">{reviewingProposal.eventTitle}</h2>
                </div>
              </div>
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => setReviewingProposal(null)}
                className="p-1.5 rounded-lg text-emerald-100 hover:bg-white/10 transition-colors"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              {/* Venue Clash Guard Warning */}
              {modalConflict && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 flex items-start gap-2.5 text-red-800">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-bold">Venue Clash Detected</p>
                    <p>
                      <strong>{CAMPUS_VENUE_LABELS[reviewingProposal.venue]}</strong> on{' '}
                      <strong>{reviewingProposal.eventDate}</strong> overlaps with{' '}
                      <strong>&ldquo;{modalConflict.eventTitle}&rdquo;</strong> ({modalConflict.proposalCode},{' '}
                      {modalConflict.startTime}–{modalConflict.endTime} • Status:{' '}
                      {STATUS_BADGES[modalConflict.status]?.label || modalConflict.status}). Request a schedule change or verify priority before approving.
                    </p>
                  </div>
                </div>
              )}

              {/* Student / Club & Schedule Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#F8FBF9] border border-[#DCE8E0] rounded-xl p-4">
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-[#3D6052]">
                    Club &amp; Coordinator
                  </p>
                  <p className="font-bold text-slate-900">{reviewingProposal.clubOrCouncilName}</p>
                  <p className="text-slate-700 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>
                      {reviewingProposal.submittedByName} ({reviewingProposal.usn}) • Dept:{' '}
                      {reviewingProposal.departmentCode}
                    </span>
                  </p>
                  <p className="text-slate-700 flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>{reviewingProposal.contactPhone}</span>
                  </p>
                </div>

                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-[#3D6052]">
                    Venue, Schedule &amp; Budget
                  </p>
                  <p className="text-slate-700 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <strong>{CAMPUS_VENUE_LABELS[reviewingProposal.venue] || reviewingProposal.venue}</strong>
                  </p>
                  <p className="text-slate-700 flex items-center gap-1.5">
                    <CalendarClock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>
                      {reviewingProposal.eventDate} • {reviewingProposal.startTime}–{reviewingProposal.endTime}
                    </span>
                  </p>
                  <p className="text-slate-700 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>{reviewingProposal.expectedParticipants} expected participants</span>
                  </p>
                  <p className="text-slate-900 font-semibold flex items-center gap-1.5">
                    <IndianRupee className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>Requested Budget: {formatInr(reviewingProposal.requestedBudgetInr)}</span>
                  </p>
                </div>
              </div>

              {/* Description */}
              <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500 block">
                  Event Description &amp; Resource Needs
                </span>
                <p className="text-slate-700 whitespace-pre-line leading-relaxed">
                  {reviewingProposal.description}
                </p>
              </div>

              {reviewingProposal.reviewedByName && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-[11px] text-slate-600">
                  Last Reviewed By: <strong className="text-slate-900">{reviewingProposal.reviewedByName}</strong>
                  {typeof reviewingProposal.approvedBudgetInr === 'number' && (
                    <> • Sanctioned Budget: <strong className="text-emerald-800">{formatInr(reviewingProposal.approvedBudgetInr)}</strong></>
                  )}
                </div>
              )}

              {modalError && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-3 flex items-start gap-2 text-red-800">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{modalError}</span>
                </div>
              )}

              {/* Decision Controls (Hidden / Read-Only for HOD) */}
              {!isHodReadOnly ? (
                <div className="space-y-4 pt-2 border-t border-slate-100">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Sanctioned Budget (INR ₹)
                      </label>
                      <div className="relative">
                        <IndianRupee className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="number"
                          min={0}
                          max={5000000}
                          value={sanctionedBudgetInput}
                          onChange={(e) => setSanctionedBudgetInput(e.target.value)}
                          disabled={!canSanctionAndMutate || isProcessing}
                          className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 disabled:bg-slate-100"
                        />
                      </div>
                    </div>

                    <div className="flex items-end text-[11px] text-slate-500">
                      Requested: <strong className="ml-1 text-slate-800">{formatInr(reviewingProposal.requestedBudgetInr)}</strong>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Review Remarks{' '}
                      <span className="text-slate-400 font-normal">
                        (required for Revision Requested or Reject)
                      </span>
                    </label>
                    <textarea
                      rows={2}
                      value={reviewRemarks}
                      onChange={(e) => setReviewRemarks(e.target.value)}
                      maxLength={500}
                      placeholder="Enter budget cap conditions, venue instructions, or revision guidance..."
                      disabled={!canSanctionAndMutate || isProcessing}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 resize-none disabled:bg-slate-100"
                    />
                  </div>
                </div>
              ) : (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-amber-900">
                  HOD oversight mode is strictly read-only. Only the Associate Dean (Student Welfare) or Admin can approve budgets or alter proposal status.
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="bg-slate-50 border-t border-slate-200 px-6 py-3.5 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => setReviewingProposal(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200/70 transition-colors"
              >
                Close
              </button>

              {!isHodReadOnly && (
                <>
                  <button
                    type="button"
                    disabled={!canSanctionAndMutate || isProcessing}
                    onClick={() => handleDecision('rejected')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Reject
                  </button>
                  <button
                    type="button"
                    disabled={!canSanctionAndMutate || isProcessing}
                    onClick={() => handleDecision('revision_requested')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-orange-600 text-white hover:bg-orange-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    <FileEdit className="w-3.5 h-3.5" />
                    Request Revision
                  </button>
                  <button
                    type="button"
                    disabled={!canSanctionAndMutate || isProcessing}
                    onClick={() => handleDecision('under_review')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    Mark Under Review
                  </button>
                  <button
                    type="button"
                    disabled={!canSanctionAndMutate || isProcessing}
                    onClick={() => handleDecision('approved')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#14382C] text-white hover:bg-[#1B4D3D] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Approve &amp; Sanction Budget
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
