import { Announcement, UserProfile, UserRole } from '../types';

/**
 * Checks if a circular / notice is relevant to a specific user based on:
 * 1. Target Audience ('all', 'faculty', 'lab', 'students')
 * 2. Department isolation (institution-wide circulars vs department-specific circulars)
 * 3. Role-based viewing permissions (Admin sees all)
 */
export function isAnnouncementRelevantForUser(
  announcement: Announcement,
  user?: UserProfile | null,
  role?: UserRole
): boolean {
  if (!role || role === 'admin') return true;

  // 1. Audience Matching
  const audience = announcement.targetAudience;
  let isAudienceMatch = false;

  if (!audience || audience === 'all') {
    isAudienceMatch = true;
  } else if (role === 'faculty') {
    isAudienceMatch = audience === 'faculty';
  } else if (role === 'lab_assistant') {
    isAudienceMatch = audience === 'lab' || audience === 'faculty';
  } else if (role === 'hod') {
    isAudienceMatch = audience === 'faculty';
  } else if (role === 'student') {
    isAudienceMatch = audience === 'students';
  }

  if (!isAudienceMatch) return false;

  // 2. Department Matching
  const circularDept = (announcement.department || announcement.departmentCode || '').trim();
  const isInstitutionWide =
    !circularDept ||
    circularDept === 'All' ||
    circularDept === 'All Departments' ||
    circularDept.toLowerCase() === 'all' ||
    circularDept.toLowerCase() === 'all departments';

  // Institution-wide circulars are visible to all intended users
  if (isInstitutionWide) return true;

  // Department-specific circulars: verify user's department
  if (!user) return false;
  const userDeptCode = (user.departmentCode || '').trim().toLowerCase();
  const userDeptName = (user.department || '').trim().toLowerCase();
  const targetDept = circularDept.toLowerCase();

  return (
    (userDeptCode !== '' && (userDeptCode === targetDept || targetDept.includes(userDeptCode) || userDeptCode.includes(targetDept))) ||
    (userDeptName !== '' && (userDeptName === targetDept || targetDept.includes(userDeptName) || userDeptName.includes(targetDept)))
  );
}

/**
 * Filters announcements for a user taking into account role, audience, and department.
 */
export function filterAnnouncementsForUser(
  announcements: Announcement[],
  user?: UserProfile | null,
  role?: UserRole
): Announcement[] {
  if (!announcements || announcements.length === 0) return [];
  return announcements.filter(a => isAnnouncementRelevantForUser(a, user, role));
}

const STORAGE_PREFIX = 'academiccore_read_circulars_';

/**
 * Retrieves the set of read circular IDs for a user from local storage.
 */
export function getReadCircularIds(userId?: string): Set<string> {
  if (!userId || typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${userId}`);
    return raw ? new Set(JSON.parse(raw)) : new Set();
  } catch (_) {
    return new Set();
  }
}

/**
 * Marks a circular as read in local storage.
 */
export function markCircularRead(userId?: string, circularId?: string): void {
  if (!userId || !circularId || typeof window === 'undefined') return;
  try {
    const set = getReadCircularIds(userId);
    set.add(circularId);
    localStorage.setItem(`${STORAGE_PREFIX}${userId}`, JSON.stringify(Array.from(set)));
  } catch (_) {}
}

/**
 * Marks all given circulars as read for a user.
 */
export function markAllCircularsRead(userId?: string, circularIds: string[] = []): void {
  if (!userId || typeof window === 'undefined') return;
  try {
    const set = getReadCircularIds(userId);
    circularIds.forEach(id => set.add(id));
    localStorage.setItem(`${STORAGE_PREFIX}${userId}`, JSON.stringify(Array.from(set)));
  } catch (_) {}
}

/**
 * Computes the number of unread circulars for a user.
 */
export function getUnreadCircularsCount(
  announcements: Announcement[],
  user?: UserProfile | null,
  role?: UserRole
): number {
  if (!user || !announcements) return 0;
  const relevant = filterAnnouncementsForUser(announcements, user, role);
  const readSet = getReadCircularIds(user.id);
  return relevant.filter(a => !readSet.has(a.id)).length;
}

/**
 * Opens or downloads permitted circular attachments.
 * If attachmentUrl is present, opens it. Otherwise generates an official circular notice document.
 */
export function downloadCircularAttachment(anc: Announcement): void {
  if (anc.attachmentUrl) {
    window.open(anc.attachmentUrl, '_blank');
    return;
  }

  // Generate official circular document blob
  const fileContent = `================================================================================
OFFICIAL INSTITUTIONAL CIRCULAR & NOTIFICATION
National Institute of Technology — AcademicCore Portal
================================================================================

Reference Number: NIT/ACAD/CIRCULAR/${anc.id}
Date of Publication: ${anc.date}
Category: ${anc.category.toUpperCase()}
Target Audience: ${anc.targetAudience.toUpperCase()}
Department: ${anc.department || 'All Departments (Institution-Wide)'}
${anc.validUntil || anc.deadline ? `Notice Validity / Deadline: ${anc.validUntil || anc.deadline}\n` : ''}
--------------------------------------------------------------------------------
SUBJECT: ${anc.title}
--------------------------------------------------------------------------------

${anc.content}

--------------------------------------------------------------------------------
ISSUING AUTHORITY:
${anc.authorName}
${anc.authorRole}
Office of the Dean of Academic Affairs & Controller of Examinations
National Institute of Technology
================================================================================
Attachment File: ${anc.attachmentName || 'Official_Circular_Notice.pdf'}
Security Verified: Read-only Official Notification
Generated on: ${new Date().toLocaleString()}
`;

  const blob = new Blob([fileContent], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const fileName = anc.attachmentName ? (anc.attachmentName.endsWith('.txt') || anc.attachmentName.endsWith('.pdf') ? anc.attachmentName : `${anc.attachmentName}.txt`) : `Circular_${anc.id}.txt`;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
