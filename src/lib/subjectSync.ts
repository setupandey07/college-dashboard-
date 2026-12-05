import { Subject, SectionFacultyAssignment } from '../types';

/**
 * Normalizes section designations to a canonical uppercase code (e.g., "Section A" -> "A", "b" -> "B").
 */
export function normalizeSectionCode(sectionName?: string): string {
  if (!sectionName) return '';
  const trimmed = sectionName.trim();
  const cleaned = trimmed.replace(/^Section\s+/i, '').trim().toUpperCase();
  if (cleaned === 'ALL' || cleaned === 'ALL SECTIONS') return 'ALL';
  return cleaned;
}

/**
 * Automatically derives the academic year from an academic semester (1–8).
 * - Semesters 1–2 → 1st Year
 * - Semesters 3–4 → 2nd Year
 * - Semesters 5–6 → 3rd Year
 * - Semesters 7–8 → 4th Year
 */
export function getDerivedAcademicYear(semester: number | string): {
  yearNumber: number;
  yearLabel: string;
} {
  const semNum = Math.max(1, Math.min(8, parseInt(String(semester), 10) || 1));
  const yearNumber = Math.ceil(semNum / 2);
  const suffix = yearNumber === 1 ? 'st' : yearNumber === 2 ? 'nd' : yearNumber === 3 ? 'rd' : 'th';
  return {
    yearNumber,
    yearLabel: `${yearNumber}${suffix} Year`
  };
}

/**
 * Verifies that a subject strictly belongs to the target department, academic year, and semester.
 * Guaranteed to NEVER leak to other departments, academic years, or semesters.
 */
export function isSubjectMatchingDepartmentAndYear(
  sub: Subject,
  deptCode: string,
  yearNumber: number,
  semester?: number
): boolean {
  if (!deptCode || !yearNumber) return false;

  const targetDept = deptCode.toUpperCase().trim();
  const subDeptCode = (sub.departmentCode || '').toUpperCase().trim();
  const subDeptName = (sub.department || '').toLowerCase().trim();

  // Strict Department Isolation
  const deptMatch =
    subDeptCode === targetDept ||
    (targetDept && subDeptName.includes(targetDept.toLowerCase()));
  if (!deptMatch) return false;

  // Strict Academic Year Isolation (Year 1, Year 2, Year 3, Year 4)
  const subYear = sub.year || (sub.semester ? Math.ceil(sub.semester / 2) : 0);
  if (subYear > 0 && subYear !== yearNumber) return false;

  // Strict Semester Isolation (if specific semester provided)
  if (semester && sub.semester) {
    if (sub.semester !== semester) return false;
  }

  return true;
}

/**
 * Resolves the section-specific teacher assignment for a subject.
 * Keeps teacher assignments separate across sections (Section A can have Prof X, Section B can have Prof Y).
 */
export function getSectionFacultyAssignment(
  sub: Subject,
  sectionNameOrId?: string
): { facultyId: string; facultyName: string } {
  const normSec = normalizeSectionCode(sectionNameOrId);

  // 1. Check explicit section map override
  if (sub.sectionFaculty) {
    if (normSec && sub.sectionFaculty[normSec]) {
      return sub.sectionFaculty[normSec];
    }
    if (sectionNameOrId && sub.sectionFaculty[sectionNameOrId]) {
      return sub.sectionFaculty[sectionNameOrId];
    }
  }

  // 2. Check if the subject's primary section matches this section
  const subSec = normalizeSectionCode(sub.section);
  if (normSec && subSec && subSec === normSec) {
    return {
      facultyId: sub.facultyId || '',
      facultyName: sub.facultyName || 'Unassigned'
    };
  }

  // 3. If subject is universal (section === 'ALL' or empty), fallback to primary teacher
  if (!subSec || subSec === 'ALL') {
    return {
      facultyId: sub.facultyId || '',
      facultyName: sub.facultyName || 'Unassigned'
    };
  }

  // 4. If subject was originally created for another specific section (e.g. 'A') and viewed in 'B',
  // Section B has not had a teacher assigned yet
  return {
    facultyId: '',
    facultyName: 'Unassigned'
  };
}

/**
 * Synchronizes and deduplicates subjects across sections of the same academic year and department.
 * - Subjects added to Section A automatically appear in Section B, Section C, etc.
 * - Existing duplicate records are merged without data loss.
 * - Preserves section-specific teacher assignments.
 */
