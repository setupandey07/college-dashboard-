import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { matchesSearchTokens, SearchSeedProps } from '../../lib/globalSearch';
import { ModuleSearchInput } from '../common/ModuleSearchInput';
import { SearchEmptyState } from '../common/SearchEmptyState';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  EyeOff,
  ImagePlus,
  LifeBuoy,
  MapPin,
  Phone,
  RotateCcw,
  Send,
  ShieldAlert,
  Star,
  Tag,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { handlePhoneKeyDown, normalizePrefillPhone, sanitizePhoneInput } from '../../lib/phoneValidation';
import {
  MAX_COMPLAINT_EVIDENCE_BYTES,
  validateComplaintFormInput,
} from '../../lib/complaintValidation';
import {
  createCampusComplaint,
  reopenCampusComplaint,
  submitComplaintFeedback,
  subscribeStudentComplaints,
} from '../../services/firestore/complaints';
import { uploadComplaintEvidence } from '../../services/storage';
import { UploadProgressBar } from '../common/UploadProgressBar';
import {
  CampusComplaint,
  ComplaintCategory,
  ComplaintPriority,
  ComplaintStatus,
} from '../../types';

const CATEGORY_OPTIONS: { value: ComplaintCategory; label: string }[] = [
  { value: 'hostel', label: 'Hostel' },
  { value: 'mess', label: 'Mess' },
  { value: 'wifi_it', label: 'Wi-Fi / IT' },
  { value: 'classroom_lab', label: 'Classroom / Lab' },
  { value: 'sanitation', label: 'Sanitation' },
  { value: 'ragging_safety', label: 'Ragging / Safety' },
  { value: 'other', label: 'Other' },
];

