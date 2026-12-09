import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CAMPUS_VENUE_LABELS,
  WELFARE_CATEGORY_LABELS,
  calculateTotalSanctionedBudgetInr,
  findVenueTimeSlotConflict,
  generateWelfareProposalCode,
  hasVenueTimeSlotConflict,
  parseTimeToMinutes,
  validateWelfareProposalInput,
} from '../../lib/welfareValidation';
import { WelfareEventProposal } from '../../types';

function makeProposal(
  overrides: Partial<WelfareEventProposal> = {}
): Pick<
  WelfareEventProposal,
  'id' | 'venue' | 'eventDate' | 'startTime' | 'endTime' | 'status'
> {
  return {
    id: 'wel-1',
    venue: 'main_auditorium',
    eventDate: '2026-12-20',
    startTime: '10:00',
    endTime: '13:00',
    status: 'approved',
    ...overrides,
  };
}

test('generateWelfareProposalCode returns WEL-YYYY-XXXX formatted code', () => {
  const code = generateWelfareProposalCode(new Date('2026-06-15T00:00:00Z'));
  assert.match(code, /^WEL-2026-\d{4}$/);
});

test('parseTimeToMinutes validates 24-hour HH:mm strings', () => {
  assert.equal(parseTimeToMinutes('09:30'), 570);
  assert.equal(parseTimeToMinutes('23:59'), 1439);
  assert.equal(parseTimeToMinutes('24:00'), null);
  assert.equal(parseTimeToMinutes('bad'), null);
});

test('hasVenueTimeSlotConflict detects overlaps only for approved/under_review at same venue & date', () => {
  const existing = [
    makeProposal({ id: 'wel-approved', venue: 'main_auditorium', eventDate: '2026-12-20', startTime: '10:00', endTime: '13:00', status: 'approved' }),
    makeProposal({ id: 'wel-review', venue: 'seminar_hall_a', eventDate: '2026-12-20', startTime: '14:00', endTime: '16:00', status: 'under_review' }),
    makeProposal({ id: 'wel-submitted', venue: 'main_auditorium', eventDate: '2026-12-20', startTime: '15:00', endTime: '17:00', status: 'submitted' }),
    makeProposal({ id: 'wel-rejected', venue: 'main_auditorium', eventDate: '2026-12-20', startTime: '08:00', endTime: '09:30', status: 'rejected' }),
  ];

  // Partial overlap with approved booking
  assert.equal(
    hasVenueTimeSlotConflict(existing, {
      venue: 'main_auditorium',
      eventDate: '2026-12-20',
      startTime: '12:00',
      endTime: '14:00',
    }),
    true
  );

  // Exact overlap with under_review booking
  assert.equal(
    hasVenueTimeSlotConflict(existing, {
      venue: 'seminar_hall_a',
      eventDate: '2026-12-20',
      startTime: '14:30',
      endTime: '15:30',
    }),
    true
  );

  // Excluding the proposal currently under review does not self-conflict
  assert.equal(
    hasVenueTimeSlotConflict(existing, {
      venue: 'seminar_hall_a',
      eventDate: '2026-12-20',
      startTime: '14:30',
      endTime: '15:30',
      excludeProposalId: 'wel-review',
    }),
    false
  );

  // Back-to-back slot touching boundary (13:00 - 15:00) does not conflict with 10:00 - 13:00
  assert.equal(
    hasVenueTimeSlotConflict(existing, {
      venue: 'main_auditorium',
      eventDate: '2026-12-20',
      startTime: '13:00',
      endTime: '15:00',
    }),
    false
  );

  // Submitted/rejected slots do not block venue booking
  assert.equal(
    hasVenueTimeSlotConflict(existing, {
      venue: 'main_auditorium',
      eventDate: '2026-12-20',
      startTime: '08:00',
      endTime: '09:30',
    }),
    false
  );

  // Different venue or different date does not conflict
  assert.equal(
    hasVenueTimeSlotConflict(existing, {
      venue: 'open_air_theatre',
      eventDate: '2026-12-20',
      startTime: '10:00',
      endTime: '13:00',
    }),
    false
  );
  assert.equal(
    hasVenueTimeSlotConflict(existing, {
      venue: 'main_auditorium',
      eventDate: '2026-12-21',
      startTime: '10:00',
      endTime: '13:00',
    }),
    false
  );
});

