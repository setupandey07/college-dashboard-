import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ComplaintFormValidationInput,
  isComplaintOverdue48h,
  isValidComplaintTicketCode,
  MAX_COMPLAINT_EVIDENCE_BYTES,
  validateComplaintFormInput,
} from '../../lib/complaintValidation';
import { generateComplaintTicketCode } from './complaints';

function createValidComplaintInput(
  overrides: Partial<ComplaintFormValidationInput> = {}
): ComplaintFormValidationInput {
  return {
    isRealStudentSession: true,
    title: 'Broken Wi-Fi router on 2nd floor',
    location: 'H3 Hostel 2nd Floor Corridor',
    description: 'Access point AP-H3-2B has been offline since yesterday evening.',
    studentPhone: '9876543210',
    evidenceFile: null,
    ...overrides,
  };
}

test('generateComplaintTicketCode generates CMP-YYYY-XXXX format matching date year', () => {
  for (let i = 0; i < 20; i++) {
    const code = generateComplaintTicketCode(new Date('2026-12-09T00:00:00Z'));
    assert.match(code, /^CMP-2026-\d{4}$/);
    assert.equal(isValidComplaintTicketCode(code), true);
  }

  assert.equal(isValidComplaintTicketCode('CMP-2025-1042'), true);
  assert.equal(isValidComplaintTicketCode('NCG-2026-4782'), false);
  assert.equal(isValidComplaintTicketCode('CMP-26-123'), false);
  assert.equal(isValidComplaintTicketCode(''), false);
});

test('validateComplaintFormInput accepts valid complaint payload', () => {
  const err = validateComplaintFormInput(createValidComplaintInput());
  assert.equal(err, null);
});

test('validateComplaintFormInput blocks Admin role-simulation mode', () => {
  const err = validateComplaintFormInput(
    createValidComplaintInput({ isRealStudentSession: false })
  );
  assert.ok(err);
  assert.match(err, /authenticated student/i);
});

test('validateComplaintFormInput enforces required title, location, description, and 10-digit phone', () => {
  assert.match(
    validateComplaintFormInput(createValidComplaintInput({ title: '   ' })) || '',
    /title/i
  );
  assert.match(
    validateComplaintFormInput(createValidComplaintInput({ location: '' })) || '',
    /location/i
  );
  assert.match(
    validateComplaintFormInput(createValidComplaintInput({ description: '  ' })) || '',
    /description/i
  );

  assert.ok(validateComplaintFormInput(createValidComplaintInput({ studentPhone: '12345' })));
  assert.ok(validateComplaintFormInput(createValidComplaintInput({ studentPhone: '+919876543210' })));
  assert.ok(validateComplaintFormInput(createValidComplaintInput({ studentPhone: '98765abc10' })));
});

test('validateComplaintFormInput checks optional evidence MIME type and < 5 MB limit', () => {
  assert.equal(
    validateComplaintFormInput(
      createValidComplaintInput({
        evidenceFile: { type: 'image/png', size: 1024 * 1024 },
      })
    ),
    null
  );

  assert.match(
    validateComplaintFormInput(
      createValidComplaintInput({
        evidenceFile: { type: 'application/pdf', size: 1024 },
      })
    ) || '',
    /image/i
  );

  assert.match(
    validateComplaintFormInput(
      createValidComplaintInput({
        evidenceFile: { type: 'image/jpeg', size: MAX_COMPLAINT_EVIDENCE_BYTES },
      })
    ) || '',
    /5 MB/i
  );
});

test('isComplaintOverdue48h identifies open/in_progress tickets strictly older than 48 hours', () => {
  const now = new Date('2026-12-09T12:00:00.000Z').getTime();
  const hoursAgo = (h: number) => new Date(now - h * 60 * 60 * 1000).toISOString();

  assert.equal(isComplaintOverdue48h({ status: 'open', createdAt: hoursAgo(47.5) }, now), false);
  assert.equal(isComplaintOverdue48h({ status: 'open', createdAt: hoursAgo(48) }, now), false);
  assert.equal(isComplaintOverdue48h({ status: 'open', createdAt: hoursAgo(48.1) }, now), true);
  assert.equal(isComplaintOverdue48h({ status: 'in_progress', createdAt: hoursAgo(60) }, now), true);

  // Resolved or rejected tickets are never flagged overdue regardless of age
  assert.equal(isComplaintOverdue48h({ status: 'resolved', createdAt: hoursAgo(120) }, now), false);
  assert.equal(isComplaintOverdue48h({ status: 'rejected', createdAt: hoursAgo(120) }, now), false);
});
