import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LeaveApplicationValidationInput,
  MAX_LEAVE_DOCUMENT_BYTES,
  summarizeApprovedLeaveCredits,
  validateLeaveApplicationInput,
} from '../../lib/leaveValidation';
import {
  calculateInclusiveLeaveDays,
  generateLeaveCode,
} from './leaves';

test('generateLeaveCode generates LVE-YYYY-XXXX format matching date year', () => {
  for (let i = 0; i < 25; i++) {
    const code = generateLeaveCode(new Date('2026-12-09T00:00:00Z'));
    assert.match(code, /^LVE-2026-\d{4}$/);
  }
  assert.match(generateLeaveCode(new Date('2027-01-15T00:00:00Z')), /^LVE-2027-\d{4}$/);
});

test('calculateInclusiveLeaveDays computes inclusive counts accurately across boundaries', () => {
  // Single-day leave
  assert.equal(calculateInclusiveLeaveDays('2026-12-10', '2026-12-10'), 1);
  // Multi-day inclusive
  assert.equal(calculateInclusiveLeaveDays('2026-12-10', '2026-12-12'), 3);
  // Across month and year boundaries
  assert.equal(calculateInclusiveLeaveDays('2026-12-30', '2027-01-02'), 4);
  // Leap year Feb 28 -> Mar 1 in 2024 vs 2025
  assert.equal(calculateInclusiveLeaveDays('2024-02-28', '2024-03-01'), 3);
  assert.equal(calculateInclusiveLeaveDays('2025-02-28', '2025-03-01'), 2);
});

test('calculateInclusiveLeaveDays returns 0 on reversed, invalid, or malformed dates', () => {
  assert.equal(calculateInclusiveLeaveDays('2026-12-15', '2026-12-10'), 0);
  assert.equal(calculateInclusiveLeaveDays('2025-02-29', '2025-03-01'), 0);
  assert.equal(calculateInclusiveLeaveDays('2026-04-31', '2026-05-01'), 0);
  assert.equal(calculateInclusiveLeaveDays('', '2026-12-10'), 0);
  assert.equal(calculateInclusiveLeaveDays('10-12-2026', '12-12-2026'), 0);
  assert.equal(calculateInclusiveLeaveDays('invalid', '2026-12-10'), 0);
});

function createValidLeaveInput(
  overrides: Partial<LeaveApplicationValidationInput> = {}
): LeaveApplicationValidationInput {
  return {
    isRealStudentSession: true,
    title: 'Inter-NIT Hackathon Participation',
    reason: 'Representing NIT Andhra Pradesh team at Smart India Hackathon finals.',
    issuerOrOrganizer: 'Ministry of Education Innovation Cell',
    fromDate: '2026-12-15',
    toDate: '2026-12-17',
    affectedCourseCodes: ['EE2031', 'EE2032'],
    studentPhone: '9876543210',
    documentFile: { type: 'application/pdf', size: 420 * 1024 },
    ...overrides,
  };
}

test('validateLeaveApplicationInput accepts valid PDF or image leave submission', () => {
  assert.equal(validateLeaveApplicationInput(createValidLeaveInput()), null);
  assert.equal(
    validateLeaveApplicationInput(
      createValidLeaveInput({ documentFile: { type: 'image/jpeg', size: 1024 * 1024 } })
    ),
    null
  );
});

test('validateLeaveApplicationInput enforces role guard, required fields, date order, courses, phone, and proof rules', () => {
  assert.match(
    validateLeaveApplicationInput(createValidLeaveInput({ isRealStudentSession: false })) || '',
    /authenticated student/i
  );
  assert.match(
    validateLeaveApplicationInput(createValidLeaveInput({ title: '  ' })) || '',
    /title/i
  );
  assert.match(
    validateLeaveApplicationInput(createValidLeaveInput({ issuerOrOrganizer: '' })) || '',
    /organizer|hospital/i
  );
  assert.match(
    validateLeaveApplicationInput(createValidLeaveInput({ reason: '' })) || '',
    /reason/i
  );
  assert.match(
    validateLeaveApplicationInput(
      createValidLeaveInput({ fromDate: '2026-12-18', toDate: '2026-12-15' })
    ) || '',
    /dates/i
  );
  assert.match(
    validateLeaveApplicationInput(createValidLeaveInput({ affectedCourseCodes: [] })) || '',
    /course code/i
  );
  assert.ok(validateLeaveApplicationInput(createValidLeaveInput({ studentPhone: '98765' })));
  assert.match(
    validateLeaveApplicationInput(createValidLeaveInput({ documentFile: null })) || '',
    /mandatory/i
  );
  assert.match(
    validateLeaveApplicationInput(
      createValidLeaveInput({
        documentFile: { type: 'application/vnd.ms-excel', size: 1024 },
      })
    ) || '',
    /pdf or image/i
  );
  assert.match(
    validateLeaveApplicationInput(
      createValidLeaveInput({
        documentFile: { type: 'application/pdf', size: MAX_LEAVE_DOCUMENT_BYTES },
      })
    ) || '',
    /5 MB/i
  );
});

test('summarizeApprovedLeaveCredits aggregates approved medical and OD days by course code', () => {
  const summary = summarizeApprovedLeaveCredits([
    {
      status: 'approved',
      category: 'medical',
      totalDays: 3,
      affectedCourseCodes: ['EE2031', 'EE2032', 'ee2031'],
    },
    {
      status: 'approved',
      category: 'on_duty_hackathon',
      totalDays: 2,
      affectedCourseCodes: ['EE2031', 'CS301'],
    },
    {
      status: 'faculty_recommended',
      category: 'medical',
      totalDays: 5,
      affectedCourseCodes: ['EE2031'],
    },
    {
      status: 'rejected',
      category: 'on_duty_sports',
      totalDays: 4,
      affectedCourseCodes: ['EE2032'],
    },
  ]);

  assert.equal(summary.totalApprovedRequests, 2);
  assert.equal(summary.totalApprovedDays, 5);
  assert.equal(summary.medicalDays, 3);
  assert.equal(summary.onDutyDays, 2);
  assert.deepEqual(summary.creditedDaysByCourse, {
    EE2031: 5,
    EE2032: 3,
    CS301: 2,
  });
});
