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
  FileEdit,
  IndianRupee,
  MapPin,
  Phone,
  Send,
  ShieldAlert,
  Sparkles,
  Ticket,
  Users,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { handlePhoneKeyDown, normalizePrefillPhone, sanitizePhoneInput } from '../../lib/phoneValidation';
import {
  CAMPUS_VENUE_LABELS,
  findVenueTimeSlotConflict,
  validateWelfareProposalInput,
  WELFARE_CATEGORY_LABELS,
} from '../../lib/welfareValidation';
import {
  createWelfareProposal,
  subscribeAllWelfareProposals,
  subscribeBookedVenueProposals,
  subscribeStudentWelfareProposals,
} from '../../services/firestore/welfare';
import {
  CampusVenue,
  ProposalStatus,
  WelfareEventCategory,
  WelfareEventProposal,
} from '../../types';

type FilterTab = 'all' | ProposalStatus;

const STATUS_BADGES: Record<ProposalStatus, { label: string; cls: string }> = {
  submitted: {
    label: 'Submitted',
    cls: 'bg-blue-50 text-blue-800 border-blue-200',
  },
  under_review: {
    label: 'Under Review',
    cls: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  approved: {
    label: 'Approved',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  revision_requested: {
    label: 'Revision Requested',
    cls: 'bg-orange-50 text-orange-800 border-orange-200',
  },
  rejected: {
    label: 'Rejected',
    cls: 'bg-red-50 text-red-700 border-red-200',
  },
};

function formatInr(amount?: number): string {
  if (typeof amount !== 'number' || isNaN(amount)) return '—';
  return `₹${amount.toLocaleString('en-IN')}`;
}

export const WelfareProposalModule: React.FC<SearchSeedProps> = ({
  initialSearchQuery,
  searchSeedKey,
}) => {
  const { currentUser, firebaseUser, actualRole, isSimulatingRole } = useAuth();

  const isRealStudentSession =
    !isSimulatingRole && actualRole === 'student' && Boolean(firebaseUser?.uid);

  // Form State
  const [clubOrCouncilName, setClubOrCouncilName] = useState('');
  const [eventTitle, setEventTitle] = useState('');
  const [category, setCategory] = useState<WelfareEventCategory>('club_activity');
  const [venue, setVenue] = useState<CampusVenue>('seminar_hall_a');
  const [eventDate, setEventDate] = useState('');
  const [startTime, setStartTime] = useState('10:00');
  const [endTime, setEndTime] = useState('13:00');
  const [expectedParticipants, setExpectedParticipants] = useState<string>('60');
  const [requestedBudgetInr, setRequestedBudgetInr] = useState<string>('0');
  const [description, setDescription] = useState('');
  const [contactPhone, setContactPhone] = useState(() =>
    normalizePrefillPhone(currentUser?.phone)
  );

  // Sync phone when profile hydrates cleanly
  useEffect(() => {
    if (currentUser?.phone && !contactPhone) {
      setContactPhone(normalizePrefillPhone(currentUser.phone));
    }
  }, [currentUser?.phone]);

  // Submission & Live Subscriptions State
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [successProposalCode, setSuccessProposalCode] = useState<string | null>(null);

  const [myProposals, setMyProposals] = useState<WelfareEventProposal[]>([]);
  const [myLoading, setMyLoading] = useState(true);
  const [myError, setMyError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<FilterTab>('all');
  const [trackerSearch, setTrackerSearch] = useState<string>(initialSearchQuery || '');
  const deferredTrackerSearch = useDeferredValue(trackerSearch);

  useEffect(() => {
    if (initialSearchQuery && searchSeedKey) {
      setTrackerSearch(initialSearchQuery);
      setStatusFilter('all');
    }
  }, [initialSearchQuery, searchSeedKey]);

  const [venueBookings, setVenueBookings] = useState<WelfareEventProposal[]>([]);
  const [venueError, setVenueError] = useState<string | null>(null);

  // Subscribe to student's own welfare proposals
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid || isSimulatingRole) {
      setMyProposals([]);
      setMyLoading(false);
      return;
    }

    setMyLoading(true);
    const unsub = subscribeStudentWelfareProposals(
      uid,
      (list) => {
        setMyProposals(list);
        setMyLoading(false);
        setMyError(null);
      },
      (err) => {
        setMyError(err.message || 'Unable to load your event proposals.');
        setMyLoading(false);
      }
    );

    return () => unsub();
  }, [firebaseUser?.uid, isSimulatingRole]);

  // Real-time venue clash checker subscription (respects Firestore read boundaries)
  useEffect(() => {
    if (!firebaseUser?.uid) {
      setVenueBookings([]);
      return;
    }

    const canReadAll =
      actualRole === 'admin' || actualRole === 'associate_dean' || actualRole === 'hod';

    const unsub = canReadAll
      ? subscribeAllWelfareProposals(
          (list) => {
            setVenueBookings(list);
            setVenueError(null);
          },
          (err) => {
            setVenueError(err.message || 'Unable to check live venue availability.');
          }
        )
      : subscribeBookedVenueProposals(
          (list) => {
            setVenueBookings(list);
            setVenueError(null);
          },
          (err) => {
            setVenueError(err.message || 'Unable to check live venue availability.');
          }
        );

    return () => unsub();
  }, [firebaseUser?.uid, actualRole]);

  const conflictingProposal = useMemo(() => {
    if (!eventDate || !startTime || !endTime) return null;
    return findVenueTimeSlotConflict(venueBookings, {
      venue,
      eventDate,
      startTime,
      endTime,
    });
  }, [venueBookings, venue, eventDate, startTime, endTime]);

  const statusCounts = useMemo(() => {
    return {
      all: myProposals.length,
      submitted: myProposals.filter((p) => p.status === 'submitted').length,
      under_review: myProposals.filter((p) => p.status === 'under_review').length,
      approved: myProposals.filter((p) => p.status === 'approved').length,
      revision_requested: myProposals.filter((p) => p.status === 'revision_requested').length,
      rejected: myProposals.filter((p) => p.status === 'rejected').length,
    };
  }, [myProposals]);

  const filteredProposals = useMemo(() => {
    return myProposals.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      return matchesSearchTokens(deferredTrackerSearch, [
        p.proposalCode,
        p.eventTitle,
        p.clubOrCouncilName,
        p.venue,
        p.category,
        p.status,
      ]);
    });
  }, [myProposals, statusFilter, deferredTrackerSearch]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessProposalCode(null);

    const validation = validateWelfareProposalInput({
      actualRole,
      isSimulatingRole,
      clubOrCouncilName,
      eventTitle,
      description,
      venue,
      eventDate,
      startTime,
      endTime,
      expectedParticipants,
      requestedBudgetInr,
      contactPhone,
      existingProposals: venueBookings,
    });

    if (!validation.valid) {
      setFormError(validation.error || 'Please check your proposal details.');
      return;
    }

    if (!firebaseUser?.uid) {
      setFormError('Your Firebase authentication session is unavailable. Please sign in again.');
      return;
    }

    setIsSubmitting(true);
    try {
      const created = await createWelfareProposal({
        submittedByUid: firebaseUser.uid,
        submittedByName: currentUser?.name || 'Student Coordinator',
        usn: currentUser?.regId || '',
        departmentCode: currentUser?.departmentCode || 'UNASSIGNED',
        clubOrCouncilName: clubOrCouncilName.trim(),
        contactPhone: contactPhone.trim(),
        eventTitle: eventTitle.trim(),
        category,
        description: description.trim(),
        expectedParticipants: Number(expectedParticipants),
        venue,
        eventDate,
        startTime,
        endTime,
        requestedBudgetInr: Number(requestedBudgetInr),
      });

      setSuccessProposalCode(created.proposalCode);
      setClubOrCouncilName('');
      setEventTitle('');
      setDescription('');
      setRequestedBudgetInr('0');
      setExpectedParticipants('60');
      setEventDate('');
    } catch (err: any) {
      setFormError(err?.message || 'Failed to submit event proposal. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="bg-white rounded-2xl border border-[#DCE8E0] p-6 shadow-xs flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
            <Sparkles className="w-3.5 h-3.5" />
            Student Welfare, Clubs &amp; Campus Venue Booking
          </div>
          <h1 className="text-xl font-bold text-[#14382C] tracking-tight">
            Clubs &amp; Event Budget Proposals
          </h1>
          <p className="text-xs text-slate-500">
            Propose technical fests, cultural programs, club workshops, or sports events with live venue slot clash checking for Associate Dean approval.
          </p>
        </div>

        <div className="flex items-center gap-2.5 text-xs bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl px-4 py-2.5">
          <Building2 className="w-4 h-4 text-[#1B8B67] shrink-0" />
          <div>
            <span className="text-slate-500 block text-[11px]">Coordinator</span>
            <strong className="text-[#14382C]">
              {currentUser?.name || 'Student'} ({currentUser?.regId || 'USN'})
            </strong>
          </div>
        </div>
      </div>

      {/* Simulation Guard Banner */}
      {(isSimulatingRole || actualRole !== 'student') && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 text-xs text-amber-900 shadow-xs">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">Admin Role-Simulation Preview Mode</p>
            <p className="text-amber-800">
              You can inspect the Club Event Proposal form and check live venue availability, but submitting proposals is restricted to authentic student sessions.
            </p>
          </div>
        </div>
      )}

      {/* Main Split Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Proposal Form */}
        <form
          onSubmit={handleSubmit}
          className="xl:col-span-7 bg-white rounded-2xl border border-[#DCE8E0] p-6 shadow-xs space-y-5"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-bold text-[#14382C]">
                Submit Club / Fest Event &amp; Venue Proposal
              </h2>
              <p className="text-[11px] text-slate-500">
                Venues occupied by Approved or Under Review events are checked automatically in real time.
              </p>
            </div>
          </div>

          {successProposalCode && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-start gap-3 text-xs text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold">
                  Proposal Submitted Successfully —{' '}
                  <span className="font-mono bg-white px-2 py-0.5 rounded border border-emerald-200">
                    {successProposalCode}
                  </span>
                </p>
                <p className="text-emerald-800">
                  Your club event and venue booking request has been forwarded to the Associate Dean for Student Welfare.
                </p>
              </div>
            </div>
          )}

          {formError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          {/* Club & Event Identity */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Club / Student Council Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={clubOrCouncilName}
                onChange={(e) => setClubOrCouncilName(e.target.value)}
                placeholder="e.g. CSE Association, Robotics Club, Vulcanzy Committee"
                maxLength={100}
                disabled={!isRealStudentSession || isSubmitting}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Event Category <span className="text-red-500">*</span>
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as WelfareEventCategory)}
                disabled={!isRealStudentSession || isSubmitting}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 disabled:bg-slate-50"
              >
                {(Object.keys(WELFARE_CATEGORY_LABELS) as WelfareEventCategory[]).map((key) => (
                  <option key={key} value={key}>
                    {WELFARE_CATEGORY_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Event Title <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={eventTitle}
              onChange={(e) => setEventTitle(e.target.value)}
              placeholder="e.g. National Robotics Hackathon 2026"
              maxLength={140}
              disabled={!isRealStudentSession || isSubmitting}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 disabled:bg-slate-50"
            />
          </div>

          {/* Venue, Date & Time Slot */}
          <div className="p-4 rounded-xl bg-[#F8FBF9] border border-[#DCE8E0] space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#14382C] flex items-center gap-1.5">
                <MapPin className="w-4 h-4 text-emerald-700" />
                Campus Venue &amp; Schedule
              </span>
              {venueBookings.length > 0 && !venueError && (
                <span className="text-[11px] font-medium text-emerald-700">
                  Live Slot Check Active ({venueBookings.length} active bookings)
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Campus Venue <span className="text-red-500">*</span>
                </label>
                <select
                  value={venue}
                  onChange={(e) => setVenue(e.target.value as CampusVenue)}
                  disabled={!isRealStudentSession || isSubmitting}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 disabled:bg-slate-50"
                >
                  {(Object.keys(CAMPUS_VENUE_LABELS) as CampusVenue[]).map((v) => (
                    <option key={v} value={v}>
                      {CAMPUS_VENUE_LABELS[v]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Event Date <span className="text-red-500">*</span>
                </label>
                <input
                  type="date"
                  value={eventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                  disabled={!isRealStudentSession || isSubmitting}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 disabled:bg-slate-50"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Start Time <span className="text-red-500">*</span>
                </label>
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  disabled={!isRealStudentSession || isSubmitting}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 disabled:bg-slate-50"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  End Time <span className="text-red-500">*</span>
                </label>
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  disabled={!isRealStudentSession || isSubmitting}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 disabled:bg-slate-50"
                />
              </div>
            </div>

            {venueError && (
              <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                {venueError}
              </div>
            )}

            {conflictingProposal && (
              <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-red-800">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-bold">Venue Time-Slot Conflict Detected</p>
                  <p>
                    <strong>{CAMPUS_VENUE_LABELS[venue]}</strong> on{' '}
                    <strong>{eventDate}</strong> overlaps with{' '}
                    <strong>&ldquo;{conflictingProposal.eventTitle}&rdquo;</strong> (
                    {conflictingProposal.clubOrCouncilName}, {conflictingProposal.startTime}–
                    {conflictingProposal.endTime} • Status:{' '}
                    {STATUS_BADGES[conflictingProposal.status]?.label || conflictingProposal.status}).
                    Please pick a different venue or non-overlapping time slot.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Participants, Budget & Coordinator Phone */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Expected Participants <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <Users className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="number"
                  min={1}
                  max={10000}
                  value={expectedParticipants}
                  onChange={(e) => setExpectedParticipants(e.target.value)}
                  disabled={!isRealStudentSession || isSubmitting}
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 disabled:bg-slate-50"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Requested Budget (INR ₹) <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <IndianRupee className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="number"
                  min={0}
                  max={5000000}
                  value={requestedBudgetInr}
                  onChange={(e) => setRequestedBudgetInr(e.target.value)}
                  disabled={!isRealStudentSession || isSubmitting}
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 disabled:bg-slate-50"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Coordinator Phone (10 digits) <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={contactPhone}
                  onKeyDown={handlePhoneKeyDown}
                  onChange={(e) => setContactPhone(sanitizePhoneInput(e.target.value))}
                  placeholder="10-digit mobile"
                  disabled={!isRealStudentSession || isSubmitting}
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 disabled:bg-slate-50"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Event Description &amp; Resource Needs <span className="text-red-500">*</span>
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={1000}
              placeholder="Outline event schedule, budget breakdown (prizes, logistics, sound/AV, refreshments), and safety arrangements..."
              disabled={!isRealStudentSession || isSubmitting}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 resize-none disabled:bg-slate-50"
            />
          </div>

          <div className="pt-2 flex items-center justify-end border-t border-slate-100">
            <button
              type="submit"
              disabled={!isRealStudentSession || isSubmitting || Boolean(conflictingProposal)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold bg-[#14382C] text-white hover:bg-[#1B4D3D] disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-xs"
            >
              <Send className="w-3.5 h-3.5" />
              {isSubmitting ? 'Submitting Proposal...' : 'Submit Club Event Proposal'}
            </button>
          </div>
        </form>

        {/* Right: My Club & Event Proposals Tracker */}
        <div className="xl:col-span-5 bg-white rounded-2xl border border-[#DCE8E0] p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-bold text-[#14382C]">My Club &amp; Event Proposals</h2>
              <p className="text-[11px] text-slate-500">
                Associate Dean review status, venue confirmation &amp; sanctioned budget
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#E8F5EE] text-[#14382C]">
              {myProposals.length}
            </span>
          </div>

          {/* Status Filter Tabs */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'all', label: `All (${statusCounts.all})` },
                { id: 'submitted', label: `Submitted (${statusCounts.submitted})` },
                { id: 'under_review', label: `Under Review (${statusCounts.under_review})` },
                { id: 'approved', label: `Approved (${statusCounts.approved})` },
                { id: 'revision_requested', label: `Revision (${statusCounts.revision_requested})` },
                { id: 'rejected', label: `Rejected (${statusCounts.rejected})` },
              ] as { id: FilterTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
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
            placeholder="Search proposal code (WEL-...), event title, club, or venue..."
          />

          {myError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3 flex items-start gap-2 text-xs text-red-700">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{myError}</span>
            </div>
          )}

          {myLoading ? (
            <div className="py-10 text-center text-xs text-slate-400">
              Loading your club proposals...
            </div>
          ) : filteredProposals.length === 0 ? (
            trackerSearch.trim() ? (
              <SearchEmptyState
                query={trackerSearch}
                onClear={() => {
                  setTrackerSearch('');
                  setStatusFilter('all');
                }}
                contextLabel="event proposals"
              />
            ) : (
            <div className="py-10 text-center space-y-2 border border-dashed border-slate-200 rounded-xl bg-slate-50/50 px-4">
              <Sparkles className="w-7 h-7 text-slate-300 mx-auto" />
              <p className="text-xs font-semibold text-slate-600">
                No proposals match this filter
              </p>
              <p className="text-[11px] text-slate-400">
                Submit a club event proposal on the left to request funding and book a campus venue.
              </p>
            </div>
            )
          ) : (
            <div className="space-y-3 max-h-[680px] overflow-y-auto pr-1">
              {filteredProposals.map((item) => {
                const badge = STATUS_BADGES[item.status] || STATUS_BADGES.submitted;
                return (
                  <div
                    key={item.id}
                    className="rounded-xl border border-slate-200 p-4 space-y-3 hover:border-emerald-300 transition-colors bg-white"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700 inline-flex items-center gap-1">
                            <Ticket className="w-3 h-3 text-emerald-700" />
                            {item.proposalCode}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-semibold">
                            {WELFARE_CATEGORY_LABELS[item.category] || item.category}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-slate-900">{item.eventTitle}</h3>
                        <p className="text-[11px] text-slate-500 font-medium">
                          {item.clubOrCouncilName}
                        </p>
                      </div>

                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border shrink-0 ${badge.cls}`}
                      >
                        {item.status === 'approved' && <CheckCircle2 className="w-3 h-3" />}
                        {(item.status === 'submitted' || item.status === 'under_review') && (
                          <Clock className="w-3 h-3" />
                        )}
                        {item.status === 'revision_requested' && <FileEdit className="w-3 h-3" />}
                        {item.status === 'rejected' && <XCircle className="w-3 h-3" />}
                        {badge.label}
                      </span>
                    </div>

                    <div className="bg-slate-50 rounded-lg px-3 py-2 text-[11px] text-slate-600 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-400 inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3" /> Venue:
                        </span>
                        <span className="font-semibold text-slate-800 text-right">
                          {CAMPUS_VENUE_LABELS[item.venue] || item.venue}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-400 inline-flex items-center gap-1">
                          <CalendarClock className="w-3 h-3" /> Schedule:
                        </span>
                        <span className="font-semibold text-slate-800">
                          {item.eventDate} • {item.startTime} – {item.endTime}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-400 inline-flex items-center gap-1">
                          <Users className="w-3 h-3" /> Expected Crowd:
                        </span>
                        <span className="font-semibold text-slate-800">
                          {item.expectedParticipants} participants
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-2.5 py-1.5">
                        <span className="text-slate-400 block">Requested Budget</span>
                        <strong className="text-slate-900">{formatInr(item.requestedBudgetInr)}</strong>
                      </div>
                      <div
                        className={`border rounded-lg px-2.5 py-1.5 ${
                          typeof item.approvedBudgetInr === 'number'
                            ? 'bg-emerald-50/70 border-emerald-200'
                            : 'bg-slate-50 border-slate-200/80'
                        }`}
                      >
                        <span className="text-slate-500 block">Sanctioned Budget</span>
                        <strong className="text-[#14382C]">
                          {typeof item.approvedBudgetInr === 'number'
                            ? formatInr(item.approvedBudgetInr)
                            : 'Pending Review'}
                        </strong>
                      </div>
                    </div>

                    {item.reviewRemarks && (
                      <div className="text-[11px] bg-amber-50/60 border border-amber-200 rounded-lg px-3 py-2 text-slate-700">
                        <span className="font-semibold text-slate-900">Associate Dean Remarks: </span>
                        {item.reviewRemarks}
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
