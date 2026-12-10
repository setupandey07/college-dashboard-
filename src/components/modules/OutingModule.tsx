import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { matchesSearchTokens, SearchSeedProps } from '../../lib/globalSearch';
import { ModuleSearchInput } from '../common/ModuleSearchInput';
import { SearchEmptyState } from '../common/SearchEmptyState';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  Lock,
  MapPin,
  Phone,
  Plane,
  Send,
  ShieldAlert,
  Ticket,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { handlePhoneKeyDown, normalizePrefillPhone, sanitizePhoneInput } from '../../lib/phoneValidation';
import { createOutingRequest, subscribeStudentOutings } from '../../services/firestore/outings';
import { OutingRequest, OutingStatus } from '../../types';
import { OutingGatePassCard } from '../outing/OutingGatePassCard';
import { GateMovementBadge } from '../outing/GateMovementBadge';
import { validateOutingFormInput } from '../outing/outingValidation';

const TRANSPORT_MODES = ['Train', 'Bus', 'Flight', 'Personal Vehicle', 'Other'] as const;
const HOSTEL_BLOCK_SUGGESTIONS = ['H1', 'H2', 'H3', 'H4', 'H5', 'GH1', 'GH2'];

const STATUS_BADGE_MAP: Record<OutingStatus, { label: string; cls: string }> = {
  pending: {
    label: 'Pending',
    cls: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  approved: {
    label: 'Approved',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  rejected: {
    label: 'Rejected',
    cls: 'bg-red-50 text-red-700 border-red-200',
  },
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

export const OutingModule: React.FC<SearchSeedProps> = ({
  initialSearchQuery,
  searchSeedKey,
}) => {
  const { currentUser, firebaseUser, actualRole, isSimulatingRole } = useAuth();
  const studentUid = firebaseUser?.uid || '';
  const isRealStudentSession = actualRole === 'student' && !isSimulatingRole && Boolean(studentUid);

  // Editable student contact / hostel info
  const [studentPhone, setStudentPhone] = useState<string>(() => normalizePrefillPhone(currentUser?.phone));
  const [hostelBlock, setHostelBlock] = useState<string>('');
  const [roomNumber, setRoomNumber] = useState<string>('');

  // Non-local trip form state
  const [destinationCity, setDestinationCity] = useState<string>('');
  const [destinationAddress, setDestinationAddress] = useState<string>('');
  const [reason, setReason] = useState<string>('');
  const [modeOfTransport, setModeOfTransport] = useState<string>('Train');
  const [departureDateTime, setDepartureDateTime] = useState<string>('');
  const [expectedReturnDateTime, setExpectedReturnDateTime] = useState<string>('');

  // Parent / guardian info state
  const [parentName, setParentName] = useState<string>(
    () => currentUser?.parentName || currentUser?.guardianName || ''
  );
  const [parentPhone, setParentPhone] = useState<string>(() =>
    normalizePrefillPhone(currentUser?.parentPhone || currentUser?.guardianContact)
  );
  const [parentInformedConfirmed, setParentInformedConfirmed] = useState<boolean>(false);

  // Submission & history state
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [outings, setOutings] = useState<OutingRequest[]>([]);
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historySearch, setHistorySearch] = useState<string>(initialSearchQuery || '');
  const deferredHistorySearch = useDeferredValue(historySearch);
  const [selectedPass, setSelectedPass] = useState<OutingRequest | null>(null);

  useEffect(() => {
    if (initialSearchQuery && searchSeedKey) {
      setHistorySearch(initialSearchQuery);
    }
  }, [initialSearchQuery, searchSeedKey]);

  const filteredOutings = useMemo(() => {
    return outings.filter((item) =>
      matchesSearchTokens(deferredHistorySearch, [
        item.passCode,
        item.destinationCity,
        item.destinationAddress,
        item.reason,
        item.modeOfTransport,
        item.status,
      ])
    );
  }, [outings, deferredHistorySearch]);

  // Sync profile pre-fills if user updates profile after mount and fields are still empty
  useEffect(() => {
    if (!currentUser) return;
    if (!studentPhone && currentUser.phone) {
      setStudentPhone(normalizePrefillPhone(currentUser.phone));
    }
    if (!parentName && (currentUser.parentName || currentUser.guardianName)) {
      setParentName(currentUser.parentName || currentUser.guardianName || '');
    }
    if (!parentPhone && (currentUser.parentPhone || currentUser.guardianContact)) {
      setParentPhone(normalizePrefillPhone(currentUser.parentPhone || currentUser.guardianContact));
    }
  }, [currentUser]);

  // Real-time subscription to this student's non-local outing requests
  useEffect(() => {
    if (!isRealStudentSession) {
      setOutings([]);
      setHistoryLoading(false);
      return;
    }

    setHistoryLoading(true);
    setHistoryError(null);

    const unsubscribe = subscribeStudentOutings(
      studentUid,
      (list) => {
        setOutings(list);
        setHistoryLoading(false);
      },
      (err) => {
        setHistoryError(err.message || 'Unable to load outing history right now.');
        setHistoryLoading(false);
      }
    );

    return () => unsubscribe();
  }, [isRealStudentSession, studentUid]);

  // Close Gate Pass modal on Escape
  useEffect(() => {
    if (!selectedPass) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedPass(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedPass]);

  const validateForm = (): string | null =>
    validateOutingFormInput({
      isRealStudentSession,
      studentPhone,
      hostelBlock,
      roomNumber,
      destinationCity,
      destinationAddress,
      reason,
      departureDateTime,
      expectedReturnDateTime,
      parentName,
      parentPhone,
      parentInformedConfirmed,
    });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const validationError = validateForm();
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setIsSubmitting(true);
    try {
      await createOutingRequest({
        studentUid,
        studentName: currentUser.name,
        ...(currentUser.avatar ? { studentPhotoUrl: currentUser.avatar } : {}),
        usn: currentUser.regId || 'UNASSIGNED',
        departmentCode: currentUser.departmentCode || currentUser.department || 'GEN',
        semester: Number(currentUser.semester) || 1,
        studentEmail: currentUser.email,
        studentPhone: sanitizePhoneInput(studentPhone),
        hostelBlock: hostelBlock.trim().toUpperCase(),
        roomNumber: roomNumber.trim(),
        destinationCity: destinationCity.trim(),
        destinationAddress: destinationAddress.trim(),
        reason: reason.trim(),
        modeOfTransport,
        departureDateTime,
        expectedReturnDateTime,
        parentName: parentName.trim(),
        parentPhone: sanitizePhoneInput(parentPhone),
        parentInformedConfirmed: true,
      });

      // Reset trip fields on success while keeping pre-filled contact/hostel fields
      setDestinationCity('');
      setDestinationAddress('');
      setReason('');
      setModeOfTransport('Train');
      setDepartureDateTime('');
      setExpectedReturnDateTime('');
      setParentInformedConfirmed(false);
      setFormSuccess(
        'Your Non-Local Outing request has been submitted and is pending Hostel Caretaker approval.'
      );
    } catch (err: any) {
      setFormError(
        err?.message || 'Failed to submit non-local outing request. Please verify your details and try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Module Header */}
      <div className="bg-white rounded-2xl border border-[#DCE8E0] p-6 shadow-xs flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
            <Plane className="w-3.5 h-3.5" />
            Hostel Outing & Gate Pass Portal
          </div>
          <h1 className="text-xl font-bold text-[#14382C] tracking-tight">
            Non-Local Outing Application
          </h1>
          <p className="text-xs text-slate-500 max-w-2xl">
            Apply for outstation hostel leave requiring Hostel Caretaker verification and online digital signature.
          </p>
        </div>

        <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold self-start md:self-auto">
          <Lock className="w-3.5 h-3.5 text-emerald-400" />
          Outing Type: Non-Local
        </div>
      </div>

      {/* Role-Simulation Safety Banner */}
      {!isRealStudentSession && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 text-amber-900 shadow-xs">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <p className="font-bold">
              {isSimulatingRole
                ? 'Admin Role-Simulation Mode Active — Submission Disabled'
                : 'Verified Student Session Required'}
            </p>
            <p className="text-amber-800 leading-relaxed">
              Submitting or reading personal Non-Local Outing gate passes is restricted to authenticated students signing in with their own institutional account.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Application Form */}
        <form
          onSubmit={handleSubmit}
          noValidate
          className="xl:col-span-7 bg-white rounded-2xl border border-[#DCE8E0] p-6 shadow-xs space-y-6"
        >
          {formError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          {formSuccess && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-emerald-800">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{formSuccess}</span>
            </div>
          )}

          {/* 1. Student Info Section */}
          <section className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h2 className="text-sm font-bold text-[#14382C] flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-emerald-700" />
                1. Student Identity & Hostel Details
              </h2>
              <span className="text-[11px] font-medium text-slate-400">Auto-filled from profile</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3.5 py-2.5">
                <span className="text-[11px] text-slate-400 font-medium block">Full Name</span>
                <span className="text-xs font-semibold text-slate-900">{currentUser?.name || '—'}</span>
              </div>
              <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3.5 py-2.5">
                <span className="text-[11px] text-slate-400 font-medium block">USN / Reg ID</span>
                <span className="text-xs font-semibold text-slate-900 font-mono">
                  {currentUser?.regId || '—'}
                </span>
              </div>
              <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3.5 py-2.5">
                <span className="text-[11px] text-slate-400 font-medium block">Department</span>
                <span className="text-xs font-semibold text-slate-900">
                  {currentUser?.departmentCode || currentUser?.department || '—'}
                </span>
              </div>
              <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3.5 py-2.5">
                <span className="text-[11px] text-slate-400 font-medium block">Semester</span>
                <span className="text-xs font-semibold text-slate-900">
                  {currentUser?.semester ? `Semester ${currentUser.semester}` : '—'}
                </span>
              </div>
              <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3.5 py-2.5 sm:col-span-2">
                <span className="text-[11px] text-slate-400 font-medium block">Student Email</span>
                <span className="text-xs font-semibold text-slate-900 break-all">
                  {currentUser?.email || '—'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Student Phone (10 digits) <span className="text-red-500">*</span>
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
                    placeholder="10-digit mobile"
                    className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                    disabled={!isRealStudentSession || isSubmitting}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Hostel Block <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <Building2 className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    list="academiccore-hostel-blocks"
                    value={hostelBlock}
                    onChange={(e) => setHostelBlock(e.target.value)}
                    placeholder="e.g. H1, H2, H3"
                    maxLength={24}
                    className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                    disabled={!isRealStudentSession || isSubmitting}
                  />
                  <datalist id="academiccore-hostel-blocks">
                    {HOSTEL_BLOCK_SUGGESTIONS.map((b) => (
                      <option key={b} value={b} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Room Number <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={roomNumber}
                  onChange={(e) => setRoomNumber(e.target.value)}
                  placeholder="e.g. 204-A"
                  maxLength={24}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                  disabled={!isRealStudentSession || isSubmitting}
                />
              </div>
            </div>
          </section>

          {/* 2. Non-Local Outing Details */}
          <section className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h2 className="text-sm font-bold text-[#14382C] flex items-center gap-2">
                <MapPin className="w-4 h-4 text-emerald-700" />
                2. Non-Local Outing Details
              </h2>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                <Lock className="w-3 h-3" />
                Non-Local
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Destination City <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={destinationCity}
                  onChange={(e) => setDestinationCity(e.target.value)}
                  placeholder="e.g. Hyderabad, Vijayawada"
                  maxLength={100}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                  disabled={!isRealStudentSession || isSubmitting}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Mode of Transport <span className="text-red-500">*</span>
                </label>
                <select
                  value={modeOfTransport}
                  onChange={(e) => setModeOfTransport(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                  disabled={!isRealStudentSession || isSubmitting}
                >
                  {TRANSPORT_MODES.map((mode) => (
                    <option key={mode} value={mode}>
                      {mode}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Full Destination Address <span className="text-red-500">*</span>
              </label>
              <textarea
                rows={2}
                value={destinationAddress}
                onChange={(e) => setDestinationAddress(e.target.value)}
                placeholder="Door/Flat no., street, landmark, city, and PIN code"
                maxLength={350}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 resize-none"
                disabled={!isRealStudentSession || isSubmitting}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Reason / Purpose of Visit <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Family function, Medical checkup, Hackathon/Conference"
                maxLength={200}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                disabled={!isRealStudentSession || isSubmitting}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Departure Date & Time <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <CalendarClock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="datetime-local"
                    value={departureDateTime}
                    onChange={(e) => setDepartureDateTime(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                    disabled={!isRealStudentSession || isSubmitting}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Expected Return Date & Time <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <CalendarClock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="datetime-local"
                    value={expectedReturnDateTime}
                    onChange={(e) => setExpectedReturnDateTime(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                    disabled={!isRealStudentSession || isSubmitting}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* 3. Parent / Guardian Information */}
          <section className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h2 className="text-sm font-bold text-[#14382C] flex items-center gap-2">
                <Phone className="w-4 h-4 text-emerald-700" />
                3. Parent / Guardian Information
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Parent / Guardian Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={parentName}
                  onChange={(e) => setParentName(e.target.value)}
                  placeholder="Full name of parent or guardian"
                  maxLength={100}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                  disabled={!isRealStudentSession || isSubmitting}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Parent / Guardian Phone (10 digits) <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={parentPhone}
                    onKeyDown={handlePhoneKeyDown}
                    onChange={(e) => setParentPhone(sanitizePhoneInput(e.target.value))}
                    placeholder="10-digit parent contact"
                    className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                    disabled={!isRealStudentSession || isSubmitting}
                  />
                </div>
              </div>
            </div>

            <label className="flex items-start gap-3 p-3.5 rounded-xl bg-[#F4F8F5] border border-[#DCE8E0] cursor-pointer">
              <input
                type="checkbox"
                checked={parentInformedConfirmed}
                onChange={(e) => setParentInformedConfirmed(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                disabled={!isRealStudentSession || isSubmitting}
              />
              <span className="text-xs text-slate-700 font-medium leading-relaxed">
                I confirm that my parent/guardian has been informed about this non-local outing.
              </span>
            </label>
          </section>

          <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-100">
            <button
              type="submit"
              disabled={!isRealStudentSession || isSubmitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold bg-[#14382C] text-white hover:bg-[#1B4D3D] disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-xs"
            >
              <Send className="w-3.5 h-3.5" />
              {isSubmitting ? 'Submitting Request...' : 'Submit Non-Local Outing Request'}
            </button>
          </div>
        </form>

        {/* Right: Outing History */}
        <div className="xl:col-span-5 bg-white rounded-2xl border border-[#DCE8E0] p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-bold text-[#14382C]">My Outing Requests</h2>
              <p className="text-[11px] text-slate-500">Real-time Caretaker review status & approved gate passes</p>
            </div>
            <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#E8F5EE] text-[#14382C]">
              {outings.length}
            </span>
          </div>

          {outings.length > 0 && (
            <ModuleSearchInput
              value={historySearch}
              onChange={setHistorySearch}
              placeholder="Search destination, pass code (NCG-...), reason, status..."
            />
          )}

          {historyError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3 flex items-start gap-2 text-xs text-red-700">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{historyError}</span>
            </div>
          )}

          {historyLoading ? (
            <div className="py-10 text-center text-xs text-slate-400">Loading outing requests...</div>
          ) : outings.length === 0 ? (
            <div className="py-10 text-center space-y-2 border border-dashed border-slate-200 rounded-xl bg-slate-50/50 px-4">
              <Plane className="w-7 h-7 text-slate-300 mx-auto" />
              <p className="text-xs font-semibold text-slate-600">No non-local outing requests yet</p>
              <p className="text-[11px] text-slate-400">
                Submit your outstation travel details on the left to request a Caretaker-signed Gate Pass.
              </p>
            </div>
          ) : filteredOutings.length === 0 ? (
            <SearchEmptyState
              query={historySearch}
              onClear={() => setHistorySearch('')}
              contextLabel="outing requests"
            />
          ) : (
            <div className="space-y-3 max-h-[680px] overflow-y-auto pr-1">
              {filteredOutings.map((item) => {
                const badge = STATUS_BADGE_MAP[item.status] || STATUS_BADGE_MAP.pending;
                return (
                  <div
                    key={item.id}
                    className="rounded-xl border border-slate-200 p-4 space-y-3 hover:border-emerald-300 transition-colors bg-white"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                          {item.destinationCity}
                        </h3>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {item.hostelBlock} • Room {item.roomNumber} • {item.modeOfTransport}
                        </p>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${badge.cls}`}
                      >
                        {item.status === 'approved' && <CheckCircle2 className="w-3 h-3" />}
                        {item.status === 'pending' && <Clock className="w-3 h-3" />}
                        {item.status === 'rejected' && <XCircle className="w-3 h-3" />}
                        {badge.label}
                      </span>
                    </div>

                    <div className="bg-slate-50 rounded-lg px-3 py-2 text-[11px] text-slate-600 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-400">Departure:</span>
                        <span className="font-semibold text-slate-800">
                          {formatDateTimeDisplay(item.departureDateTime)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-400">Return:</span>
                        <span className="font-semibold text-slate-800">
                          {formatDateTimeDisplay(item.expectedReturnDateTime)}
                        </span>
                      </div>
                    </div>

                    {item.status === 'approved' && item.passCode && (
                      <div className="flex items-center justify-between gap-2 bg-emerald-50/70 border border-emerald-200 rounded-lg px-3 py-2">
                        <span className="text-[11px] font-medium text-emerald-800 inline-flex items-center gap-1">
                          <Ticket className="w-3.5 h-3.5" />
                          Pass Code
                        </span>
                        <span className="font-mono text-xs font-bold text-emerald-900">{item.passCode}</span>
                      </div>
                    )}

                    {(item.gateStatus || item.status === 'approved') && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-slate-400 font-medium">Gate Movement:</span>
                        <GateMovementBadge outing={item} />
                      </div>
                    )}

                    {item.caretakerRemarks && (
                      <div className="text-[11px] bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2 text-slate-600">
                        <span className="font-semibold text-slate-800">Caretaker Remarks: </span>
                        {item.caretakerRemarks}
                      </div>
                    )}

                    {item.status === 'approved' && (
                      <div className="pt-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => setSelectedPass(item)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-700 text-white hover:bg-emerald-800 transition-colors"
                        >
                          <Ticket className="w-3.5 h-3.5" />
                          View Gate Pass
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Digital Gate Pass Modal */}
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