const PRIORITY_OPTIONS: { value: ComplaintPriority; label: string; cls: string }[] = [
  { value: 'low', label: 'Low', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  { value: 'medium', label: 'Medium', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  { value: 'high', label: 'High', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  { value: 'urgent', label: 'Urgent', cls: 'bg-red-50 text-red-700 border-red-200' },
];

const STATUS_META: Record<ComplaintStatus, { label: string; cls: string }> = {
  open: { label: 'Open', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  in_progress: { label: 'In Progress', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  resolved: { label: 'Resolved', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  rejected: { label: 'Rejected', cls: 'bg-red-50 text-red-700 border-red-200' },
};

function formatCategoryLabel(cat: ComplaintCategory): string {
  return CATEGORY_OPTIONS.find((c) => c.value === cat)?.label || 'Other';
}

function formatPriorityMeta(priority: ComplaintPriority) {
  return PRIORITY_OPTIONS.find((p) => p.value === priority) || PRIORITY_OPTIONS[1];
}

function formatTimestamp(raw?: string): string {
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

type FilterStatus = 'all' | ComplaintStatus;

export const ComplaintsModule: React.FC<SearchSeedProps> = ({
  initialSearchQuery,
  searchSeedKey,
}) => {
  const { currentUser, firebaseUser, actualRole, isSimulatingRole } = useAuth();
  const studentUid = firebaseUser?.uid || '';
  const isRealStudentSession = actualRole === 'student' && !isSimulatingRole && Boolean(studentUid);

  // Form state
  const [category, setCategory] = useState<ComplaintCategory>('hostel');
  const [priority, setPriority] = useState<ComplaintPriority>('medium');
  const [title, setTitle] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [location, setLocation] = useState<string>('');
  const [studentPhone, setStudentPhone] = useState<string>(() =>
    normalizePrefillPhone(currentUser?.phone)
  );
  const [isAnonymous, setIsAnonymous] = useState<boolean>(false);
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [evidencePreviewUrl, setEvidencePreviewUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [successTicketCode, setSuccessTicketCode] = useState<string | null>(null);

  // Tracker state
  const [complaints, setComplaints] = useState<CampusComplaint[]>([]);
  const [loadingTickets, setLoadingTickets] = useState<boolean>(false);
  const [ticketsError, setTicketsError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<FilterStatus>('all');
  const [trackerSearch, setTrackerSearch] = useState<string>(initialSearchQuery || '');
  const deferredTrackerSearch = useDeferredValue(trackerSearch);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);

  useEffect(() => {
    if (initialSearchQuery && searchSeedKey) {
      setTrackerSearch(initialSearchQuery);
      setStatusFilter('all');
    }
  }, [initialSearchQuery, searchSeedKey]);

  // Student rating & reopen state
  const [ratingDrafts, setRatingDrafts] = useState<Record<string, { rating: number; feedback: string }>>({});
  const [submittingFeedbackId, setSubmittingFeedbackId] = useState<string | null>(null);
  const [reopeningTicketId, setReopeningTicketId] = useState<string | null>(null);
  const [reopenReasonInput, setReopenReasonInput] = useState<string>('');
  const [submittingReopenId, setSubmittingReopenId] = useState<string | null>(null);
  const [trackerNotice, setTrackerNotice] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  useEffect(() => {
    if (!studentPhone && currentUser?.phone) {
      setStudentPhone(normalizePrefillPhone(currentUser.phone));
    }
  }, [currentUser]);

  // Clean up object URL on unmount or replacement
  useEffect(() => {
    return () => {
      if (evidencePreviewUrl) {
        URL.revokeObjectURL(evidencePreviewUrl);
      }
    };
  }, [evidencePreviewUrl]);

  // Real-time ticket subscription
  useEffect(() => {
    if (!isRealStudentSession) {
      setComplaints([]);
      setLoadingTickets(false);
      return;
    }

    setLoadingTickets(true);
    setTicketsError(null);
    const unsub = subscribeStudentComplaints(
      studentUid,
      (list) => {
        setComplaints(list);
        setLoadingTickets(false);
      },
      (err) => {
        setTicketsError(err.message || 'Unable to load complaint tickets right now.');
        setLoadingTickets(false);
      }
    );

    return () => unsub();
  }, [isRealStudentSession, studentUid]);

  // Escape key closes lightbox preview
  useEffect(() => {
    if (!lightboxImageUrl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxImageUrl(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxImageUrl]);

  const statusCounts = useMemo(() => {
    const counts: Record<FilterStatus, number> = {
      all: complaints.length,
      open: 0,
      in_progress: 0,
      resolved: 0,
      rejected: 0,
    };
    for (const c of complaints) {
      counts[c.status] = (counts[c.status] || 0) + 1;
    }
    return counts;
  }, [complaints]);

  const filteredComplaints = useMemo(() => {
    return complaints.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      return matchesSearchTokens(deferredTrackerSearch, [
        c.ticketCode,
        c.title,
        c.description,
        c.location,
        c.category,
        c.priority,
        c.status,
      ]);
    });
  }, [complaints, statusFilter, deferredTrackerSearch]);

  const handleEvidenceChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormError(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!file.type.toLowerCase().startsWith('image/')) {
      setFormError('Optional evidence attachment must be an image file (JPG, PNG, WEBP, etc.).');
      return;
    }
    if (file.size >= MAX_COMPLAINT_EVIDENCE_BYTES) {
      setFormError('Evidence photo must be smaller than 5 MB.');
      return;
    }

    if (evidencePreviewUrl) {
      URL.revokeObjectURL(evidencePreviewUrl);
    }
    setEvidenceFile(file);
    setEvidencePreviewUrl(URL.createObjectURL(file));
  };

  const clearEvidence = () => {
    if (evidencePreviewUrl) {
      URL.revokeObjectURL(evidencePreviewUrl);
    }
    setEvidenceFile(null);
    setEvidencePreviewUrl(null);
  };

  const handleSubmitRating = async (ticketId: string) => {
    setTrackerNotice(null);
    if (!isRealStudentSession) {
      setTrackerNotice({
        type: 'error',
        text: 'Feedback rating is disabled in Admin role-simulation preview mode or non-student sessions.',
      });
      return;
    }
    const draft = ratingDrafts[ticketId];
    if (!draft || draft.rating < 1 || draft.rating > 5) {
      setTrackerNotice({ type: 'error', text: 'Please select a star rating between 1 and 5 first.' });
      return;
    }

    setSubmittingFeedbackId(ticketId);
    try {
      await submitComplaintFeedback(ticketId, {
        studentRating: draft.rating,
        studentFeedback: draft.feedback,
      });
      setRatingDrafts((prev) => {
        const next = { ...prev };
        delete next[ticketId];
        return next;
      });
      setTrackerNotice({ type: 'success', text: 'Thank you! Your resolution rating has been recorded.' });
    } catch (err: any) {
      setTrackerNotice({ type: 'error', text: err?.message || 'Unable to submit rating right now.' });
    } finally {
      setSubmittingFeedbackId(null);
    }
  };

  const handleConfirmReopen = async (ticket: CampusComplaint) => {
    setTrackerNotice(null);
    if (!isRealStudentSession) {
      setTrackerNotice({
        type: 'error',
        text: 'Reopening tickets is disabled in Admin role-simulation preview mode or non-student sessions.',
      });
      return;
    }
    if (!reopenReasonInput.trim()) {
      setTrackerNotice({ type: 'error', text: 'Please provide a reason for reopening this complaint.' });
      return;
    }

    setSubmittingReopenId(ticket.id);
    try {
      await reopenCampusComplaint(ticket.id, {
        reopenReason: reopenReasonInput,
        currentReopenCount: ticket.reopenCount || 0,
      });
      setReopeningTicketId(null);
      setReopenReasonInput('');
      setTrackerNotice({
        type: 'success',
        text: `Ticket ${ticket.ticketCode} has been reopened for staff review.`,
      });
    } catch (err: any) {
      setTrackerNotice({ type: 'error', text: err?.message || 'Failed to reopen complaint ticket.' });
    } finally {
      setSubmittingReopenId(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessTicketCode(null);

    const validationError = validateComplaintFormInput({
      isRealStudentSession,
      title,
      location,
      description,
      studentPhone,
      evidenceFile,
    });
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setIsSubmitting(true);
    setUploadProgress(evidenceFile ? 0 : null);
    try {
      let evidenceUrl: string | undefined;
      if (evidenceFile) {
        evidenceUrl = await uploadComplaintEvidence(studentUid, evidenceFile, setUploadProgress);
      }

      const created = await createCampusComplaint({
        studentUid,
        studentName: currentUser.name,
        usn: currentUser.regId || 'UNASSIGNED',
        departmentCode: currentUser.departmentCode || currentUser.department || 'GEN',
        studentPhone: sanitizePhoneInput(studentPhone),
        category,
        priority,
        title: title.trim(),
        description: description.trim(),
        location: location.trim(),
        isAnonymous,
        ...(evidenceUrl ? { evidenceUrl } : {}),
      });

      setSuccessTicketCode(created.ticketCode);
      setTitle('');
      setDescription('');
      setLocation('');
      setCategory('hostel');
      setPriority('medium');
      setIsAnonymous(false);
      clearEvidence();
    } catch (err: any) {
      setFormError(
        err?.message || 'Unable to submit your complaint ticket right now. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
      setUploadProgress(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl border border-[#DCE8E0] p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
            <LifeBuoy className="w-3.5 h-3.5" />
            Student Campus Helpdesk
          </div>
          <h1 className="text-xl font-bold text-[#14382C] tracking-tight">
            Student Complaints &amp; Campus Problem Helpdesk
          </h1>
          <p className="text-xs text-slate-500 max-w-2xl">
            Report hostel, mess, Wi-Fi/IT, classroom, sanitation, or safety issues directly to campus authorities and track resolution status in real time.
          </p>
        </div>

        <div className="text-xs bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl px-4 py-2.5 text-slate-600 self-start md:self-auto">
          Active Tickets: <strong className="text-[#14382C]">{statusCounts.open + statusCounts.in_progress}</strong>
        </div>
      </div>

      {/* Simulation Mode Guard Banner */}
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
              Raising helpdesk tickets and tracking private student complaints requires signing in directly with an institutional student account.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Raise a Complaint Form */}
        <form
          onSubmit={handleSubmit}
          noValidate
          className="xl:col-span-6 bg-white rounded-2xl border border-[#DCE8E0] p-6 shadow-xs space-y-5"
        >
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-bold text-[#14382C]">Raise a Complaint Ticket</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Provide accurate location details and optional photo proof for faster resolution.
            </p>
          </div>

          {formError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          {successTicketCode && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-start gap-3 text-xs text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold">Complaint Ticket Submitted Successfully</p>
                <p>
                  Your tracking ticket code is{' '}
                  <span className="font-mono font-bold px-2 py-0.5 rounded bg-white border border-emerald-300 text-emerald-800">
                    {successTicketCode}
                  </span>
                  . Track live updates in the My Complaints panel.
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Category <span className="text-red-500">*</span>
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ComplaintCategory)}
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
                Priority Level <span className="text-red-500">*</span>
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as ComplaintPriority)}
                disabled={!isRealStudentSession || isSubmitting}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
              >
                {PRIORITY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Complaint Title <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={!isRealStudentSession || isSubmitting}
              maxLength={120}
              placeholder="Concise summary (e.g., Broken ceiling fan in H3 Room 214)"
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Exact Location <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <MapPin className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  disabled={!isRealStudentSession || isSubmitting}
                  maxLength={120}
                  placeholder="e.g., H3 Room 214, Mess Hall, CSE Lab 2"
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                />
              </div>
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
              Detailed Description <span className="text-red-500">*</span>
            </label>
            <textarea
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={!isRealStudentSession || isSubmitting}
              maxLength={1200}
              placeholder="Describe the issue clearly, when it started, and any immediate impact..."
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 resize-y"
            />
          </div>

          {/* Optional Photo Evidence Upload */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              Optional Photo Evidence <span className="text-slate-400 font-normal">(Image &lt; 5 MB)</span>
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleEvidenceChange}
              className="hidden"
            />

            {evidencePreviewUrl ? (
              <div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src={evidencePreviewUrl}
                    alt="Selected complaint evidence"
                    loading="lazy"
                    decoding="async"
                    className="w-16 h-16 rounded-lg object-cover border border-slate-200 shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 truncate">
                      {evidenceFile?.name || 'Evidence Image'}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {evidenceFile ? `${(evidenceFile.size / 1024).toFixed(0)} KB` : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={clearEvidence}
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
                className="w-full py-3.5 px-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/50 hover:border-emerald-500 hover:bg-emerald-50/20 transition-colors flex items-center justify-center gap-2 text-xs font-semibold text-slate-600 disabled:opacity-50"
              >
                <ImagePlus className="w-4 h-4 text-emerald-700" />
                Attach Optional Photo Proof (PNG, JPG, WebP)
              </button>
            )}
          </div>

          {/* Anonymous Submission Toggle */}
          <label className="flex items-start gap-3 p-3.5 rounded-xl bg-[#F4F8F5] border border-[#DCE8E0] cursor-pointer">
            <input
              type="checkbox"
              checked={isAnonymous}
              onChange={(e) => setIsAnonymous(e.target.checked)}
              disabled={!isRealStudentSession || isSubmitting}
              className="mt-0.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
            />
            <div className="space-y-0.5 text-xs">
              <span className="font-bold text-[#14382C] inline-flex items-center gap-1.5">
                <EyeOff className="w-3.5 h-3.5 text-emerald-700" />
                Submit Anonymously
              </span>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Your name and USN will be hidden from general staff view while still storing your account ID privately so you can track ticket status and resolution updates here.
              </p>
            </div>
          </label>

          {isSubmitting && uploadProgress !== null && (
            <UploadProgressBar progress={uploadProgress} label="Compressing & uploading photo evidence..." />
          )}

          <div className="pt-2 border-t border-slate-100 flex justify-end">
            <button
              type="submit"
              disabled={!isRealStudentSession || isSubmitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold bg-[#14382C] text-white hover:bg-[#1B4D3D] disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-xs"
            >
              <Send className="w-3.5 h-3.5" />
              {isSubmitting ? 'Submitting Ticket...' : 'Submit Complaint Ticket'}
            </button>
          </div>
        </form>

        {/* Right: My Complaints (Live Ticket Tracker) */}
        <div className="xl:col-span-6 bg-white rounded-2xl border border-[#DCE8E0] p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-bold text-[#14382C]">My Complaints (Live Tracker)</h2>
              <p className="text-[11px] text-slate-500">Real-time status &amp; resolution updates on your submitted tickets</p>
            </div>
            <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#E8F5EE] text-[#14382C] self-start sm:self-auto">
              {complaints.length} Total
            </span>
          </div>

          {/* Filter Tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All (${statusCounts.all})` },
                { id: 'open', label: `Open (${statusCounts.open})` },
                { id: 'in_progress', label: `In Progress (${statusCounts.in_progress})` },
                { id: 'resolved', label: `Resolved (${statusCounts.resolved})` },
                { id: 'rejected', label: `Rejected (${statusCounts.rejected})` },
              ] as { id: FilterStatus; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition-colors ${
                  statusFilter === tab.id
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
            placeholder="Search ticket code (CMP-...), title, location, or category..."
          />

          {ticketsError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3 flex items-start gap-2 text-xs text-red-700">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{ticketsError}</span>
            </div>
          )}

          {trackerNotice && (
            <div
              className={`rounded-xl p-3 flex items-center justify-between gap-2 text-xs border ${
                trackerNotice.type === 'error'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              <span>{trackerNotice.text}</span>
              <button
                type="button"
                onClick={() => setTrackerNotice(null)}
                className="font-semibold hover:underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {loadingTickets ? (
            <div className="py-10 text-center text-xs text-slate-400">Loading your complaint tickets...</div>
          ) : filteredComplaints.length === 0 ? (
            trackerSearch.trim() ? (
              <SearchEmptyState
                query={trackerSearch}
                onClear={() => {
                  setTrackerSearch('');
                  setStatusFilter('all');
                }}
                contextLabel="complaints"
              />
            ) : (
            <div className="py-10 text-center space-y-2 border border-dashed border-slate-200 rounded-xl bg-slate-50/50 px-4">
              <LifeBuoy className="w-7 h-7 text-slate-300 mx-auto" />
              <p className="text-xs font-semibold text-slate-600">
                {complaints.length === 0
                  ? 'No complaint tickets raised yet'
                  : 'No tickets match the selected status filter'}
              </p>
              <p className="text-[11px] text-slate-400">
                Submitted complaints appear immediately with their generated CMP tracking code.
              </p>
            </div>
            )
          ) : (
            <div className="space-y-3 max-h-[720px] overflow-y-auto pr-1">
              {filteredComplaints.map((ticket) => {
                const statusInfo = STATUS_META[ticket.status] || STATUS_META.open;
                const priorityInfo = formatPriorityMeta(ticket.priority);

                return (
                  <div
                    key={ticket.id}
                    className="rounded-xl border border-slate-200 p-4 space-y-3 bg-white hover:border-emerald-300 transition-colors"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-slate-900 text-white">
                          {ticket.ticketCode || ticket.id}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                          <Tag className="w-3 h-3" />
                          {formatCategoryLabel(ticket.category)}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${priorityInfo.cls}`}
                        >
                          {priorityInfo.label}
                        </span>
                        {ticket.isAnonymous && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-purple-50 text-purple-700 border border-purple-200">
                            <EyeOff className="w-3 h-3" />
                            Anonymous
                          </span>
                        )}
                      </div>

                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${statusInfo.cls}`}
                      >
                        {ticket.status === 'resolved' && <CheckCircle2 className="w-3 h-3" />}
                        {ticket.status === 'rejected' && <XCircle className="w-3 h-3" />}
                        {(ticket.status === 'open' || ticket.status === 'in_progress') && (
                          <Clock className="w-3 h-3" />
                        )}
                        {statusInfo.label}
                      </span>
                    </div>

                    <div>
                      <h3 className="text-sm font-bold text-slate-900">{ticket.title}</h3>
                      <p className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                        <MapPin className="w-3 h-3 text-emerald-700 shrink-0" />
                        {ticket.location} • Submitted {formatTimestamp(ticket.createdAt)}
                      </p>
                      <p className="text-xs text-slate-700 mt-2 leading-relaxed whitespace-pre-line">
                        {ticket.description}
                      </p>
                    </div>

                    {ticket.evidenceUrl && (
                      <div>
                        <button
                          type="button"
                          onClick={() => setLightboxImageUrl(ticket.evidenceUrl || null)}
                          className="group relative inline-flex items-center gap-2 p-1.5 pr-3 rounded-xl border border-slate-200 bg-slate-50 hover:border-emerald-400 transition-colors"
                        >
                          <img
                            src={ticket.evidenceUrl}
                            alt="Complaint evidence thumbnail"
                            loading="lazy"
                            decoding="async"
                            className="w-12 h-12 rounded-lg object-cover"
                          />
                          <span className="text-[11px] font-semibold text-slate-600 group-hover:text-emerald-800">
                            View Attached Photo
                          </span>
                        </button>
                      </div>
                    )}

                    {(ticket.resolutionRemarks || ticket.handledByName || ticket.resolvedAt) && (
                      <div className="bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl p-3 text-[11px] space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[#14382C] font-bold">
                          <span>
                            Handled By: {ticket.handledByName || 'Campus Staff'}
                            {ticket.assignedToRole ? ` (${ticket.assignedToRole.toUpperCase()})` : ''}
                          </span>
                          {ticket.resolvedAt && (
                            <span className="font-normal text-slate-500">
                              {formatTimestamp(ticket.resolvedAt)}
                            </span>
                          )}
                        </div>
                    {ticket.resolutionRemarks && (
                          <p className="text-slate-700 leading-relaxed">
                            <span className="font-semibold">Remarks: </span>
                            {ticket.resolutionRemarks}
                          </p>
                        )}
                      </div>
                    )}

                    {(ticket.reopenCount || 0) > 0 && (
                      <div className="bg-amber-50/70 border border-amber-200 rounded-xl px-3 py-2 text-[11px] text-amber-900 space-y-0.5">
                        <p className="font-bold">
                          Reopened ({ticket.reopenCount}/2)
                        </p>
                        {ticket.reopenReason && (
                          <p className="text-amber-800">Reason: {ticket.reopenReason}</p>
                        )}
                      </div>
                    )}

                    {/* Student Satisfaction Rating & Reopen Actions */}
                    {(ticket.status === 'resolved' || ticket.status === 'rejected') && (
                      <div className="pt-2 border-t border-slate-100 space-y-3">
                        {ticket.status === 'resolved' && (
                          typeof ticket.studentRating === 'number' ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-50/60 border border-amber-200 rounded-xl px-3 py-2 text-[11px]">
                              <div className="flex items-center gap-1.5 font-bold text-amber-900">
                                <span className="flex items-center gap-0.5 text-amber-500">
                                  {[1, 2, 3, 4, 5].map((n) => (
                                    <Star
                                      key={n}
                                      className={`w-3.5 h-3.5 ${
                                        n <= (ticket.studentRating || 0) ? 'fill-amber-400 text-amber-500' : 'text-slate-300'
                                      }`}
                                    />
                                  ))}
                                </span>
                                <span>Your Rating: {ticket.studentRating}/5</span>
                              </div>
                              {ticket.studentFeedback && (
                                <span className="text-slate-600 italic">“{ticket.studentFeedback}”</span>
                              )}
                            </div>
                          ) : isRealStudentSession ? (
                            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[11px] font-bold text-slate-700">
                                  Rate Resolution (1–5 ★)
                                </span>
                                <div className="flex items-center gap-1">
                                  {[1, 2, 3, 4, 5].map((starVal) => {
                                    const activeRating = ratingDrafts[ticket.id]?.rating || 0;
                                    const isSelected = starVal <= activeRating;
                                    return (
                                      <button
                                        key={starVal}
                                        type="button"
                                        aria-label={`Rate ${starVal} stars`}
                                        disabled={submittingFeedbackId === ticket.id}
                                        onClick={() =>
                                          setRatingDrafts((prev) => ({
                                            ...prev,
                                            [ticket.id]: {
                                              rating: starVal,
                                              feedback: prev[ticket.id]?.feedback || '',
                                            },
                                          }))
                                        }
                                        className="p-0.5 hover:scale-110 transition-transform"
                                      >
                                        <Star
                                          className={`w-4 h-4 ${
                                            isSelected ? 'fill-amber-400 text-amber-500' : 'text-slate-300 hover:text-amber-400'
                                          }`}
                                        />
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>

                              {(ratingDrafts[ticket.id]?.rating || 0) > 0 && (
                                <div className="flex flex-col sm:flex-row gap-2">
                                  <input
                                    type="text"
                                    value={ratingDrafts[ticket.id]?.feedback || ''}
                                    onChange={(e) =>
                                      setRatingDrafts((prev) => ({
                                        ...prev,
                                        [ticket.id]: {
                                          rating: prev[ticket.id]?.rating || 5,
                                          feedback: e.target.value,
                                        },
                                      }))
                                    }
                                    placeholder="Optional feedback comment..."
                                    maxLength={300}
                                    className="flex-1 px-2.5 py-1.5 text-[11px] bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                                  />
                                  <button
                                    type="button"
                                    disabled={submittingFeedbackId === ticket.id}
                                    onClick={() => handleSubmitRating(ticket.id)}
                                    className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-[#14382C] text-white hover:bg-[#1B4D3D] disabled:opacity-50"
                                  >
                                    {submittingFeedbackId === ticket.id ? 'Saving...' : 'Submit Rating'}
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : null
                        )}

                        {/* Reopen Issue Action */}
                        {isRealStudentSession && (
                          <div>
                            {(ticket.reopenCount || 0) >= 2 ? (
                              <span className="text-[11px] text-slate-400 italic">
                                Maximum reopen limit (2/2) reached for this ticket.
                              </span>
                            ) : reopeningTicketId === ticket.id ? (
                              <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 space-y-2">
                                <label className="block text-[11px] font-bold text-amber-950">
                                  Reason for Reopening ({2 - (ticket.reopenCount || 0)} reopen(s) remaining)
                                </label>
                                <textarea
                                  rows={2}
                                  value={reopenReasonInput}
                                  onChange={(e) => setReopenReasonInput(e.target.value)}
                                  placeholder="Explain why the issue persists or needs further review..."
                                  maxLength={400}
                                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-amber-300 rounded-lg focus:outline-none focus:border-amber-600 resize-none"
                                />
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    disabled={submittingReopenId === ticket.id}
                                    onClick={() => {
                                      setReopeningTicketId(null);
                                      setReopenReasonInput('');
                                    }}
                                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-600 hover:bg-white"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={submittingReopenId === ticket.id}
                                    onClick={() => handleConfirmReopen(ticket)}
                                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-[11px] font-bold bg-amber-700 text-white hover:bg-amber-800 disabled:opacity-50"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    {submittingReopenId === ticket.id ? 'Reopening...' : 'Confirm Reopen'}
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReopeningTicketId(ticket.id);
                                    setReopenReasonInput('');
                                    setTrackerNotice(null);
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 transition-colors"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Reopen Issue
                                </button>
                              </div>
                            )}
                          </div>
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

      {/* Lightbox Image Preview Modal */}
      {lightboxImageUrl && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-4"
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
              alt="Complaint evidence preview"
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