test('validateWelfareProposalInput enforces role-simulation guard, fields, time order, budget, phone, and venue clash', () => {
  assert.ok(WELFARE_CATEGORY_LABELS.technical_fest);
  assert.ok(CAMPUS_VENUE_LABELS.main_auditorium.includes('1,200'));

  const existing = [
    {
      id: 'wel-booked',
      eventTitle: 'Annual Tech Symposium',
      clubOrCouncilName: 'IEEE',
      venue: 'main_auditorium' as const,
      eventDate: '2026-12-22',
      startTime: '10:00',
      endTime: '13:00',
      status: 'approved' as const,
    },
  ];

  const valid = validateWelfareProposalInput({
    actualRole: 'student',
    isSimulatingRole: false,
    clubOrCouncilName: 'Robotics Club',
    eventTitle: 'RoboWars Qualifier',
    description: 'Arena power supply and mats required.',
    venue: 'main_auditorium',
    eventDate: '2026-12-22',
    startTime: '14:00',
    endTime: '17:00',
    expectedParticipants: 120,
    requestedBudgetInr: 18000,
    contactPhone: '9876543210',
    existingProposals: existing,
  });
  assert.equal(valid.valid, true);

  const blockedSimulation = validateWelfareProposalInput({
    actualRole: 'admin',
    isSimulatingRole: true,
    clubOrCouncilName: 'Robotics Club',
    eventTitle: 'RoboWars',
    description: 'Desc',
    venue: 'seminar_hall_a',
    eventDate: '2026-12-22',
    startTime: '14:00',
    endTime: '16:00',
    expectedParticipants: 50,
    requestedBudgetInr: 5000,
    contactPhone: '9876543210',
  });
  assert.equal(blockedSimulation.valid, false);

  const badPhone = validateWelfareProposalInput({
    actualRole: 'student',
    isSimulatingRole: false,
    clubOrCouncilName: 'Robotics Club',
    eventTitle: 'RoboWars',
    description: 'Desc',
    venue: 'seminar_hall_a',
    eventDate: '2026-12-22',
    startTime: '14:00',
    endTime: '16:00',
    expectedParticipants: 50,
    requestedBudgetInr: 5000,
    contactPhone: '12345',
  });
  assert.equal(badPhone.valid, false);

  const badTimeOrder = validateWelfareProposalInput({
    actualRole: 'student',
    isSimulatingRole: false,
    clubOrCouncilName: 'Robotics Club',
    eventTitle: 'RoboWars',
    description: 'Desc',
    venue: 'seminar_hall_a',
    eventDate: '2026-12-22',
    startTime: '16:00',
    endTime: '14:00',
    expectedParticipants: 50,
    requestedBudgetInr: 5000,
    contactPhone: '9876543210',
  });
  assert.equal(badTimeOrder.valid, false);

  const venueClash = validateWelfareProposalInput({
    actualRole: 'student',
    isSimulatingRole: false,
    clubOrCouncilName: 'Robotics Club',
    eventTitle: 'RoboWars',
    description: 'Desc',
    venue: 'main_auditorium',
    eventDate: '2026-12-22',
    startTime: '11:30',
    endTime: '14:00',
    expectedParticipants: 50,
    requestedBudgetInr: 5000,
    contactPhone: '9876543210',
    existingProposals: existing,
  });
  assert.equal(venueClash.valid, false);
  assert.match(venueClash.error || '', /Annual Tech Symposium/);
});

test('findVenueTimeSlotConflict excludes self ID and returns exact conflicting event details', () => {
  const proposals = [
    {
      id: 'wel-1',
      eventTitle: 'Cloud Bootcamp',
      venue: 'seminar_hall_b' as const,
      eventDate: '2026-12-26',
      startTime: '09:00',
      endTime: '12:00',
      status: 'under_review' as const,
    },
    {
      id: 'wel-2',
      eventTitle: 'AI Workshop',
      venue: 'seminar_hall_b' as const,
      eventDate: '2026-12-26',
      startTime: '11:00',
      endTime: '14:00',
      status: 'approved' as const,
    },
  ];

  // Reviewing wel-1 detects wel-2 (does not report wel-1 as conflicting with itself)
  const conflictForWel1 = findVenueTimeSlotConflict(proposals, {
    venue: 'seminar_hall_b',
    eventDate: '2026-12-26',
    startTime: '09:00',
    endTime: '12:00',
    excludeProposalId: 'wel-1',
  });
  assert.equal(conflictForWel1?.id, 'wel-2');

  // If wel-2 moves to non-overlapping slot, self-excluded wel-2 has no conflict
  const noConflict = findVenueTimeSlotConflict([proposals[1]], {
    venue: 'seminar_hall_b',
    eventDate: '2026-12-26',
    startTime: '11:00',
    endTime: '14:00',
    excludeProposalId: 'wel-2',
  });
  assert.equal(noConflict, null);
});

test('calculateTotalSanctionedBudgetInr sums approvedBudgetInr only for approved proposals', () => {
  const total = calculateTotalSanctionedBudgetInr([
    { status: 'approved', approvedBudgetInr: 45000 },
    { status: 'approved', approvedBudgetInr: 12500 },
    { status: 'under_review', approvedBudgetInr: 99999 },
    { status: 'rejected', approvedBudgetInr: 20000 },
    { status: 'submitted' },
    { status: 'approved', approvedBudgetInr: 0 },
  ]);
  assert.equal(total, 57500);
});
