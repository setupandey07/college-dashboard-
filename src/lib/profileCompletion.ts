import { isValidAcademicSection } from './academicConstants';

export const PROFILE_COMPLETED_STORAGE_PREFIX = 'academiccore_profile_completed_';

export function getProfileCompletedCacheKey(uid: string): string {
  return `${PROFILE_COMPLETED_STORAGE_PREFIX}${uid.trim()}`;
}

export function readProfileCompletedBackupFlag(uid?: string | null): boolean {
  if (!uid || !uid.trim() || typeof window === 'undefined' || !window.localStorage) {
    return false;
  }
  try {
    return window.localStorage.getItem(getProfileCompletedCacheKey(uid)) === 'true';
  } catch {
    return false;
  }
}

export function writeProfileCompletedBackupFlag(uid?: string | null, completed = true): void {
  if (!uid || !uid.trim() || typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    const key = getProfileCompletedCacheKey(uid);
    if (completed) {
      window.localStorage.setItem(key, 'true');
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota or private-mode access errors
  }
}

export function clearProfileCompletedBackupFlag(uid?: string | null): void {
  writeProfileCompletedBackupFlag(uid, false);
}

const KNOWN_DEPT_NAME_TO_CODE: Record<string, string> = {
  'computer science & engineering': 'CSE',
  'computer science and engineering': 'CSE',
  'electronics & communication engineering': 'ECE',
  'electronics and communication engineering': 'ECE',
  'electrical & electronics engineering': 'EEE',
  'electrical and electronics engineering': 'EEE',
  'mechanical engineering': 'MECH',
  'civil engineering': 'CIVIL',
  'chemical engineering': 'CHEM',
  'metallurgical & materials engineering': 'MME',
  'metallurgical and materials engineering': 'MME',
  biotechnology: 'BIOTECH',
};

export interface NormalizedLegacyAcademicFields {
  departmentCode: string;
  department: string;
  semester: number;
  section: string;
  phone: string;
}

/**
 * Normalizes legacy/variant department, semester, section, and phone fields from Firestore user/student docs.
 */
export function normalizeLegacyProfileFields(
  rawDoc: Record<string, unknown> | null | undefined,
  fallbackStudent?: Record<string, unknown> | null
): NormalizedLegacyAcademicFields {
  const docObj = rawDoc || {};
  const stuObj = fallbackStudent || {};

  const rawCodeCandidates = [
    docObj.departmentCode,
    docObj.branchCode,
    stuObj.departmentId,
    docObj.departmentId,
    docObj.branch,
    docObj.department,
    stuObj.departmentName,
  ];

  let resolvedDeptCode = '';
  for (const cand of rawCodeCandidates) {
    if (typeof cand !== 'string') continue;
    const trimmed = cand.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (lower === 'unassigned' || lower === 'unassigned department') continue;

    if (KNOWN_DEPT_NAME_TO_CODE[lower]) {
      resolvedDeptCode = KNOWN_DEPT_NAME_TO_CODE[lower];
      break;
    }
    // Accept concise uppercase/alphanumeric department codes like CSE, ECE, EEE, ME, AIDS, BIO
    if (/^[a-zA-Z]{2,10}$/.test(trimmed)) {
      resolvedDeptCode = trimmed.toUpperCase();
      break;
    }
  }

  const finalDeptCode = resolvedDeptCode || 'UNASSIGNED';

  const rawDeptName =
    (typeof docObj.department === 'string' &&
      docObj.department.trim() &&
      docObj.department.trim().toLowerCase() !== 'unassigned department' &&
      docObj.department.trim()) ||
    (typeof stuObj.departmentName === 'string' &&
      stuObj.departmentName.trim() &&
      stuObj.departmentName.trim().toLowerCase() !== 'unassigned department' &&
      stuObj.departmentName.trim()) ||
    (typeof docObj.branch === 'string' && docObj.branch.trim()) ||
    (finalDeptCode !== 'UNASSIGNED' ? finalDeptCode : 'Unassigned Department');

  const rawSem = docObj.semester ?? stuObj.semester ?? 0;
  let resolvedSemester = 0;
  if (typeof rawSem === 'number' && Number.isFinite(rawSem) && rawSem > 0) {
    resolvedSemester = Math.floor(rawSem);
  } else if (typeof rawSem === 'string') {
    const numMatch = rawSem.match(/\d+/);
    if (numMatch) {
      const n = Number(numMatch[0]);
      if (Number.isFinite(n) && n > 0) resolvedSemester = n;
    }
  }

  const rawSection =
    (typeof docObj.section === 'string' && docObj.section.trim()) ||
    (typeof stuObj.section === 'string' && stuObj.section.trim()) ||
    '';

  const rawPhone =
    (typeof docObj.phone === 'string' && docObj.phone.trim()) ||
    (typeof docObj.contactPhone === 'string' && docObj.contactPhone.trim()) ||
    (typeof stuObj.phone === 'string' && stuObj.phone.trim()) ||
    '';

  return {
    departmentCode: finalDeptCode,
    department: rawDeptName,
    semester: resolvedSemester,
    section: rawSection,
    phone: rawPhone,
  };
}

export interface ProfileCompletionEvaluation {
  isComplete: boolean;
  shouldPersistFlag: boolean;
  hasExplicitCompletionFlag: boolean;
  hasCoreStudentFields: boolean;
  normalized: NormalizedLegacyAcademicFields;
}

/**
 * Determines whether a student's AcademicCore profile is complete.
 *
 * Complete when ANY of:
 * 1. Explicit completion flag (`profileCompleted === true` / `isProfileComplete === true` / `profileComplete === true`),
 * 2. All 4 core fields are populated (`departmentCode` != UNASSIGNED, `semester > 0`, `section`, `phone`),
 * 3. Confirmed local backup flag `localBackupCompleted` (when doc was already provisioned and not freshly reset).
 *
 * Sets `shouldPersistFlag = true` when the core fields exist on the doc (or explicit flag wasn't stored under `profileCompleted`),
 * so `AuthContext` can automatically heal `profileCompleted: true` via `{ merge: true }`.
 */
export function evaluateStudentProfileCompletion(
  rawDoc: Record<string, unknown> | null | undefined,
  options?: {
    fallbackStudent?: Record<string, unknown> | null;
    localBackupCompleted?: boolean;
    isNewlyProvisioned?: boolean;
  }
): ProfileCompletionEvaluation {
  const normalized = normalizeLegacyProfileFields(rawDoc, options?.fallbackStudent);

  if (options?.isNewlyProvisioned) {
    return {
      isComplete: false,
      shouldPersistFlag: false,
      hasExplicitCompletionFlag: false,
      hasCoreStudentFields: false,
      normalized,
    };
  }

  const docObj = rawDoc || {};
  const hasExplicitCompletionFlag =
    docObj.profileCompleted === true ||
    docObj.isProfileComplete === true ||
    docObj.profileComplete === true;

  const hasCoreStudentFields = Boolean(
    normalized.departmentCode &&
      normalized.departmentCode !== 'UNASSIGNED' &&
      normalized.semester > 0 &&
      isValidAcademicSection(normalized.section) &&
      normalized.phone
  );

  const isComplete = Boolean(
    hasExplicitCompletionFlag ||
      hasCoreStudentFields ||
      options?.localBackupCompleted === true
  );

  const shouldPersistFlag = Boolean(
    (hasCoreStudentFields || hasExplicitCompletionFlag) &&
      (docObj.profileCompleted !== true || docObj.isProfileComplete !== true)
  );

  return {
    isComplete,
    shouldPersistFlag,
    hasExplicitCompletionFlag,
    hasCoreStudentFields,
    normalized,
  };
}
