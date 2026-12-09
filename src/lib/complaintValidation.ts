import { validatePhoneNumber } from './phoneValidation';

export const MAX_COMPLAINT_EVIDENCE_BYTES = 5 * 1024 * 1024;

export interface ComplaintFormValidationInput {
  isRealStudentSession: boolean;
  title: string;
  location: string;
  description: string;
  studentPhone: string;
  evidenceFile?: {
    type: string;
    size: number;
  } | null;
}

/**
 * Validates a student's campus complaint submission cleanly before upload/write.
 * Returns null when valid, or an explanatory error message string.
 */
export function validateComplaintFormInput(input: ComplaintFormValidationInput): string | null {
  if (!input.isRealStudentSession) {
    return 'Submitting campus complaints is restricted to authenticated student sessions (disabled in Admin role-simulation mode).';
  }

  if (!input.title.trim()) {
    return 'Complaint Title is required.';
  }

  if (!input.location.trim()) {
    return 'Exact Location is required (e.g., H3 Room 214, Mess Hall, CSE Lab 2).';
  }

  if (!input.description.trim()) {
    return 'Detailed Description is required.';
  }

  const phoneValidation = validatePhoneNumber(input.studentPhone, 'Contact Phone');
  if (!phoneValidation.isValid) {
    return phoneValidation.error || 'Contact Phone must be exactly 10 digits.';
  }

  if (input.evidenceFile) {
    if (!input.evidenceFile.type.toLowerCase().startsWith('image/')) {
      return 'Optional evidence attachment must be an image file (JPG, PNG, WEBP, etc.).';
    }
    if (input.evidenceFile.size >= MAX_COMPLAINT_EVIDENCE_BYTES) {
      return 'Evidence photo must be smaller than 5 MB.';
    }
  }

  return null;
}

export function isValidComplaintTicketCode(ticketCode?: string | null): boolean {
  if (!ticketCode) return false;
  return /^CMP-\d{4}-\d{4}$/.test(ticketCode.trim().toUpperCase());
}

export const SLA_OVERDUE_MS = 48 * 60 * 60 * 1000;

/**
 * Returns true if an open or in-progress complaint is older than 48 hours.
 */
export function isComplaintOverdue48h(
  complaint: { status: string; createdAt?: string },
  nowMs = Date.now()
): boolean {
  if (complaint.status !== 'open' && complaint.status !== 'in_progress') {
    return false;
  }
  if (!complaint.createdAt) return false;
  const createdMs = new Date(complaint.createdAt).getTime();
  if (isNaN(createdMs)) return false;
  return nowMs - createdMs > SLA_OVERDUE_MS;
}
