import { validatePhoneNumber } from '../../lib/phoneValidation';

export interface OutingFormValidationInput {
  isRealStudentSession: boolean;
  studentPhone: string;
  hostelBlock: string;
  roomNumber: string;
  destinationCity: string;
  destinationAddress: string;
  reason: string;
  departureDateTime: string;
  expectedReturnDateTime: string;
  parentName: string;
  parentPhone: string;
  parentInformedConfirmed: boolean;
  nowMs?: number;
}

/**
 * Validates a student's Non-Local Outing submission before writing to Firestore.
 * Returns null if valid, or a user-facing validation error string.
 */
export function validateOutingFormInput(input: OutingFormValidationInput): string | null {
  if (!input.isRealStudentSession) {
    return 'Outing submissions are restricted to authenticated student sessions (disabled in Admin role-simulation mode).';
  }

  const studentPhoneCheck = validatePhoneNumber(input.studentPhone, 'Student Phone');
  if (!studentPhoneCheck.isValid) {
    return studentPhoneCheck.error || 'Student Phone must be exactly 10 digits.';
  }

  if (!input.hostelBlock.trim()) {
    return 'Hostel Block is required (e.g., H1, H2, H3).';
  }

  if (!input.roomNumber.trim()) {
    return 'Hostel Room Number is required.';
  }

  if (!input.destinationCity.trim()) {
    return 'Destination City is required.';
  }

  if (!input.destinationAddress.trim()) {
    return 'Full Destination Address is required.';
  }

  if (!input.reason.trim()) {
    return 'Reason / Purpose of Visit is required.';
  }

  if (!input.departureDateTime) {
    return 'Departure Date & Time is required.';
  }

  const departureMs = new Date(input.departureDateTime).getTime();
  if (isNaN(departureMs)) {
    return 'Please provide a valid Departure Date & Time.';
  }

  const nowMs = input.nowMs ?? Date.now();
  if (departureMs <= nowMs) {
    return 'Departure Date & Time must be in the future.';
  }

  if (!input.expectedReturnDateTime) {
    return 'Expected Return Date & Time is required.';
  }

  const returnMs = new Date(input.expectedReturnDateTime).getTime();
  if (isNaN(returnMs)) {
    return 'Please provide a valid Expected Return Date & Time.';
  }
  if (returnMs <= departureMs) {
    return 'Expected Return Date & Time must be strictly after Departure Date & Time.';
  }

  if (!input.parentName.trim()) {
    return 'Parent / Guardian Name is required.';
  }

  const parentPhoneCheck = validatePhoneNumber(input.parentPhone, 'Parent / Guardian Phone');
  if (!parentPhoneCheck.isValid) {
    return parentPhoneCheck.error || 'Parent / Guardian Phone must be exactly 10 digits.';
  }

  if (!input.parentInformedConfirmed) {
    return 'Please confirm that your parent/guardian has been informed about this non-local outing.';
  }

  return null;
}

export function isValidOutingPassCode(passCode?: string | null): boolean {
  if (!passCode) return false;
  return /^NCG-\d{4}-\d{4}$/.test(passCode.trim().toUpperCase());
}