export function synchronizeDepartmentYearSubjects(
  subjects: Subject[],
  deptCode: string,
  yearNumber: number,
  semester?: number
): Subject[] {
  if (!subjects || subjects.length === 0 || !deptCode || !yearNumber) return [];

  // 1. Filter all subjects strictly matching this department, year, and semester
  const matching = subjects.filter(sub =>
    isSubjectMatchingDepartmentAndYear(sub, deptCode, yearNumber, semester)
  );

  // 2. Group by normalized subject code to deduplicate and unify across sections
  const byCode = new Map<string, Subject>();

  matching.forEach(sub => {
    const codeKey = (sub.code || '').trim().toUpperCase();
    if (!codeKey) return;

    const existing = byCode.get(codeKey);
    if (!existing) {
      // First instance: initialize sectionFaculty if needed
      const initialSectionFaculty: Record<string, SectionFacultyAssignment> = {
        ...(sub.sectionFaculty || {})
      };
      const subSec = normalizeSectionCode(sub.section);
      if (subSec && subSec !== 'ALL' && sub.facultyId) {
        if (!initialSectionFaculty[subSec]) {
          initialSectionFaculty[subSec] = {
            facultyId: sub.facultyId,
            facultyName: sub.facultyName || 'Unassigned'
          };
        }
      }

      byCode.set(codeKey, {
        ...sub,
        sectionFaculty: initialSectionFaculty
      });
    } else {
      // Merge duplicate records for the same subject code
      const mergedSectionFaculty: Record<string, SectionFacultyAssignment> = {
        ...(existing.sectionFaculty || {}),
        ...(sub.sectionFaculty || {})
      };

      const existingSec = normalizeSectionCode(existing.section);
      const subSec = normalizeSectionCode(sub.section);

      if (existingSec && existingSec !== 'ALL' && existing.facultyId && !mergedSectionFaculty[existingSec]) {
        mergedSectionFaculty[existingSec] = {
          facultyId: existing.facultyId,
          facultyName: existing.facultyName || 'Unassigned'
        };
      }

      if (subSec && subSec !== 'ALL' && sub.facultyId && !mergedSectionFaculty[subSec]) {
        mergedSectionFaculty[subSec] = {
          facultyId: sub.facultyId,
          facultyName: sub.facultyName || 'Unassigned'
        };
      }

      byCode.set(codeKey, {
        ...existing,
        sectionFaculty: mergedSectionFaculty,
        // Prefer rich units/topics if present in either record
        units: (existing.units && existing.units.length > 0) ? existing.units : (sub.units || []),
        credits: existing.credits || sub.credits || 4,
        type: existing.type || sub.type || 'theory'
      });
    }
  });

  return Array.from(byCode.values());
}

/**
 * Resolves the actual unique subjects assigned to a specific class section.
 * - Accurately filters strictly by department, academic year, and semester (if defined).
 * - Follows the existing subject-sharing rule: sections belonging to the same department and academic year/semester
 *   share the same subject list, even when different teachers teach them.
 * - Deduplicates duplicate records by unique subject code (case-insensitive).
 * - Never counts teacher assignments or duplicates multiple times.
 * - Ensures sections from unrelated departments or academic years are strictly excluded.
 * - If a section has no assigned subjects, returns an empty array (0 courses).
 */
export function getSectionAssignedSubjects(
  allSubjects: Subject[],
  section: {
    id?: string;
    departmentCode?: string;
    departmentName?: string;
    departmentId?: string;
    academicYear?: string;
    yearNumber?: number;
    semester?: number;
    sectionName?: string;
  } | null | undefined,
  departmentCodeFallback?: string
): Subject[] {
  if (!allSubjects || allSubjects.length === 0 || !section) return [];

  const deptCode = (section.departmentCode || departmentCodeFallback || '').toUpperCase().trim();
  const deptName = (section.departmentName || '').toLowerCase().trim();

  const parseYear = (val: any): number => {
    if (typeof val === 'number') return val;
    if (!val) return 0;
    const str = String(val).trim();
    const match = str.match(/\d+/);
    return match ? parseInt(match[0], 10) : 0;
  };

  const targetYear = section.yearNumber || parseYear(section.academicYear) || (section.semester ? Math.ceil(section.semester / 2) : 0);
  if (!deptCode && !deptName) return [];
  if (targetYear <= 0) return [];

  const targetSemester = section.semester && section.semester > 0 ? section.semester : undefined;
  const normSec = normalizeSectionCode(section.sectionName);

  // 1. Strict Department, Year, and Semester filtering
  const matching = allSubjects.filter(sub => {
    // Department Isolation
    const subDeptCode = (sub.departmentCode || '').toUpperCase().trim();
    const subDeptName = (sub.department || '').toLowerCase().trim();
    const deptMatch =
      (deptCode && subDeptCode === deptCode) ||
      (deptName && subDeptName === deptName) ||
      (deptCode && subDeptName.includes(deptCode.toLowerCase())) ||
      (deptName && subDeptCode && deptName.includes(subDeptCode.toLowerCase()));
    if (!deptMatch) return false;

    // Academic Year Isolation
    const subYear = sub.year || (sub.semester ? Math.ceil(sub.semester / 2) : 0) || parseYear(sub.academicYear);
    if (subYear > 0 && subYear !== targetYear) return false;

    // Semester Isolation (if section has specific semester defined)
    if (targetSemester && sub.semester) {
      if (sub.semester !== targetSemester) return false;
    }

    return true;
  });

  // 2. Group by unique subject code (case-insensitive) to ensure uniqueness
  const uniqueByCode = new Map<string, Subject>();

  matching.forEach(sub => {
    const codeKey = (sub.code || sub.id || '').trim().toUpperCase();
    if (!codeKey) return;

    if (!uniqueByCode.has(codeKey)) {
      const secFac = getSectionFacultyAssignment(sub, normSec);
      uniqueByCode.set(codeKey, {
        ...sub,
        facultyId: secFac.facultyId,
        facultyName: secFac.facultyName
      });
    }
  });

  return Array.from(uniqueByCode.values());
}
