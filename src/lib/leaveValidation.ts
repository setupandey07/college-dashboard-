import { calculateInclusiveLeaveDays } from '../services/firestore/leaves';
import { StudentLeaveRequest } from '../types';
import { validatePhoneNumber } from './phoneValidation';

export const MAX_LEAVE_DOCUMENT_BYTES = 5 * 1024 * 1024;

export interface LeaveApplicationValidationInput {
  isRealStudentSession: boolean;
  title: string;
  reason: string;
  issuerOrOrganizer: string;
  fromDate: string;
  toDate: string;
  affectedCourseCodes: string[];
  studentPhone: string;
  documentFile: {
    type: string;
    size: number;
  } | null;
}

/**
 * Validates a student's Medical or On-Duty (OD) leave application before Storage upload and Firestore write.
 * Returns null when valid, or a clear user-facing error message.
 */
export function validateLeaveApplicationInput(
  input: LeaveApplicationValidationInput
): string | null {
  if (!input.isRealStudentSession) {
    return 'Submitting Medical & OD Leave applications is restricted to authenticated student sessions (disabled in Admin role-simulation mode).';
  }

  if (!input.title.trim()) {
    return 'Leave Title is required.';
  }

  if (!input.issuerOrOrganizer.trim()) {
    return 'Hospital / Doctor Name or Event Organizer is required.';
  }

  if (!input.reason.trim()) {
    return 'Detailed Reason is required.';
  }

  const days = calculateInclusiveLeaveDays(input.fromDate, input.toDate);
  if (days < 1) {
    return 'Please choose valid From and To dates (To Date must be on or after From Date).';
  }

  const cleanCodes = Array.isArray(input.affectedCourseCodes)
    ? input.affectedCourseCodes.map((c) => c.trim()).filter(Boolean)
    : [];
  if (cleanCodes.length === 0) {
    return 'Please select or enter at least one affected course code.';
  }

  const phoneCheck = validatePhoneNumber(input.studentPhone, 'Contact Phone');
  if (!phoneCheck.isValid) {
    return phoneCheck.error || 'Contact Phone must be exactly 10 digits.';
  }

  if (!input.documentFile) {
    return 'Supporting proof document (Medical Certificate / OD Authorization Letter) is mandatory.';
  }

  const mime = (input.documentFile.type || '').toLowerCase();
  if (!mime.startsWith('image/') && mime !== 'application/pdf') {
    return 'Supporting proof must be a PDF or image file (JPG, PNG, etc.).';
  }

  if (input.documentFile.size >= MAX_LEAVE_DOCUMENT_BYTES) {
    return 'Supporting proof file must be smaller than 5 MB.';
  }

  return null;
}

export interface ApprovedLeaveCreditsSummary {
  totalApprovedRequests: number;
  totalApprovedDays: number;
  medicalDays: number;
  onDutyDays: number;
  creditedDaysByCourse: Record<string, number>;
}

/**
 * Computes approved Medical and On-Duty (OD) leave credits by course code
 * so student attendance summaries can surface condonation days cleanly.
 */
export function summarizeApprovedLeaveCredits(
  leaves: Pick<
    StudentLeaveRequest,
    'status' | 'category' | 'totalDays' | 'affectedCourseCodes'
  >[]
): ApprovedLeaveCreditsSummary {
  const creditedDaysByCourse: Record<string, number> = {};
  let totalApprovedRequests = 0;
  let totalApprovedDays = 0;
  let medicalDays = 0;
  let onDutyDays = 0;

  for (const leave of leaves) {
    if (leave.status !== 'approved') continue;
    const days = Math.max(0, Number(leave.totalDays) || 0);
    totalApprovedRequests += 1;
    totalApprovedDays += days;

    if (leave.category === 'medical') {
      medicalDays += days;
    } else {
      onDutyDays += days;
    }

    const uniqueCourses = Array.from(
      new Set(
        (leave.affectedCourseCodes || [])
          .map((code) => String(code || '').trim().toUpperCase())
          .filter(Boolean)
      )
    );
    for (const code of uniqueCourses) {
      creditedDaysByCourse[code] = (creditedDaysByCourse[code] || 0) + days;
    }
  }

  return {
    totalApprovedRequests,
    totalApprovedDays,
    medicalDays,
    onDutyDays,
    creditedDaysByCourse,
  };
}
