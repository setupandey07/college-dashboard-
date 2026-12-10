import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  EyeOff,
  Flame,
  Image as ImageIcon,
  LifeBuoy,
  MapPin,
  Phone,
  RotateCcw,
  Search,
  ShieldAlert,
  Star,
  Tag,
  User,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { isComplaintOverdue48h } from '../../lib/complaintValidation';
import { subscribeAllComplaints, updateComplaintStatus } from '../../services/firestore/complaints';
import {
  CampusComplaint,
  ComplaintCategory,
  ComplaintPriority,
  ComplaintStatus,
} from '../../types';

type FilterStatusTab = 'all' | 'overdue' | ComplaintStatus;
type FilterCategory = 'all' | ComplaintCategory;
type FilterPriority = 'all' | ComplaintPriority;

const CATEGORY_LABELS: Record<ComplaintCategory, string> = {
  hostel: 'Hostel',
  mess: 'Mess',
  wifi_it: 'Wi-Fi / IT',
  classroom_lab: 'Classroom / Lab',
  sanitation: 'Sanitation',
  ragging_safety: 'Ragging / Safety',
  other: 'Other',
};

const PRIORITY_META: Record<ComplaintPriority, { label: string; cls: string }> = {
  low: { label: 'Low', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  medium: { label: 'Medium', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  high: { label: 'High', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  urgent: { label: 'Urgent', cls: 'bg-red-50 text-red-700 border-red-200' },
};

const STATUS_META: Record<ComplaintStatus, { label: string; cls: string }> = {
  open: { label: 'Open', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  in_progress: { label: 'In Progress', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  resolved: { label: 'Resolved', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  rejected: { label: 'Rejected', cls: 'bg-red-50 text-red-700 border-red-200' },
};

function formatDateTime(raw?: string): string {
  if (!raw) return '—';
  const d = new Date(raw);
  if (isNaN(d.getTime())) return raw;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const ComplaintResolutionPanel: React.FC = () => {
  const { currentUser, firebaseUser, actualRole, currentRole, isSimulatingRole } = useAuth();
  const staffUid = firebaseUser?.uid || '';
  const canReadQueue = actualRole === 'admin' || actualRole === 'hod';
  const canMutateComplaints =
    !isSimulatingRole &&
    (actualRole === 'admin' || actualRole === 'hod') &&
    Boolean(staffUid);

  const [complaints, setComplaints] = useState<CampusComplaint[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters & Search
  const [statusTab, setStatusTab] = useState<FilterStatusTab>('all');
  const [categoryFilter, setCategoryFilter] = useState<FilterCategory>('all');
  const [priorityFilter, setPriorityFilter] = useState<FilterPriority>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const deferredSearchQuery = useDeferredValue(searchQuery);

  // Modal Review & Action State
  const [reviewingTicket, setReviewingTicket] = useState<CampusComplaint | null>(null);
  const [targetStatus, setTargetStatus] = useState<ComplaintStatus>('in_progress');
  const [resolutionRemarks, setResolutionRemarks] = useState<string>('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [isUpdating, setIsUpdating] = useState<boolean>(false);

  // Lightbox preview
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!canReadQueue) {
      setComplaints([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    const unsub = subscribeAllComplaints(
      (list) => {
        setComplaints(list);
        setLoading(false);
      },
      (err) => {
        setLoadError(err.message || 'Unable to load campus complaint tickets.');
        setLoading(false);
      }
    );

    return () => unsub();
  }, [canReadQueue]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightboxImageUrl) setLightboxImageUrl(null);
        else if (reviewingTicket && !isUpdating) setReviewingTicket(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxImageUrl, reviewingTicket, isUpdating]);

  const kpi = useMemo(() => {
    let open = 0;
    let inProgress = 0;
    let resolved = 0;
    let rejected = 0;
    let urgentHigh = 0;
    let overdue = 0;

    for (const c of complaints) {
      if (c.status === 'open') open += 1;
      else if (c.status === 'in_progress') inProgress += 1;
      else if (c.status === 'resolved') resolved += 1;
      else if (c.status === 'rejected') rejected += 1;

      if (c.priority === 'urgent' || c.priority === 'high') {
        urgentHigh += 1;
      }

      if (isComplaintOverdue48h(c)) {
        overdue += 1;
      }
    }

    return {
      open,
      inProgress,
      resolved,
      rejected,
      urgentHigh,
      overdue,
      total: complaints.length,
    };
  }, [complaints]);

  const filteredComplaints = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    return complaints.filter((item) => {
      if (statusTab === 'overdue') {
        if (!isComplaintOverdue48h(item)) return false;
      } else if (statusTab !== 'all' && item.status !== statusTab) {
        return false;
      }
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (priorityFilter !== 'all' && item.priority !== priorityFilter) return false;

      if (!q) return true;
      const matchesPublic =
        item.ticketCode.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.location.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q);

      if (matchesPublic) return true;
      // Only allow searching identity fields for non-anonymous submissions
      if (!item.isAnonymous) {
        return (
          item.studentName.toLowerCase().includes(q) ||
          item.usn.toLowerCase().includes(q)
        );
      }
      return false;
    });
  }, [complaints, statusTab, categoryFilter, priorityFilter, deferredSearchQuery]);

  const openTicketModal = (ticket: CampusComplaint) => {
    setReviewingTicket(ticket);
    setTargetStatus(ticket.status === 'open' ? 'in_progress' : ticket.status === 'in_progress' ? 'resolved' : ticket.status);
    setResolutionRemarks(ticket.resolutionRemarks || '');
    setActionError(null);
  };

  const handleSaveStatusUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingTicket) return;
    setActionError(null);

    if (!canMutateComplaints) {
      setActionError(
        'Ticket status mutations are disabled while Admin Role-Simulation mode is active.'
      );
      return;
    }

    if (
      (targetStatus === 'resolved' || targetStatus === 'rejected') &&
      !resolutionRemarks.trim()
    ) {
      setActionError(
        `Resolution / Action Remarks are required when marking a complaint as ${targetStatus}.`
      );
      return;
    }

    const targetTicket = reviewingTicket;
    const prevSnapshot = complaints;
    const nowIso = new Date().toISOString();
    const updatedCode = targetTicket.ticketCode || targetTicket.id;

    // Optimistic UI update + immediate modal close
    setComplaints((prev) =>
      prev.map((c) =>
        c.id === targetTicket.id
          ? {
              ...c,
              status: targetStatus,
              handledByUid: staffUid,
              handledByName: currentUser?.name || 'Campus Authority',
              assignedToRole: currentRole,
              resolutionRemarks: resolutionRemarks.trim(),
              ...(targetStatus === 'resolved' || targetStatus === 'rejected' ? { resolvedAt: nowIso } : {}),
              updatedAt: nowIso
            }
          : c
      )
    );
    setReviewingTicket(null);
    setActionSuccess(`Ticket ${updatedCode} updated to ${STATUS_META[targetStatus].label}.`);

    setIsUpdating(true);
    try {
      await updateComplaintStatus(targetTicket.id, {
        status: targetStatus,
        handledByUid: staffUid,
        handledByName: currentUser?.name || 'Campus Authority',
        assignedToRole: currentRole,
        resolutionRemarks: resolutionRemarks.trim(),
      });
    } catch (err: any) {
      setComplaints(prevSnapshot);
      setActionSuccess(null);
      setActionError(err?.message || 'Failed to update complaint status. Changes were rolled back.');
    } finally {
      setIsUpdating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl border border-[#DCE8E0] p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
            <ClipboardCheck className="w-3.5 h-3.5" />
            Institutional Grievance &amp; Facility Triage
          </div>
          <h1 className="text-xl font-bold text-[#14382C] tracking-tight">
            Campus Complaint Resolution Desk
          </h1>
          <p className="text-xs text-slate-500 max-w-2xl">
            Review incoming student campus complaints, track urgent facility or IT tickets, and record official resolution remarks.
          </p>
        </div>

        <div className="text-xs bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl px-4 py-2.5 text-slate-600 self-start md:self-auto">
          Reviewer: <strong className="text-[#14382C]">{currentUser?.name || 'Authority'}</strong>
        </div>
      </div>

      {/* Admin Simulation Write Guard Banner */}
      {isSimulatingRole && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 text-xs text-amber-900 shadow-xs">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">Admin Role-Simulation Mode Active — Status Updates Disabled</p>
            <p className="text-amber-800">
              You can inspect complaints safely in preview mode, while status updates and resolution writes are disabled until returning to your primary role.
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
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-blue-700 uppercase tracking-wide flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" /> Open
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{kpi.open}</p>
        </div>
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-amber-700 uppercase tracking-wide flex items-center gap-1.5">
            <ClipboardCheck className="w-3.5 h-3.5" /> In Progress
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{kpi.inProgress}</p>
        </div>
        <button
          type="button"
          onClick={() => setStatusTab(statusTab === 'overdue' ? 'all' : 'overdue')}
          className={`text-left rounded-2xl border p-4 shadow-xs transition-all ${
            statusTab === 'overdue'
              ? 'bg-red-50 border-red-400 ring-2 ring-red-500/20'
              : kpi.overdue > 0
              ? 'bg-amber-50/70 border-amber-300 hover:border-red-300'
              : 'bg-white border-[#DCE8E0] hover:border-slate-300'
          }`}
        >
          <span className="text-[11px] font-semibold text-red-700 uppercase tracking-wide flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" /> Overdue (48h+)
          </span>
          <p className="text-2xl font-bold text-red-700 mt-1">{kpi.overdue}</p>
        </button>
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-emerald-700 uppercase tracking-wide flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" /> Resolved
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{kpi.resolved}</p>
        </div>
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-red-700 uppercase tracking-wide flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5" /> Urgent / High
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{kpi.urgentHigh}</p>
        </div>
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide flex items-center gap-1.5">
            <LifeBuoy className="w-3.5 h-3.5" /> Total Tickets
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{kpi.total}</p>
        </div>
      </div>

      {/* Filters & Search Bar */}
      <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: `All (${kpi.total})` },
              { id: 'open', label: `Open (${kpi.open})` },
              { id: 'in_progress', label: `In Progress (${kpi.inProgress})` },
              { id: 'overdue', label: `Overdue 48h+ (${kpi.overdue})` },
              { id: 'resolved', label: `Resolved (${kpi.resolved})` },
              { id: 'rejected', label: `Rejected (${kpi.rejected})` },
            ] as { id: FilterStatusTab; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusTab(tab.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                statusTab === tab.id
                  ? tab.id === 'overdue'
                    ? 'bg-red-700 text-white'
                    : 'bg-[#14382C] text-white'
                  : tab.id === 'overdue' && kpi.overdue > 0
                  ? 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                  : 'bg-[#F4F8F5] text-[#3D6052] hover:bg-[#E4EFE8]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="relative md:col-span-6">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search ticket code, title, location, description, or non-anonymous reporter..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as FilterCategory)}
              className="w-full px-3 py-2 text-xs bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
            >
              <option value="all">All Categories</option>
              {(Object.keys(CATEGORY_LABELS) as ComplaintCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as FilterPriority)}
              className="w-full px-3 py-2 text-xs bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
            >
              <option value="all">All Priorities</option>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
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

      {/* Tickets List */}
      <div className="bg-white rounded-2xl border border-[#DCE8E0] shadow-xs overflow-hidden">
        {loading ? (
          <div className="py-12 text-center text-xs text-slate-400">Loading campus complaint tickets...</div>
        ) : filteredComplaints.length === 0 ? (
          <div className="py-12 text-center space-y-2 px-4">
            <LifeBuoy className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-xs font-semibold text-slate-600">No complaints match your filters</p>
            <p className="text-[11px] text-slate-400">
              Try clearing search terms or switching category/status filters.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredComplaints.map((ticket) => {
              const statusInfo = STATUS_META[ticket.status] || STATUS_META.open;
              const priorityInfo = PRIORITY_META[ticket.priority] || PRIORITY_META.medium;
              const isAnon = Boolean(ticket.isAnonymous);
              const isOverdue = isComplaintOverdue48h(ticket);

              return (
                <div
                  key={ticket.id}
                  className={`p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors ${
                    isOverdue
                      ? 'border-l-4 border-l-red-500 bg-red-50/25 hover:bg-red-50/40'
                      : 'hover:bg-slate-50/70'
                  }`}
                >
                  <div className="space-y-2 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-slate-900 text-white">
                        {ticket.ticketCode || ticket.id}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                        <Tag className="w-3 h-3" />
                        {CATEGORY_LABELS[ticket.category] || 'Other'}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${priorityInfo.cls}`}
                      >
                        {priorityInfo.label}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${statusInfo.cls}`}
                      >
                        {statusInfo.label}
                      </span>
                      {isOverdue && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-800 border border-red-300">
                          <AlertTriangle className="w-3 h-3" />
                          Overdue (48h+)
                        </span>
                      )}
                      {(ticket.reopenCount || 0) > 0 && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-900 border border-amber-200">
                          <RotateCcw className="w-3 h-3" />
                          Reopened ({ticket.reopenCount}x)
                        </span>
                      )}
                      {typeof ticket.studentRating === 'number' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                          <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
                          {ticket.studentRating}/5
                        </span>
                      )}
                      {isAnon && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-purple-50 text-purple-700 border border-purple-200">
                          <EyeOff className="w-3 h-3" />
                          Anonymous Submission
                        </span>
                      )}
                      {ticket.evidenceUrl && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <ImageIcon className="w-3 h-3" />
                          Photo Attached
                        </span>
                      )}
                    </div>

                    <div>
                      <h3 className="text-sm font-bold text-[#14382C]">{ticket.title}</h3>
                      <p className="text-xs text-slate-600 line-clamp-2 mt-0.5">{ticket.description}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                      <span className="inline-flex items-center gap-1 text-slate-700 font-medium">
                        <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                        {ticket.location}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <User className="w-3.5 h-3.5 text-slate-400" />
                        {isAnon
                          ? 'Anonymous Student'
                          : `${ticket.studentName} (${ticket.usn}) • ${ticket.departmentCode}`}
                      </span>
                      <span>Logged {formatDateTime(ticket.createdAt)}</span>
                    </div>

                    {ticket.resolutionRemarks && (
                      <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-1.5">
                        <strong className="text-slate-800">Resolution Remarks:</strong> {ticket.resolutionRemarks}
                      </p>
                    )}
                  </div>

                  <div className="shrink-0 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openTicketModal(ticket)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#14382C] text-white hover:bg-[#1B4D3D] transition-colors shadow-xs"
                    >
                      <ClipboardCheck className="w-3.5 h-3.5" />
                      Review &amp; Update
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Ticket Review & Resolution Modal */}
      {reviewingTicket && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!isUpdating) setReviewingTicket(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-[#DCE8E0] shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="bg-[#14382C] text-white px-6 py-4 flex items-center justify-between">
              <div className="space-y-0.5">
                <p className="text-[11px] uppercase tracking-wider text-emerald-200 font-semibold font-mono">
                  Ticket {reviewingTicket.ticketCode || reviewingTicket.id}
                </p>
                <h2 className="text-base font-bold leading-tight">{reviewingTicket.title}</h2>
              </div>
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => setReviewingTicket(null)}
                aria-label="Close complaint modal"
                className="p-1.5 rounded-lg text-emerald-100 hover:bg-emerald-900 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveStatusUpdate} className="p-6 overflow-y-auto space-y-5 text-xs">
              {reviewingTicket.category === 'ragging_safety' && (
                <div className="bg-red-50 border-2 border-red-300 rounded-xl p-4 flex items-start gap-3 text-red-950 shadow-xs">
                  <ShieldAlert className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-extrabold text-red-900 uppercase tracking-wide text-[11px]">
                      Confidential Anti-Ragging &amp; Campus Safety Escalation
                    </p>
                    <p className="text-[11px] text-red-800 leading-relaxed">
                      Handle this submission with strict confidentiality. Coordinate immediately with the Anti-Ragging Committee / Chief Warden and avoid disclosing reporter identity.
                    </p>
                  </div>
                </div>
              )}

              {isComplaintOverdue48h(reviewingTicket) && (
                <div className="bg-amber-50 border border-amber-300 rounded-xl p-3 flex items-center gap-2.5 text-amber-900 font-semibold">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                  <span>This complaint has exceeded the 48-hour SLA target and requires priority resolution.</span>
                </div>
              )}

              {(reviewingTicket.reopenCount || 0) > 0 && (
                <div className="bg-amber-50/80 border border-amber-200 rounded-xl p-3 text-amber-950 space-y-0.5">
                  <p className="font-bold">
                    Student Reopened Ticket ({reviewingTicket.reopenCount}/2)
                  </p>
                  {reviewingTicket.reopenReason && (
                    <p className="text-[11px] text-amber-900">Reason: {reviewingTicket.reopenReason}</p>
                  )}
                </div>
              )}

              {actionError && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-3 flex items-start gap-2 text-red-800">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{actionError}</span>
                </div>
              )}

              {/* Metadata & Identity Grid (Anonymous Privacy Enforced) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200/80 space-y-1.5">
                  <p className="font-bold text-[#14382C] flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                    Issue Classification &amp; Location
                  </p>
                  <p className="text-slate-700">
                    <span className="text-slate-400">Category:</span>{' '}
                    {CATEGORY_LABELS[reviewingTicket.category] || 'Other'}
                  </p>
                  <p className="text-slate-700">
                    <span className="text-slate-400">Priority:</span>{' '}
                    {PRIORITY_META[reviewingTicket.priority]?.label || reviewingTicket.priority}
                  </p>
                  <p className="text-slate-700">
                    <span className="text-slate-400">Location:</span> {reviewingTicket.location}
                  </p>
                  <p className="text-slate-700">
                    <span className="text-slate-400">Submitted:</span>{' '}
                    {formatDateTime(reviewingTicket.createdAt)}
                  </p>
                </div>

                <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200/80 space-y-1.5">
                  <p className="font-bold text-[#14382C] flex items-center gap-1.5">
                    {reviewingTicket.isAnonymous ? (
                      <EyeOff className="w-3.5 h-3.5 text-purple-700" />
                    ) : (
                      <User className="w-3.5 h-3.5 text-emerald-700" />
                    )}
                    Reporter Identity
                  </p>
                  {reviewingTicket.isAnonymous ? (
                    <div className="space-y-1.5">
                      <p className="font-bold text-slate-900">Anonymous Student</p>
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-purple-50 text-purple-700 border border-purple-200">
                        <EyeOff className="w-3 h-3" />
                        Anonymous Submission
                      </span>
                      <p className="text-[11px] text-slate-500">
                        Reporter identity, USN, phone, and department are masked to preserve privacy.
                      </p>
                    </div>
                  ) : (
                    <>
                      <p className="text-slate-700">
                        <span className="text-slate-400">Name:</span> {reviewingTicket.studentName}
                      </p>
                      <p className="text-slate-700 font-mono">
                        <span className="text-slate-400 font-sans">USN:</span> {reviewingTicket.usn}
                      </p>
                      <p className="text-slate-700">
                        <span className="text-slate-400">Department:</span>{' '}
                        {reviewingTicket.departmentCode}
                      </p>
                      <p className="text-slate-700 flex items-center gap-1">
                        <Phone className="w-3 h-3 text-slate-400" />
                        {reviewingTicket.studentPhone}
                      </p>
                    </>
                  )}
                </div>
              </div>

              {/* Description */}
              <div className="bg-[#F4F8F5] rounded-xl p-4 border border-[#DCE8E0] space-y-2">
                <p className="font-bold text-[#14382C]">Detailed Problem Description</p>
                <p className="text-slate-700 leading-relaxed whitespace-pre-line">
                  {reviewingTicket.description}
                </p>
              </div>

              {/* Photo Evidence Thumbnail */}
              {reviewingTicket.evidenceUrl && (
                <div className="space-y-1.5">
                  <p className="font-bold text-slate-700">Attached Photo Evidence</p>
                  <button
                    type="button"
                    onClick={() => setLightboxImageUrl(reviewingTicket.evidenceUrl || null)}
                    className="inline-flex items-center gap-3 p-2 pr-4 rounded-xl border border-slate-200 bg-slate-50 hover:border-emerald-400 transition-colors"
                  >
                    <img
                      src={reviewingTicket.evidenceUrl}
                      alt="Complaint photo proof"
                      loading="lazy"
                      decoding="async"
                      className="w-20 h-20 rounded-lg object-cover border border-slate-200"
                    />
                    <span className="text-xs font-semibold text-emerald-800">
                      Click to inspect full image
                    </span>
                  </button>
                </div>
              )}

              {/* Previous Handler Metadata */}
              {(reviewingTicket.handledByName || reviewingTicket.resolvedAt) && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-[11px] text-slate-600 space-y-0.5">
                  <p>
                    <strong className="text-slate-800">Last Updated By:</strong>{' '}
                    {reviewingTicket.handledByName || 'Campus Staff'}
                  </p>
                  {reviewingTicket.resolvedAt && (
                    <p>
                      <strong className="text-slate-800">Resolved/Closed At:</strong>{' '}
                      {formatDateTime(reviewingTicket.resolvedAt)}
                    </p>
                  )}
                </div>
              )}

              {/* Status Update Controls */}
              <div className="space-y-3 border-t border-slate-200 pt-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-2">
                    Update Ticket Status
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'in_progress', label: 'In Progress', icon: Clock },
                        { id: 'resolved', label: 'Resolved', icon: CheckCircle2 },
                        { id: 'rejected', label: 'Rejected', icon: XCircle },
                      ] as {
                        id: ComplaintStatus;
                        label: string;
                        icon: React.ComponentType<{ className?: string }>;
                      }[]
                    ).map((opt) => {
                      const Icon = opt.icon;
                      const selected = targetStatus === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={isUpdating || !canMutateComplaints}
                          onClick={() => setTargetStatus(opt.id)}
                          className={`inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold border transition-all ${
                            selected
                              ? 'bg-[#14382C] text-white border-[#14382C] shadow-xs'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          } disabled:opacity-50`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Resolution / Action Remarks{' '}
                    {targetStatus === 'resolved' || targetStatus === 'rejected' ? (
                      <span className="text-red-500">* (Required)</span>
                    ) : (
                      <span className="text-slate-400 font-normal">(Optional for In Progress)</span>
                    )}
                  </label>
                  <textarea
                    rows={3}
                    value={resolutionRemarks}
                    onChange={(e) => setResolutionRemarks(e.target.value)}
                    disabled={isUpdating || !canMutateComplaints}
                    maxLength={600}
                    placeholder="Record technician assignment, action taken, or rejection justification..."
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 resize-y"
                  />
                </div>
              </div>

              {/* Modal Footer */}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => setReviewingTicket(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUpdating || !canMutateComplaints}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-bold bg-[#14382C] text-white hover:bg-[#1B4D3D] disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-xs"
                >
                  <ClipboardCheck className="w-3.5 h-3.5" />
                  {isUpdating ? 'Updating Ticket...' : 'Update Ticket Status'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Lightbox Photo Preview Modal */}
      {lightboxImageUrl && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLightboxImageUrl(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-3xl w-full bg-white rounded-2xl p-3 shadow-2xl border border-slate-200"
          >
            <button
              type="button"
              onClick={() => setLightboxImageUrl(null)}
              aria-label="Close evidence preview"
              className="absolute top-4 right-4 p-1.5 rounded-full bg-slate-900/80 text-white hover:bg-slate-900"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={lightboxImageUrl}
              alt="Complaint evidence full preview"
              loading="lazy"
              decoding="async"
              className="w-full max-h-[80vh] object-contain rounded-xl bg-slate-100"
            />
          </div>
        </div>
      )}
    </div>
  );
};
