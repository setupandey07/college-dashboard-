import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSignature,
  Mail,
  MapPin,
  Phone,
  Plane,
  Search,
  ShieldAlert,
  ShieldCheck,
  Ticket,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  approveOutingRequest,
  generateOutingPassCode,
  rejectOutingRequest,
  subscribeAllOutings,
} from '../../services/firestore/outings';
import { OutingRequest, OutingStatus } from '../../types';
import { OutingGatePassCard } from '../outing/OutingGatePassCard';
import { GateMovementBadge } from '../outing/GateMovementBadge';
import { SignaturePad } from '../outing/SignaturePad';

export type OutingFilterTab = 'pending' | 'approved' | 'rejected' | 'all';

const STATUS_BADGES: Record<OutingStatus, { label: string; cls: string }> = {
  pending: { label: 'Pending', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  approved: { label: 'Approved', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  rejected: { label: 'Rejected', cls: 'bg-red-50 text-red-700 border-red-200' },
};

function formatDateTimeDisplay(raw?: string): string {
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

export interface CaretakerOutingPanelProps {
  initialFilter?: OutingFilterTab;
  showHeader?: boolean;
}

export const CaretakerOutingPanel: React.FC<CaretakerOutingPanelProps> = ({
  initialFilter = 'pending',
  showHeader = true,
}) => {
  const {
    currentUser,
    firebaseUser,
    actualRole,
    isSimulatingRole,
    updateCurrentUserProfile,
  } = useAuth();
  const caretakerUid = firebaseUser?.uid || '';
  const canReadQueue = actualRole === 'caretaker' || actualRole === 'admin';
  const canSignAndMutate = (actualRole === 'caretaker' || actualRole === 'admin') && !isSimulatingRole && Boolean(caretakerUid);
  const sigStorageKey = `academiccore:caretaker-signature:${caretakerUid || currentUser?.id || 'default'}`;

  const [localSavedSig, setLocalSavedSig] = useState<string | null>(() => {
    try {
      return typeof window !== 'undefined' ? window.localStorage.getItem(sigStorageKey) : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      const stored = typeof window !== 'undefined' ? window.localStorage.getItem(sigStorageKey) : null;
      setLocalSavedSig(stored || null);
    } catch {
      setLocalSavedSig(null);
    }
  }, [sigStorageKey]);

  const savedSignature = (currentUser?.savedSignatureDataUrl || localSavedSig || '').trim() || null;

  const persistSavedSignature = async (dataUrl: string | null) => {
    try {
      if (typeof window !== 'undefined') {
        if (dataUrl) {
          window.localStorage.setItem(sigStorageKey, dataUrl);
        } else {
          window.localStorage.removeItem(sigStorageKey);
        }
      }
    } catch {
      // Ignore storage quota / private mode failures
    }
    setLocalSavedSig(dataUrl);

    if (canSignAndMutate) {
      try {
        await updateCurrentUserProfile({ savedSignatureDataUrl: dataUrl || '' });
      } catch {
        // Fallback already persisted in localStorage
      }
    }
  };

  const [outings, setOutings] = useState<OutingRequest[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<OutingFilterTab>(initialFilter);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const deferredSearchQuery = useDeferredValue(searchQuery);

  // Review drawer/modal state
  const [reviewingOuting, setReviewingOuting] = useState<OutingRequest | null>(null);
  const [parentVerified, setParentVerified] = useState<boolean>(false);
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(null);
  const [usingSavedSignature, setUsingSavedSignature] = useState<boolean>(false);
  const [saveSignatureForFuture, setSaveSignatureForFuture] = useState<boolean>(false);
  const [caretakerRemarks, setCaretakerRemarks] = useState<string>('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);

  // Gate pass viewer state
  const [selectedPass, setSelectedPass] = useState<OutingRequest | null>(null);

  useEffect(() => {
    if (!canReadQueue) {
      setOutings([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    const unsub = subscribeAllOutings(
      (list) => {
        setOutings(list);
        setLoading(false);
      },
      (err) => {
        setLoadError(err.message || 'Unable to load non-local outing queue.');
        setLoading(false);
      }
    );

    return () => unsub();
  }, [canReadQueue]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedPass) setSelectedPass(null);
        else if (reviewingOuting && !isProcessing) setReviewingOuting(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedPass, reviewingOuting, isProcessing]);

  const counts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    for (const item of outings) {
      if (item.status === 'pending') pending += 1;
      else if (item.status === 'approved') approved += 1;
      else if (item.status === 'rejected') rejected += 1;
    }
    return {
      pending,
      approved,
      rejected,
      total: outings.length,
    };
  }, [outings]);

  const filteredOutings = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    return outings.filter((item) => {
      if (filterTab !== 'all' && item.status !== filterTab) return false;
      if (!q) return true;
      return (
        item.studentName.toLowerCase().includes(q) ||
        item.usn.toLowerCase().includes(q) ||
        item.hostelBlock.toLowerCase().includes(q) ||
        item.destinationCity.toLowerCase().includes(q)
      );
    });
  }, [outings, filterTab, deferredSearchQuery]);

  const openReviewModal = (outing: OutingRequest) => {
    setReviewingOuting(outing);
    setParentVerified(false);
    setSignatureDataUrl(null);
    setUsingSavedSignature(false);
    setSaveSignatureForFuture(false);
    setCaretakerRemarks('');
    setActionError(null);
  };

  const handleUseSavedSignature = () => {
    if (!savedSignature || !canSignAndMutate) return;
    setUsingSavedSignature(true);
    setSignatureDataUrl(savedSignature);
    setSaveSignatureForFuture(false);
    setActionError(null);
  };

  const handleClearSavedSignature = async () => {
    await persistSavedSignature(null);
    if (usingSavedSignature) {
      setUsingSavedSignature(false);
      setSignatureDataUrl(null);
    }
  };

  const handleApproveAndSign = async () => {
    if (!reviewingOuting) return;
    setActionError(null);

    if (!canSignAndMutate) {
      setActionError(
        'Digital signature approval is blocked in Admin role-simulation preview mode. Sign in with a Caretaker account to sign passes.'
      );
      return;
    }

    if (!parentVerified) {
      setActionError('Please confirm that you have verified parent/guardian consent before approving.');
      return;
    }

    if (!signatureDataUrl) {
      setActionError('Please provide your digital signature (Type, Draw, Upload, or Use Saved) before approving.');
      return;
    }

    const targetOuting = reviewingOuting;
    const prevSnapshot = outings;
    const passCode = generateOutingPassCode();
    const verifiedAt = new Date().toISOString();

    // Optimistic UI update + immediate modal close
    setOutings((prev) =>
      prev.map((item) =>
        item.id === targetOuting.id
          ? {
              ...item,
              status: 'approved',
              passCode,
              caretakerUid,
              caretakerName: currentUser?.name || 'Hostel Caretaker',
              caretakerSignatureDataUrl: signatureDataUrl,
              caretakerRemarks: caretakerRemarks.trim(),
              parentVerifiedByCaretaker: true,
              verifiedAt,
              updatedAt: verifiedAt
            }
          : item
      )
    );
    setReviewingOuting(null);
    setActionSuccess(`Gate pass ${passCode} approved and signed for ${targetOuting.studentName}.`);

    setIsProcessing(true);
    try {
      await Promise.all([
        approveOutingRequest(targetOuting.id, {
          passCode,
          caretakerUid,
          caretakerName: currentUser?.name || 'Hostel Caretaker',
          caretakerSignatureDataUrl: signatureDataUrl,
          caretakerRemarks: caretakerRemarks.trim(),
          parentVerifiedByCaretaker: true,
          verifiedAt,
        }),
        saveSignatureForFuture && !usingSavedSignature
          ? persistSavedSignature(signatureDataUrl)
          : Promise.resolve()
      ]);
    } catch (err: any) {
      setOutings(prevSnapshot);
      setActionSuccess(null);
      setActionError(err?.message || 'Failed to approve and sign outing request. Changes were rolled back.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReject = async () => {
    if (!reviewingOuting) return;
    setActionError(null);

    if (!canSignAndMutate) {
      setActionError(
        'Rejection writes are blocked in Admin role-simulation preview mode. Sign in with a Caretaker account to act on requests.'
      );
      return;
    }

    if (!caretakerRemarks.trim()) {
      setActionError('Please enter a rejection reason in Caretaker Remarks before rejecting.');
      return;
    }

    const targetOuting = reviewingOuting;
    const prevSnapshot = outings;
    const nowIso = new Date().toISOString();

    setOutings((prev) =>
      prev.map((item) =>
        item.id === targetOuting.id
          ? {
              ...item,
              status: 'rejected',
              caretakerUid,
              caretakerName: currentUser?.name || 'Hostel Caretaker',
              caretakerRemarks: caretakerRemarks.trim(),
              parentVerifiedByCaretaker: parentVerified,
              updatedAt: nowIso
            }
          : item
      )
    );
    setReviewingOuting(null);
    setActionSuccess(`Outing request for ${targetOuting.studentName} marked as rejected.`);

    setIsProcessing(true);
    try {
      await rejectOutingRequest(targetOuting.id, {
        caretakerUid,
        caretakerName: currentUser?.name || 'Hostel Caretaker',
        caretakerRemarks: caretakerRemarks.trim(),
        parentVerifiedByCaretaker: parentVerified,
      });
    } catch (err: any) {
      setOutings(prevSnapshot);
      setActionSuccess(null);
      setActionError(err?.message || 'Failed to reject outing request. Changes were rolled back.');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      {showHeader && (
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-6 shadow-xs flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
              <ClipboardCheck className="w-3.5 h-3.5" />
              Hostel Caretaker Verification Registry
            </div>
            <h1 className="text-xl font-bold text-[#14382C] tracking-tight">
              Non-Local Outing Approvals & Online Signatures
            </h1>
            <p className="text-xs text-slate-500">
              Verify parent consent, review travel schedules, and digitally sign outstation hostel gate passes.
            </p>
          </div>
          <div className="text-xs text-slate-500 bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl px-4 py-2.5">
            Active Officer: <strong className="text-[#14382C]">{currentUser?.name || 'Hostel Caretaker'}</strong>
          </div>
        </div>
      )}

      {isSimulatingRole && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 text-xs text-amber-900 shadow-xs">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">Admin Role-Simulation Preview Mode</p>
            <p className="text-amber-800">
              You can inspect the Caretaker approval queue and signature workflow safely. Database approvals and rejections are locked while simulating roles.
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

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-amber-700 uppercase tracking-wide flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" /> Pending
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{counts.pending}</p>
        </div>
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-emerald-700 uppercase tracking-wide flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" /> Approved
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{counts.approved}</p>
        </div>
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-red-700 uppercase tracking-wide flex items-center gap-1.5">
            <XCircle className="w-3.5 h-3.5" /> Rejected
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{counts.rejected}</p>
        </div>
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide flex items-center gap-1.5">
            <Plane className="w-3.5 h-3.5" /> Total
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{counts.total}</p>
        </div>
      </div>

      {/* Filters & Search Bar */}
      <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'pending', label: `Pending (${counts.pending})` },
              { id: 'approved', label: `Approved (${counts.approved})` },
              { id: 'rejected', label: `Rejected (${counts.rejected})` },
              { id: 'all', label: `All (${counts.total})` },
            ] as { id: OutingFilterTab; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterTab(tab.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                filterTab === tab.id
                  ? 'bg-[#14382C] text-white'
                  : 'bg-[#F4F8F5] text-[#3D6052] hover:bg-[#E4EFE8]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-80">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search Student, USN, Hostel Block, Destination..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
          />
        </div>
      </div>

      {loadError && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-2.5 text-xs text-red-800">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Outing Request Queue List */}
      <div className="bg-white rounded-2xl border border-[#DCE8E0] shadow-xs overflow-hidden">
        {loading ? (
          <div className="py-12 text-center text-xs text-slate-400">Loading outing applications...</div>
        ) : filteredOutings.length === 0 ? (
          <div className="py-12 text-center space-y-2 px-4">
            <Plane className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-xs font-semibold text-slate-600">No outing requests match this filter</p>
            <p className="text-[11px] text-slate-400">
              Try switching status tabs or clearing your search query.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredOutings.map((item) => {
              const badge = STATUS_BADGES[item.status] || STATUS_BADGES.pending;
              return (
                <div
                  key={item.id}
                  className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="space-y-1.5 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[#14382C]">{item.studentName}</span>
                      <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                        {item.usn}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {item.departmentCode} (Sem {item.semester})
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      <GateMovementBadge outing={item} />
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                        <Building2 className="w-3.5 h-3.5 text-emerald-700" />
                        {item.hostelBlock} — Room {item.roomNumber}
                      </span>
                      <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                        <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                        {item.destinationCity}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                        <CalendarClock className="w-3.5 h-3.5" />
                        {formatDateTimeDisplay(item.departureDateTime)} →{' '}
                        {formatDateTimeDisplay(item.expectedReturnDateTime)}
                      </span>
                    </div>

                    <p className="text-[11px] text-slate-500">
                      Purpose: <span className="text-slate-700 font-medium">{item.reason}</span> • Parent:{' '}
                      <span className="text-slate-700 font-medium">
                        {item.parentName} ({item.parentPhone})
                      </span>
                    </p>

                    {item.caretakerRemarks && (
                      <p className="text-[11px] text-slate-500">
                        Remarks: <span className="text-slate-700">{item.caretakerRemarks}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {item.status === 'pending' && (
                      <button
                        type="button"
                        onClick={() => openReviewModal(item)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#14382C] text-white hover:bg-[#1B4D3D] transition-colors shadow-xs"
                      >
                        <FileSignature className="w-3.5 h-3.5" />
                        Review & Sign
                      </button>
                    )}

                    {item.status === 'approved' && (
                      <>
                        {item.passCode && (
                          <span className="font-mono text-xs font-bold px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
                            {item.passCode}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedPass(item)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-700 text-white hover:bg-emerald-800 transition-colors"
                        >
                          <Ticket className="w-3.5 h-3.5" />
                          View Gate Pass
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Review & Digital Signature Modal */}
      {reviewingOuting && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!isProcessing) setReviewingOuting(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-[#DCE8E0] shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="bg-[#14382C] text-white px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-emerald-300" />
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-emerald-200 font-semibold">
                    Non-Local Gate Pass Review
                  </p>
                  <h2 className="text-base font-bold leading-tight">
                    {reviewingOuting.studentName} ({reviewingOuting.usn})
                  </h2>
                </div>
              </div>
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => setReviewingOuting(null)}
                className="p-1.5 rounded-lg text-emerald-100 hover:bg-emerald-900 transition-colors"
                aria-label="Close review modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="p-6 overflow-y-auto space-y-5 text-xs">
              {actionError && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-3 flex items-start gap-2 text-red-800">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{actionError}</span>
                </div>
              )}

              {/* Student & Hostel Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200/80 space-y-1.5">
                  <p className="font-bold text-[#14382C] flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-emerald-700" />
                    Student & Hostel Profile
                  </p>
                  <p className="text-slate-700">
                    <span className="text-slate-400">Dept / Sem:</span> {reviewingOuting.departmentCode} • Sem{' '}
                    {reviewingOuting.semester}
                  </p>
                  <p className="text-slate-700">
                    <span className="text-slate-400">Hostel:</span> {reviewingOuting.hostelBlock} — Room{' '}
                    {reviewingOuting.roomNumber}
                  </p>
                  <p className="text-slate-700 flex items-center gap-1">
                    <Phone className="w-3 h-3 text-slate-400" />
                    {reviewingOuting.studentPhone}
                  </p>
                  <p className="text-slate-700 flex items-center gap-1 break-all">
                    <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                    {reviewingOuting.studentEmail}
                  </p>
                </div>

                <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200/80 space-y-1.5">
                  <p className="font-bold text-[#14382C] flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-emerald-700" />
                    Parent / Guardian Verification
                  </p>
                  <p className="text-slate-700">
                    <span className="text-slate-400">Name:</span> {reviewingOuting.parentName}
                  </p>
                  <p className="text-slate-700 font-mono">
                    <span className="text-slate-400 font-sans">Phone:</span> {reviewingOuting.parentPhone}
                  </p>
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                      reviewingOuting.parentInformedConfirmed
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-red-50 text-red-700 border-red-200'
                    }`}
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    {reviewingOuting.parentInformedConfirmed
                      ? 'Student Confirmed Parent Informed'
                      : 'Parent Confirmation Missing'}
                  </span>
                </div>
              </div>

              {/* Outstation Trip Details */}
              <div className="bg-[#F4F8F5] rounded-xl p-4 border border-[#DCE8E0] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-[#14382C] inline-flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                    Destination: {reviewingOuting.destinationCity}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-white border border-[#DCE8E0] text-[11px] font-semibold text-slate-700">
                    Mode: {reviewingOuting.modeOfTransport}
                  </span>
                </div>
                <p className="text-slate-600">{reviewingOuting.destinationAddress}</p>
                <p className="text-slate-700">
                  <span className="text-slate-400">Purpose:</span> {reviewingOuting.reason}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-[#DCE8E0]">
                  <div>
                    <span className="text-slate-400 block">Departure</span>
                    <span className="font-semibold text-slate-800">
                      {formatDateTimeDisplay(reviewingOuting.departureDateTime)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Expected Return</span>
                    <span className="font-semibold text-slate-800">
                      {formatDateTimeDisplay(reviewingOuting.expectedReturnDateTime)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Caretaker Parent Verification Checkbox */}
              <label className="flex items-start gap-3 p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={parentVerified}
                  onChange={(e) => setParentVerified(e.target.checked)}
                  disabled={isProcessing || !canSignAndMutate}
                  className="mt-0.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                />
                <span className="text-xs font-semibold text-amber-950 leading-relaxed">
                  I have verified parent/guardian consent for this non-local outing.
                </span>
              </label>

              {/* Saved Signature 1-Click Card */}
              {savedSignature && (
                <div
                  className={`rounded-xl border p-3.5 transition-colors space-y-2.5 ${
                    usingSavedSignature
                      ? 'bg-emerald-50/80 border-emerald-400'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-28 h-12 rounded-lg bg-white border border-slate-200 flex items-center justify-center p-1 shrink-0">
                        <img
                          src={savedSignature}
                          alt="Saved Caretaker Signature"
                          loading="lazy"
                          decoding="async"
                          className="max-h-10 object-contain"
                        />
                      </div>
                      <div className="space-y-0.5">
                        <p className="text-xs font-bold text-[#14382C] flex items-center gap-1.5">
                          <CheckCircle2
                            className={`w-3.5 h-3.5 ${
                              usingSavedSignature ? 'text-emerald-600' : 'text-slate-400'
                            }`}
                          />
                          {usingSavedSignature
                            ? 'Using Saved Signature (1-Click Ready)'
                            : 'Saved Caretaker Signature Available'}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {usingSavedSignature
                            ? 'Confirm parent consent above and click Approve & Digitally Sign.'
                            : 'Apply your saved signature with one click or create a new one below.'}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {!usingSavedSignature ? (
                        <button
                          type="button"
                          disabled={isProcessing || !canSignAndMutate}
                          onClick={handleUseSavedSignature}
                          className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-[#14382C] text-white hover:bg-[#1B4D3D] disabled:opacity-50"
                        >
                          Use Saved Signature
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isProcessing}
                          onClick={() => setUsingSavedSignature(false)}
                          className="px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-100"
                        >
                          Switch to New Signature
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={handleClearSavedSignature}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white border border-slate-200 text-red-600 hover:bg-red-50"
                      >
                        Clear Saved
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Digital Signature Modes (Type | Smooth Draw | Upload) */}
              {!usingSavedSignature && (
                <div className="space-y-2.5">
                  <SignaturePad
                    onChange={setSignatureDataUrl}
                    resetKey={reviewingOuting.id}
                    defaultSignerName={currentUser?.name || ''}
                    disabled={isProcessing || !canSignAndMutate}
                  />

                  <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-slate-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={saveSignatureForFuture}
                      onChange={(e) => setSaveSignatureForFuture(e.target.checked)}
                      disabled={isProcessing || !canSignAndMutate}
                      className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                    />
                    Save this signature for future approvals
                  </label>
                </div>
              )}

              {/* Caretaker Remarks */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Caretaker Remarks <span className="text-slate-400 font-normal">(Optional for approval, required when rejecting)</span>
                </label>
                <textarea
                  rows={2}
                  value={caretakerRemarks}
                  onChange={(e) => setCaretakerRemarks(e.target.value)}
                  disabled={isProcessing || !canSignAndMutate}
                  placeholder="Enter verification note or reason for rejection..."
                  maxLength={300}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 resize-none"
                />
              </div>
            </div>

            {/* Footer Actions */}
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
              <button
                type="button"
                disabled={isProcessing || !canSignAndMutate}
                onClick={handleReject}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                <XCircle className="w-3.5 h-3.5" />
                Reject Request
              </button>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => setReviewingOuting(null)}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200/70 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isProcessing || !canSignAndMutate || !parentVerified || !signatureDataUrl}
                  onClick={handleApproveAndSign}
                  className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-bold bg-[#14382C] text-white hover:bg-[#1B4D3D] disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-xs"
                >
                  <FileSignature className="w-3.5 h-3.5" />
                  {isProcessing ? 'Signing & Issuing...' : 'Approve & Digitally Sign'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Approved Gate Pass Viewer Modal */}
      {selectedPass && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
          onClick={() => setSelectedPass(null)}
        >
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-4xl my-auto">
            <OutingGatePassCard outing={selectedPass} onClose={() => setSelectedPass(null)} />
          </div>
        </div>
      )}
    </div>
  );
};
