import { AcademicQuery, UserProfile, UserRole } from '../types';

/**
 * Strict Data Isolation & Query Visibility Policy
 *
 * Visibility Rules:
 * 1. Sender (Student, Faculty, Staff) -> Always sees queries they created (createdBy / studentId / senderEmail).
 * 2. Unrelated Students -> NEVER see another student's queries under any circumstances.
 * 3. Specific Recipient -> A user who is explicitly targeted (recipientId === user.id) sees it.
 * 4. Department HOD -> An HOD sees queries specifically addressed to the HOD / departmental escalation
 *    of THEIR department only (e.g. HOD of EEE sees EEE HOD queries; CSE HOD cannot see EEE queries).
 * 5. Department Faculty -> Faculty members only see queries addressed to them directly (recipientId),
 *    or addressed to faculty of their specific department.
 * 6. Lab Assistants -> Only see lab equipment / laboratory category inquiries in their scope.
 * 7. Administrator -> Full institutional oversight for system governance and SLA compliance.
 */
export function canUserAccessQuery(
  q: AcademicQuery | null | undefined,
  user: UserProfile | null,
  role: UserRole | null
): boolean {
  if (!q || !user || !role) return false;

  const userId = (user.id || '').trim();
  const userEmail = (user.email || '').trim().toLowerCase();
  const userDeptCode = (user.departmentCode || '').trim().toUpperCase();
  const userDeptName = (user.department || '').trim().toLowerCase();
  const userRegId = (user.regId || '').trim().toUpperCase();

  // 1. SENDER CHECK: The user who created / sent the inquiry ALWAYS sees it
  const isSender = Boolean(
    (q.createdByUserId && q.createdByUserId === userId) ||
    (q.createdBy && q.createdBy === userId) ||
    (q.studentId && q.studentId === userId) ||
    (q.senderEmail && userEmail && q.senderEmail.trim().toLowerCase() === userEmail) ||
    (userRegId && q.usn && q.usn.trim().toUpperCase() === userRegId)
  );

  if (isSender) {
    return true;
  }

  // 2. RECIPIENT CHECK: Direct individual recipient
  const targetRecipientId = (q.recipientUserId || q.recipientId || '').trim();
  const targetRecipientEmail = (q.recipientEmail || '').trim().toLowerCase();

  // If directly addressed to this user ID or email
  const isDirectRecipient = Boolean(
    (targetRecipientId && targetRecipientId === userId) ||
    (targetRecipientEmail && userEmail && targetRecipientEmail === userEmail)
  );

  if (isDirectRecipient) {
    return true;
  }

  // STRICT PRIVACY RULE: If the query was addressed to a specific individual recipient (and current user is not that recipient),
  // absolutely NO ONE else (no other faculty, student, HOD, or admin) may view it!
  if (targetRecipientId && targetRecipientId !== userId) {
    return false;
  }

  // 3. TARGETED ROLE RECIPIENT CHECK (when addressed to an institutional desk/role rather than a specific UID):
  const qTargetDept = (q.departmentId || q.recipientDepartment || q.department || '').trim().toUpperCase();
  const isMatchingDept = Boolean(
    userDeptCode &&
    qTargetDept &&
    (qTargetDept === userDeptCode || (userDeptName && qTargetDept.toLowerCase() === userDeptName))
  );

  // Addressed to Department HOD: Only the active HOD of that matching department can access
  if (q.recipientRole === 'hod' && role === 'hod' && isMatchingDept) {
    return true;
  }

  // Addressed to Office of Academic Dean / Administration: Only Admin can access
  if (q.recipientRole === 'admin' && (role === 'admin' || user.role === 'admin')) {
    return true;
  }

  // Addressed to Laboratory In-Charge: Only Lab Assistant of matching department can access
  if (q.recipientRole === 'lab_assistant' && role === 'lab_assistant' && isMatchingDept) {
    return true;
  }

  // If query was assigned specifically by name to this user
  if (q.assignedTo && user.name && q.assignedTo.trim().toLowerCase() === user.name.trim().toLowerCase()) {
    return true;
  }

  // All other users (other students, other faculty, unrelated staff) are strictly forbidden
  return false;
}

/**
 * Filter an array of queries ensuring strict user data isolation
 */
export function filterQueriesForUser(
  queries: AcademicQuery[],
  user: UserProfile | null,
  role: UserRole | null
): AcademicQuery[] {
  if (!queries || queries.length === 0 || !user || !role) {
    return [];
  }
  return queries.filter(q => Boolean(q && canUserAccessQuery(q, user, role)));
}

/**
 * Security Rule & Database Assertion
 * Throws an error if an unauthorized user attempts to view, reply, or modify a query.
 */
export function assertQueryAccessAuthorized(
  user: UserProfile | null,
  role: UserRole | null,
  q: AcademicQuery | null | undefined,
  action = 'Access Query'
): void {
  if (!user || !role) {
    throw new Error(`Security Violation: Unauthenticated request to ${action}`);
  }
  if (!q) {
    throw new Error(`Security Violation: Cannot perform ${action} on undefined query.`);
  }
  if (!canUserAccessQuery(q, user, role)) {
    throw new Error(
      `Security Violation: User [${user.name} (${user.id})] is not authorized to ${action} for ticket [${q.ticketId || q.id}].`
    );
  }
}
