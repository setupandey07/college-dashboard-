import { CampusVenue, ProposalStatus, UserRole, WelfareEventCategory, WelfareEventProposal } from '../types';

export interface VenueTimeSlotCandidate {
  venue: CampusVenue;
  eventDate: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  excludeProposalId?: string;
}

export const WELFARE_CATEGORY_LABELS: Record<WelfareEventCategory, string> = {
  technical_fest: 'Technical Fest',
  cultural_event: 'Cultural Event',
  workshop_seminar: 'Workshop / Seminar',
  sports_meet: 'Sports Meet',
  social_outreach: 'Social Outreach',
  club_activity: 'Club Activity',
};

export const CAMPUS_VENUE_LABELS: Record<CampusVenue, string> = {
  main_auditorium: 'Main Auditorium (1,200 seats)',
  seminar_hall_a: 'Seminar Hall A (180 seats)',
  seminar_hall_b: 'Seminar Hall B (180 seats)',
  open_air_theatre: 'Open Air Theatre (1,500 seats)',
  sports_complex: 'Sports Complex',
  central_lawn: 'Central Lawn',
};

const BLOCKING_VENUE_STATUSES: ReadonlySet<ProposalStatus> = new Set([
  'approved',
  'under_review',
]);

/**
 * Generates a Student Welfare proposal code in `WEL-YYYY-XXXX` format.
 */
export function generateWelfareProposalCode(referenceDate: Date = new Date()): string {
  const year = referenceDate.getFullYear();
  let randomNum = Math.floor(1000 + Math.random() * 9000);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    globalThis.crypto.getRandomValues(arr);
    randomNum = 1000 + (arr[0] % 9000);
  }
  return `WEL-${year}-${randomNum}`;
}

/**
 * Parses a 24-hour `HH:mm` time string into total minutes since midnight.
 */
