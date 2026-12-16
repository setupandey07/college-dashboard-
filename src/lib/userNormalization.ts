import { UserProfile, UserRole } from '../types';
import { isExactNitAndhraStudentDomain } from './authHelpers';
import { normalizeValidUserRole } from './roleResolution';

function asTrimmedString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).trim();
  return fallback;
}

/**
 * Formats any raw role value into a safe display label without throwing on null/undefined.
 */
export function formatRoleLabel(role: unknown, fallback = 'member'): string {
  if (typeof role !== 'string') return fallback;
  const trimmed = role.trim();
  return trimmed ? trimmed.replace(/_/g, ' ') : fallback;
}

/**
 * Derives 1-2 character avatar initials safely from any name value,
 * handling missing values, honorific prefixes, and repeated spaces.
 */
export function getSafeInitials(name: unknown, fallback = 'U'): string {
  if (typeof name !== 'string') return fallback;
  const cleaned = name
    .replace(/^(Dr|Prof|Mr|Mrs|Ms)\.?\s+/i, '')
    .trim();
  if (!cleaned) return fallback;
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0].charAt(0)}${parts[1].charAt(0)}`.toUpperCase();
  }
  return `${cleaned.charAt(0)}${cleaned.charAt(1) || ''}`.toUpperCase();
}

/**
 * Extracts a numeric academic year (1..4) from heterogeneous year/semester fields
 * without assuming `currentAcademicYear` is always a string.
 */
export function safeYearNumberFromAcademicYear(
  currentAcademicYear: unknown,
  semester?: number | string | null
): number {
  const semNum = Number(semester);
  if (Number.isFinite(semNum) && semNum > 0) {
    return Math.ceil(semNum / 2);
  }
  if (typeof currentAcademicYear === 'number' && Number.isFinite(currentAcademicYear) && currentAcademicYear > 0) {
    return currentAcademicYear <= 10 ? currentAcademicYear : 1;
  }
  if (typeof currentAcademicYear === 'string') {
    const match = currentAcademicYear.trim().match(/\d+/);
    if (match) {
      const parsed = parseInt(match[0], 10);
      if (parsed > 0 && parsed <= 10) return parsed;
    }
  }
  return 1;
}

/**
 * Normalizes a raw Firestore `users/{id}` document into a safe `UserProfile`,
 * ensuring required string and role fields are never undefined or non-string.
 */
export function normalizeUserRecord(
  docId: string,
  rawData: Record<string, any> | null | undefined
): UserProfile & Record<string, any> {
  const raw = rawData && typeof rawData === 'object' ? rawData : {};
  const id = asTrimmedString(docId || raw.id);
  const email = asTrimmedString(raw.email).toLowerCase();

  const resolvedRole: UserRole =
    normalizeValidUserRole(raw.role) ||
    (isExactNitAndhraStudentDomain(email) ? 'student' : 'student');

  const emailLocal = email ? email.split('@')[0] : '';
  const name =
    asTrimmedString(raw.name) ||
    asTrimmedString(raw.displayName) ||
    asTrimmedString(raw.fullName) ||
    (emailLocal ? emailLocal.toUpperCase() : 'Institutional Member');

  const departmentCode =
    asTrimmedString(raw.departmentCode || raw.branchCode).toUpperCase() || 'UNASSIGNED';
  const department =
    asTrimmedString(raw.department || raw.departmentName || raw.branch) ||
    (departmentCode !== 'UNASSIGNED' ? `${departmentCode} Department` : 'Unassigned Department');

  const regId =
    asTrimmedString(raw.regId || raw.rollNumber || raw.usn || raw.employeeId);

  const rawStatus = asTrimmedString(raw.status).toLowerCase();
  const status: UserProfile['status'] =
    rawStatus === 'inactive' ? 'inactive' : rawStatus === 'on_leave' ? 'on_leave' : 'active';

  const parsedSem = Number(raw.semester);
  const semester = Number.isFinite(parsedSem) && parsedSem > 0 ? parsedSem : undefined;

  const section = asTrimmedString(raw.section) || undefined;
  const currentAcademicYear =
    raw.currentAcademicYear !== undefined && raw.currentAcademicYear !== null
      ? String(raw.currentAcademicYear).trim() || undefined
      : undefined;

  return {
    ...raw,
    id,
    name,
    email,
    role: resolvedRole,
    department,
    departmentCode,
    avatar: asTrimmedString(raw.avatar || raw.photoURL),
    phone: asTrimmedString(raw.phone),
    regId,
    joiningYear: asTrimmedString(raw.joiningYear, String(new Date().getFullYear())),
    status,
    ...(semester !== undefined ? { semester } : {}),
    ...(section !== undefined ? { section } : {}),
    ...(currentAcademicYear !== undefined ? { currentAcademicYear } : {})
  };
}
