import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isValidOutingPassCode,
  validateOutingFormInput,
  OutingFormValidationInput,
} from '../../components/outing/outingValidation';
import { generateOutingPassCode } from './outings';
import { normalizePrefillPhone } from '../../lib/phoneValidation';

const BASE_NOW = new Date('2026-12-08T10:00:00.000Z').getTime();

function createValidFormInput(
  overrides: Partial<OutingFormValidationInput> = {}
): OutingFormValidationInput {
  return {
    isRealStudentSession: true,
    studentPhone: '9876543210',
    hostelBlock: 'H3',
    roomNumber: '214',
    destinationCity: 'Hyderabad',
    destinationAddress: 'Charminar, Hyderabad, Telangana 500002',
    reason: 'Family Visit',
    departureDateTime: '2026-12-10T09:00',
    expectedReturnDateTime: '2026-12-12T20:00',
    parentName: 'Suresh Sharma',
    parentPhone: '9876543211',
    parentInformedConfirmed: true,
    nowMs: BASE_NOW,
    ...overrides,
  };
}

test('generateOutingPassCode generates NCG-YYYY-XXXX format matching reference year', () => {
  for (let i = 0; i < 20; i++) {
    const code = generateOutingPassCode(new Date('2026-06-15T10:00:00Z'));
    assert.match(code, /^NCG-2026-\d{4}$/);
    assert.equal(isValidOutingPassCode(code), true);
  }

  assert.equal(isValidOutingPassCode('NCG-2025-4782'), true);
  assert.equal(isValidOutingPassCode('PASS-1234'), false);
  assert.equal(isValidOutingPassCode('NCG-2026-99'), false);
  assert.equal(isValidOutingPassCode(''), false);
});

test('validateOutingFormInput accepts complete valid non-local outing submission', () => {
  const error = validateOutingFormInput(createValidFormInput());
  assert.equal(error, null);
});

test('validateOutingFormInput blocks Admin dev simulation mode and invalid phone numbers', () => {
  const simError = validateOutingFormInput(
    createValidFormInput({ isRealStudentSession: false })
  );
  assert.ok(simError);
  assert.match(simError, /authenticated student/i);

  const badStudentPhone = validateOutingFormInput(
    createValidFormInput({ studentPhone: '98765' })
  );
  assert.ok(badStudentPhone);

  const badParentPhone = validateOutingFormInput(
    createValidFormInput({ parentPhone: '+919876543211' })
  );
  assert.ok(badParentPhone);
});

test('validateOutingFormInput enforces future departure and return strictly after departure', () => {
  const pastDeparture = validateOutingFormInput(
    createValidFormInput({ departureDateTime: '2026-12-07T09:00' })
  );
  assert.ok(pastDeparture);
  assert.match(pastDeparture, /future/i);

  const equalReturn = validateOutingFormInput(
    createValidFormInput({
      departureDateTime: '2026-12-10T09:00',
      expectedReturnDateTime: '2026-12-10T09:00',
    })
  );
  assert.ok(equalReturn);
  assert.match(equalReturn, /strictly after/i);

  const earlierReturn = validateOutingFormInput(
    createValidFormInput({
      departureDateTime: '2026-12-10T09:00',
      expectedReturnDateTime: '2026-12-09T18:00',
    })
  );
  assert.ok(earlierReturn);
});

test('validateOutingFormInput requires parent confirmation and mandatory trip fields', () => {
  const unconfirmed = validateOutingFormInput(
    createValidFormInput({ parentInformedConfirmed: false })
  );
  assert.ok(unconfirmed);
  assert.match(unconfirmed, /parent\/guardian has been informed/i);

  const missingHostel = validateOutingFormInput(
    createValidFormInput({ hostelBlock: '   ' })
  );
  assert.ok(missingHostel);

  const missingCity = validateOutingFormInput(
    createValidFormInput({ destinationCity: '' })
  );
  assert.ok(missingCity);
});

test('normalizePrefillPhone handles +91, spaces, dashes, and leading 0 cleanly', () => {
  assert.equal(normalizePrefillPhone('+91 98765 43210'), '9876543210');
  assert.equal(normalizePrefillPhone('+91-9876543210'), '9876543210');
  assert.equal(normalizePrefillPhone('09876543210'), '9876543210');
  assert.equal(normalizePrefillPhone('9876543210'), '9876543210');
  assert.equal(normalizePrefillPhone(''), '');
});
