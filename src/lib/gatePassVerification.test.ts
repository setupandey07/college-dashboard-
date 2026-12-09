import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateGatePassForScan,
  extractGatePassCodeFromQrPayload,
  getGateMovementDisplayState,
  isOutingOverdueReturn,
} from './gatePassVerification';
import { OutingRequest } from '../types';

function createApprovedOuting(overrides: Partial<OutingRequest> = {}): OutingRequest {
  return {
    id: 'outing-1',
    studentUid: 'uid-stu-1',
    studentName: 'Rohan Sharma',
    usn: 'NITAP24CS1234',
    departmentCode: 'CSE',
    semester: 5,
    studentEmail: 'rohan@student.nitandhra.ac.in',
    studentPhone: '9876543210',
    hostelBlock: 'H3',
    roomNumber: '214',
    outingType: 'non-local',
    destinationCity: 'Hyderabad',
    destinationAddress: 'Charminar, Hyderabad',
    reason: 'Family Visit',
    modeOfTransport: 'Bus',
    departureDateTime: '2026-12-10T09:00:00.000Z',
    expectedReturnDateTime: '2026-12-12T20:00:00.000Z',
    parentName: 'Suresh Sharma',
    parentPhone: '9876543211',
    parentInformedConfirmed: true,
    status: 'approved',
    passCode: 'NCG-2026-4782',
    createdAt: '2026-12-09T10:00:00.000Z',
    ...overrides,
  };
}

test('extractGatePassCodeFromQrPayload parses plain, JSON, URL, and rejects invalid inputs', () => {
  assert.equal(extractGatePassCodeFromQrPayload('  ncg-2026-4782  '), 'NCG-2026-4782');
  assert.equal(extractGatePassCodeFromQrPayload('NITAP-GP-2026-8841'), 'NITAP-GP-2026-8841');

  assert.equal(
    extractGatePassCodeFromQrPayload(
      JSON.stringify({ passCode: 'NCG-2026-4782', studentName: 'Rohan', status: 'approved' })
    ),
    'NCG-2026-4782'
  );
  assert.equal(
    extractGatePassCodeFromQrPayload(JSON.stringify({ gatePassCode: 'nitap-gp-2026-1002' })),
    'NITAP-GP-2026-1002'
  );
  assert.equal(
    extractGatePassCodeFromQrPayload(JSON.stringify({ code: 'NCG-2026-9900' })),
    'NCG-2026-9900'
  );

  assert.equal(
    extractGatePassCodeFromQrPayload('https://academiccore.app/gate?gatePassCode=NITAP-GP-2026-3312'),
    'NITAP-GP-2026-3312'
  );
  assert.equal(
    extractGatePassCodeFromQrPayload('https://academiccore.app/pass/NCG-2026-7123'),
    'NCG-2026-7123'
  );

  assert.equal(extractGatePassCodeFromQrPayload(''), null);
  assert.equal(extractGatePassCodeFromQrPayload('random-invalid-text'), null);
});

test('evaluateGatePassForScan blocks unapproved or missing-code passes', () => {
  const pending = evaluateGatePassForScan(createApprovedOuting({ status: 'pending' }));
  assert.equal(pending.valid, false);
  assert.equal(pending.nextAction, null);

  const rejected = evaluateGatePassForScan(createApprovedOuting({ status: 'rejected' }));
  assert.equal(rejected.valid, false);
  assert.equal(rejected.nextAction, null);

  const missingCode = evaluateGatePassForScan(createApprovedOuting({ passCode: '' }));
  assert.equal(missingCode.valid, false);
  assert.equal(missingCode.nextAction, null);
});

test('evaluateGatePassForScan determines check_out with early and expired timing flags', () => {
  const outing = createApprovedOuting();

  // Before departure
  const early = evaluateGatePassForScan(outing, '2026-12-10T07:00:00.000Z');
  assert.equal(early.valid, true);
  assert.equal(early.nextAction, 'check_out');
  assert.equal(early.isEarlyDeparture, true);
  assert.equal(early.isExpiredWindow, false);

  // Within approved outing window
  const normal = evaluateGatePassForScan(outing, '2026-12-10T11:00:00.000Z');
  assert.equal(normal.valid, true);
  assert.equal(normal.nextAction, 'check_out');
  assert.equal(normal.isEarlyDeparture, false);
  assert.equal(normal.isExpiredWindow, false);

  // Attempting check_out after return deadline
  const expired = evaluateGatePassForScan(outing, '2026-12-13T09:00:00.000Z');
  assert.equal(expired.valid, true);
  assert.equal(expired.nextAction, 'check_out');
  assert.equal(expired.isExpiredWindow, true);
});

test('evaluateGatePassForScan determines check_in with overdue detection and blocks completed reuse', () => {
  const checkedOut = createApprovedOuting({ gateStatus: 'checked_out' });

  const onTimeReturn = evaluateGatePassForScan(checkedOut, '2026-12-12T18:00:00.000Z');
  assert.equal(onTimeReturn.valid, true);
  assert.equal(onTimeReturn.nextAction, 'check_in');
  assert.equal(onTimeReturn.isOverdueReturn, false);

  const lateReturn = evaluateGatePassForScan(checkedOut, '2026-12-12T22:15:00.000Z');
  assert.equal(lateReturn.valid, true);
  assert.equal(lateReturn.nextAction, 'check_in');
  assert.equal(lateReturn.isOverdueReturn, true);

  // Supports optional toDate + toTime fallback
  const legacyWithToDate = createApprovedOuting({
    gateStatus: 'checked_out',
    expectedReturnDateTime: '',
    ...({ toDate: '2026-12-12', toTime: '20:00:00Z' } as any),
  });
  const legacyLate = evaluateGatePassForScan(legacyWithToDate, '2026-12-12T21:00:00Z');
  assert.equal(legacyLate.isOverdueReturn, true);

  const completed = evaluateGatePassForScan(createApprovedOuting({ gateStatus: 'checked_in' }));
  assert.equal(completed.valid, false);
  assert.equal(completed.nextAction, null);
  assert.equal(completed.isAlreadyCompleted, true);
});

test('getGateMovementDisplayState and isOutingOverdueReturn format movement states accurately', () => {
  const awaiting = getGateMovementDisplayState(createApprovedOuting());
  assert.equal(awaiting.statusKey, 'awaiting_checkout');

  const outOnTime = createApprovedOuting({
    gateStatus: 'checked_out',
    checkedOutAt: '2026-12-10T09:15:00.000Z',
  });
  assert.equal(isOutingOverdueReturn(outOnTime, '2026-12-11T12:00:00.000Z'), false);
  assert.equal(
    getGateMovementDisplayState(outOnTime, '2026-12-11T12:00:00.000Z').statusKey,
    'checked_out'
  );
  assert.equal(isOutingOverdueReturn(outOnTime, '2026-12-13T01:00:00.000Z'), true);
  assert.equal(
    getGateMovementDisplayState(outOnTime, '2026-12-13T01:00:00.000Z').statusKey,
    'overdue_return'
  );

  const returned = createApprovedOuting({
    gateStatus: 'checked_in',
    checkedInAt: '2026-12-12T19:30:00.000Z',
  });
  assert.equal(isOutingOverdueReturn(returned, '2026-12-20T00:00:00.000Z'), false);
  assert.equal(getGateMovementDisplayState(returned).statusKey, 'checked_in');
});