export function parseTimeToMinutes(hhmm: string): number | null {
  if (typeof hhmm !== 'string') return null;
  const match = hhmm.trim().match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * Finds the first `'approved'` or `'under_review'` proposal that conflicts
 * with the candidate venue, date, and time window.
 */
export function findVenueTimeSlotConflict<
  T extends Pick<
    WelfareEventProposal,
    'id' | 'venue' | 'eventDate' | 'startTime' | 'endTime' | 'status'
  >
>(existingProposals: T[], candidate: VenueTimeSlotCandidate): T | null {
  const candDate = (candidate.eventDate || '').trim();
  const candStart = parseTimeToMinutes(candidate.startTime);
  const candEnd = parseTimeToMinutes(candidate.endTime);

  if (!candDate || candStart === null || candEnd === null || candEnd <= candStart) {
    return null;
  }

  return (
    existingProposals.find((existing) => {
      if (candidate.excludeProposalId && existing.id === candidate.excludeProposalId) {
        return false;
      }
      if (!BLOCKING_VENUE_STATUSES.has(existing.status)) {
        return false;
      }
      if (existing.venue !== candidate.venue) {
        return false;
      }
      if ((existing.eventDate || '').trim() !== candDate) {
        return false;
      }

      const existStart = parseTimeToMinutes(existing.startTime);
      const existEnd = parseTimeToMinutes(existing.endTime);
      if (existStart === null || existEnd === null || existEnd <= existStart) {
        return false;
      }

      return candStart < existEnd && candEnd > existStart;
    }) || null
  );
}

/**
 * Returns `true` if any `'approved'` or `'under_review'` proposal already occupies
 * the same campus venue on the same date with an overlapping time range.
 * Back-to-back boundaries (e.g. 10:00-12:00 and 12:00-14:00) do not conflict.
 */
export function hasVenueTimeSlotConflict(
  existingProposals: Pick<
    WelfareEventProposal,
    'id' | 'venue' | 'eventDate' | 'startTime' | 'endTime' | 'status'
  >[],
  candidate: VenueTimeSlotCandidate
): boolean {
  return Boolean(findVenueTimeSlotConflict(existingProposals, candidate));
}

/**
 * Computes total sanctioned budget (INR) across all `'approved'` proposals.
 */
export function calculateTotalSanctionedBudgetInr(
  proposals: Pick<WelfareEventProposal, 'status' | 'approvedBudgetInr'>[]
): number {
  return proposals.reduce((sum, p) => {
    if (p.status !== 'approved') return sum;
    const val = Number(p.approvedBudgetInr);
    if (!Number.isFinite(val) || val <= 0) return sum;
    return sum + val;
  }, 0);
}

export interface ValidateWelfareProposalArgs {
  actualRole: UserRole | null;
  isSimulatingRole: boolean;
  clubOrCouncilName: string;
  eventTitle: string;
  description: string;
  venue: CampusVenue;
  eventDate: string;
  startTime: string;
  endTime: string;
  expectedParticipants: number | string;
  requestedBudgetInr: number | string;
  contactPhone: string;
  existingProposals?: Pick<
    WelfareEventProposal,
    'id' | 'eventTitle' | 'clubOrCouncilName' | 'venue' | 'eventDate' | 'startTime' | 'endTime' | 'status'
  >[];
}

export interface WelfareValidationResult {
  valid: boolean;
  error?: string;
}

/**
 * Pure validation helper for Student / Club Coordinator event & venue proposals.
 */
export function validateWelfareProposalInput(
  input: ValidateWelfareProposalArgs
): WelfareValidationResult {
  if (input.isSimulatingRole || input.actualRole !== 'student') {
    return {
      valid: false,
      error:
        'Proposal submissions are disabled in Admin role-simulation preview mode or non-student sessions.',
    };
  }

  if (!input.clubOrCouncilName || !input.clubOrCouncilName.trim()) {
    return { valid: false, error: 'Club / Student Council Name is required.' };
  }

  if (!input.eventTitle || !input.eventTitle.trim()) {
    return { valid: false, error: 'Event Title is required.' };
  }

  if (!input.description || !input.description.trim()) {
    return { valid: false, error: 'Event Description & Resource Needs are required.' };
  }

  const trimmedDate = (input.eventDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmedDate)) {
    return { valid: false, error: 'Please select a valid Event Date (YYYY-MM-DD).' };
  }
  const parsedDate = new Date(`${trimmedDate}T00:00:00`);
  if (isNaN(parsedDate.getTime())) {
    return { valid: false, error: 'Event Date is invalid.' };
  }

  const startMins = parseTimeToMinutes(input.startTime);
  const endMins = parseTimeToMinutes(input.endTime);
  if (startMins === null || endMins === null) {
    return { valid: false, error: 'Valid Start Time and End Time (HH:mm) are required.' };
  }
  if (endMins <= startMins) {
    return { valid: false, error: 'End Time must be strictly after Start Time.' };
  }

  const participants = Number(input.expectedParticipants);
  if (!Number.isFinite(participants) || participants < 1) {
    return { valid: false, error: 'Expected Participants must be at least 1.' };
  }

  const budget = Number(input.requestedBudgetInr);
  if (!Number.isFinite(budget) || budget < 0) {
    return { valid: false, error: 'Requested Budget (INR) must be 0 or greater.' };
  }

  if (!/^\d{10}$/.test((input.contactPhone || '').trim())) {
    return { valid: false, error: 'Coordinator Phone number must be exactly 10 digits.' };
  }

  if (input.existingProposals && input.existingProposals.length > 0) {
    const conflict = findVenueTimeSlotConflict(input.existingProposals, {
      venue: input.venue,
      eventDate: trimmedDate,
      startTime: input.startTime,
      endTime: input.endTime,
    });
    if (conflict) {
      return {
        valid: false,
        error: `Selected venue conflicts with "${conflict.eventTitle || 'an existing booking'}" (${conflict.startTime}–${conflict.endTime}). Choose another slot or venue.`,
      };
    }
  }

  return { valid: true };
}
