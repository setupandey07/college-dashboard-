import { UserProfile, UserRole, Subject, DepartmentInfo } from '../types';
import { normalizeSectionCode, getSectionFacultyAssignment } from './subjectSync';
import {
  ACADEMIC_SECTIONS,
  formatAcademicSectionLabel,
  normalizeValidAcademicSection,
  toAcademicSectionLabelIfValid
} from './academicConstants';

export interface SubjectAuthCheckResult {
  authorized: boolean;
  reason?: string;
}

/**
 * Normalizes code/name strings for robust, case-insensitive comparison.
 */
function normalize(val?: string): string {
  return (val || '').trim().toUpperCase();
}

/**
 * Verifies whether a given user is authorized to perform subject-specific operations
 * (syllabus edit, syllabus coverage toggle, attendance marking, marks entry/update).
 *
 * Rules:
 * 1. Admin: Global access across all departments and subjects.
 * 2. HOD: Access ONLY to subjects belonging to their own department.
 * 3. Faculty / Lab Assistant:
 *    - Must belong to the subject's department (department isolation).
 *    - MUST be explicitly assigned to the subject (in assignedSubjectIds or legacy assignedSubjectId, or primary teacher or section teacher).
 * 4. Students / Unknown: Denied write operations.
 */
export function isSubjectOperationAuthorized(
  user: UserProfile | null | undefined,
  role: UserRole | null | undefined,
  subjectId: string,
  subjects: Subject[]
): SubjectAuthCheckResult {
  if (!user || !role) {
    return {
      authorized: false,
      reason: 'Authentication required: User session is missing or unverified.'
    };
  }

  // 1. Admin retains global management access across the entire institution
  if (role === 'admin') {
    return { authorized: true };
  }

  // Find target subject in database subjects
  const subject = subjects.find(
    s => s.id === subjectId || s.code === subjectId || normalize(s.code) === normalize(subjectId) || normalize(s.id) === normalize(subjectId)
  );
  if (!subject) {
    return {
      authorized: false,
      reason: `Subject with ID or code '${subjectId}' was not found in the institutional curriculum.`
    };
  }

  const userDeptCode = normalize(user.departmentCode);
  const userDeptName = normalize(user.department);
  const subDeptCode = normalize(subject.departmentCode);
  const subDeptName = normalize(subject.department);

  const isDepartmentMatch =
    (userDeptCode && userDeptCode !== 'UNASSIGNED' && (
      userDeptCode === subDeptCode ||
      userDeptName === subDeptName ||
      subDeptName.includes(userDeptCode) ||
      (!subDeptCode && userDeptName && (subDeptName.includes(userDeptName) || userDeptName.includes(subDeptName)))
    )) ||
    ((!userDeptCode || userDeptCode === 'UNASSIGNED') && userDeptName && (userDeptName === subDeptName || subDeptName.includes(userDeptName)));

  // 2. HOD retains department-level permissions
  if (role === 'hod') {
    if (isDepartmentMatch) {
      return { authorized: true };
    }
    return {
      authorized: false,
      reason: `Department Access Denied: Subject '${subject.name}' (${subject.code}) belongs to ${subject.departmentCode || subject.department}, but you are HOD of ${user.departmentCode || user.department}.`
    };
  }

  // 3. Faculty and Lab Assistant: Strictly restricted to assigned subjects within their department
  if (role === 'faculty' || role === 'lab_assistant') {
    // A. Department isolation check
    if (!isDepartmentMatch) {
      return {
        authorized: false,
        reason: `Department Isolation Violation: You belong to ${user.departmentCode || user.department}, and cannot access subjects in ${subject.departmentCode || subject.department}.`
      };
    }

    // B. Explicit subject assignment check
    const assignedIds = new Set<string>();
    if (Array.isArray(user.assignedSubjectIds)) {
      user.assignedSubjectIds.forEach(id => {
        assignedIds.add(id);
        assignedIds.add(normalize(id));
      });
    }
    if (user.assignedSubjectId) {
      assignedIds.add(user.assignedSubjectId);
      assignedIds.add(normalize(user.assignedSubjectId));
    }
    if (Array.isArray(user.teachingAssignments)) {
      user.teachingAssignments.forEach(ta => {
        if (ta.subjectId) {
          assignedIds.add(ta.subjectId);
          assignedIds.add(normalize(ta.subjectId));
        }
        if (ta.subjectCode) {
          assignedIds.add(ta.subjectCode);
          assignedIds.add(normalize(ta.subjectCode));
        }
      });
    }

    const isAssigned =
      assignedIds.has(subject.id) ||
      assignedIds.has(subject.code) ||
      assignedIds.has(normalize(subject.id)) ||
      assignedIds.has(normalize(subject.code)) ||
      subject.facultyId === user.id ||
      (subject.sectionFaculty && Object.values(subject.sectionFaculty).some(sf => sf?.facultyId === user.id));

    if (isAssigned) {
      return { authorized: true };
    }

    return {
      authorized: false,
      reason: `Access Restricted: Course '${subject.name}' (${subject.code}) is not assigned to you. Only assigned ${role === 'faculty' ? 'faculty' : 'lab assistants'} may manage its syllabus, attendance, or marks.`
    };
  }

  // 4. Students or unhandled roles
  return {
    authorized: false,
    reason: `Role '${role}' is not authorized to perform staff academic operations.`
  };
}

/**
 * Asserts subject operation authorization. Throws an Error with a descriptive security message if denied.
 * Use before every sensitive database mutation.
 */
export function assertSubjectOperationAuthorized(
  user: UserProfile | null | undefined,
  role: UserRole | null | undefined,
  subjectId: string,
  subjects: Subject[],
  operationName: string
): void {
  const check = isSubjectOperationAuthorized(user, role, subjectId, subjects);
  if (!check.authorized) {
    const errorMsg = `[SECURITY_UNAUTHORIZED] Action '${operationName}' rejected for user '${user?.name || 'unknown'}' (${role || 'none'}): ${check.reason}`;
    console.error(errorMsg);
    throw new Error(check.reason || `Security Violation: You are not authorized to perform '${operationName}'.`);
  }
}

/**
 * Verifies whether a user is authorized to view or edit assessment records and marks
 * for a specific subject AND section.
 *
 * Rules:
 * 1. Admin: Global access across all sections.
 * 2. HOD: Access to all sections of subjects within their department.
 * 3. Faculty / Lab Assistant:
 *    - Must be authorized for the subject.
 *    - If multiple faculty members teach the same subject in different sections:
 *      * If section is explicitly assigned in subject.sectionFaculty:
 *        The assigned faculty must match user.id.
 *      * If user has assignedSection:
 *        The section must match user.assignedSection unless overridden in sectionFaculty.
 *      * If subject is tied to a specific section (subject.section):
 *        Must match that section.
 */
export function isSubjectSectionAuthorized(
  user: UserProfile | null | undefined,
  role: UserRole | null | undefined,
  subjectIdOrCode: string,
  section: string | undefined | null,
  subjects: Subject[]
): SubjectAuthCheckResult {
  if (!user || !role) {
    return {
      authorized: false,
      reason: 'Authentication required: User session is missing or unverified.'
    };
  }

  // 1. Admin retains global access
  if (role === 'admin') {
    return { authorized: true };
  }

  // Base subject-level authorization check
  const baseCheck = isSubjectOperationAuthorized(user, role, subjectIdOrCode, subjects);
  if (!baseCheck.authorized) {
    return baseCheck;
  }

  // 2. HOD retains department-level management over all sections
  if (role === 'hod') {
    return { authorized: true };
  }

  // 3. Faculty / Lab Assistant section-level enforcement
  const normTargetSec = normalizeSectionCode(section ?? undefined);

  // If no section is specified on the record/operation, subject-level check suffices
  if (!normTargetSec || normTargetSec === 'ALL') {
    return { authorized: true };
  }

  const subject = subjects.find(
    s => s.id === subjectIdOrCode || s.code === subjectIdOrCode || normalize(s.code) === normalize(subjectIdOrCode) || normalize(s.id) === normalize(subjectIdOrCode)
  );

  if (!subject) {
    return {
      authorized: false,
      reason: `Subject '${subjectIdOrCode}' not found.`
    };
  }

  // Check explicit section assignment in subject.sectionFaculty
  if (subject.sectionFaculty) {
    const directAssignment = getSectionFacultyAssignment(subject, normTargetSec);
    if (directAssignment && directAssignment.facultyId) {
      if (directAssignment.facultyId === user.id) {
        return { authorized: true };
      } else {
        return {
          authorized: false,
          reason: `Section ${normTargetSec} of '${subject.name}' is officially assigned to ${directAssignment.facultyName || 'another faculty member'}, not to you.`
        };
      }
    }
  }

  // Check user profile's multi-subject teachingAssignments
  if (Array.isArray(user.teachingAssignments) && user.teachingAssignments.length > 0) {
    const matchingAssignments = user.teachingAssignments.filter(
      ta => ta.subjectId === subject.id || normalize(ta.subjectCode) === normalize(subject.code)
    );
    if (matchingAssignments.length > 0) {
      const hasSectionAccess = matchingAssignments.some(
        ta => normalizeSectionCode(ta.section) === normTargetSec || normalizeSectionCode(ta.section) === 'ALL'
      );
      if (hasSectionAccess) {
        return { authorized: true };
      } else {
        const permittedSections = matchingAssignments.map(ta => ta.section).join(', ');
        return {
          authorized: false,
          reason: `Section ${normTargetSec} of '${subject.name}' is not in your authorized teaching allocations (You teach: ${permittedSections}).`
        };
      }
    }
  }

  // Check user profile's assignedSection
  if (user.assignedSection) {
    const normUserSec = normalizeSectionCode(user.assignedSection);
    if (normUserSec && normUserSec !== normTargetSec) {
      // Check if user is assigned to this section via sectionFaculty
      const sfAssignment = subject.sectionFaculty ? (subject.sectionFaculty[normTargetSec] || subject.sectionFaculty[`Section ${normTargetSec}`]) : null;
      if (!sfAssignment || sfAssignment.facultyId !== user.id) {
        return {
          authorized: false,
          reason: `You are assigned to ${user.assignedSection}, and cannot access assessment records or marks for Section ${normTargetSec}.`
        };
      }
    }
  }

  // Check subject's specific section restriction
  if (subject.section) {
    const normSubSec = normalizeSectionCode(subject.section);
    if (normSubSec && normSubSec !== 'ALL' && normSubSec !== normTargetSec) {
      return {
        authorized: false,
        reason: `Subject '${subject.name}' is specifically designated for Section ${normSubSec}, not Section ${normTargetSec}.`
      };
    }
  }

  return { authorized: true };
}

/**
 * Asserts subject AND section authorization. Throws Error if denied.
 */
export function assertSubjectSectionOperationAuthorized(
  user: UserProfile | null | undefined,
  role: UserRole | null | undefined,
  subjectIdOrCode: string,
  section: string | undefined | null,
  subjects: Subject[],
  operationName: string
): void {
  const check = isSubjectSectionAuthorized(user, role, subjectIdOrCode, section, subjects);
  if (!check.authorized) {
    const errorMsg = `[SECURITY_UNAUTHORIZED] Action '${operationName}' rejected for user '${user?.name || 'unknown'}' (${role || 'none'}): ${check.reason}`;
    console.error(errorMsg);
    throw new Error(check.reason || `Security Violation: You are not authorized to perform '${operationName}'.`);
  }
}

/**
 * Resolves the list of authorized sections for a subject given the user's role and assignments.
 * Used to restrict section dropdowns and filters to only permitted sections.
 */
export function getAuthorizedSectionsForSubject(
  user: UserProfile | null | undefined,
  role: UserRole | null | undefined,
  subject: Subject | null | undefined,
  allAvailableSections?: Array<{ id: string; sectionName?: string; name?: string }>
): string[] {
  if (!user || !role || !subject) return [];

  const defaultSections = ACADEMIC_SECTIONS.map(formatAcademicSectionLabel);
  const filteredAvailable = (allAvailableSections || [])
    .map(s => toAcademicSectionLabelIfValid(s.sectionName || s.name || ''))
    .filter((sec): sec is 'Section A' | 'Section B' => Boolean(sec));
  const baseSections = filteredAvailable.length > 0
    ? Array.from(new Set(filteredAvailable))
    : defaultSections;

  // 1. Admin: Global access to all permitted sections (Section A & B)
  if (role === 'admin') {
    return baseSections;
  }

  // 2. HOD: All permitted sections for this departmental subject
  if (role === 'hod') {
    return baseSections;
  }

  // 3. Faculty / Lab Assistant:
  if (role === 'faculty' || role === 'lab_assistant') {
    const authorized = new Set<string>();

    // A. Explicit assignments in subject.sectionFaculty for this faculty
    if (subject.sectionFaculty) {
      Object.entries(subject.sectionFaculty).forEach(([secKey, assignment]) => {
        if (assignment && assignment.facultyId === user.id) {
          const norm = normalizeValidAcademicSection(secKey);
          if (norm) authorized.add(formatAcademicSectionLabel(norm));
        }
      });
    }

    // B. Check user's assignedSection
    if (user.assignedSection) {
      const userNorm = normalizeValidAcademicSection(user.assignedSection);
      if (userNorm) {
        const existing = subject.sectionFaculty ? (subject.sectionFaculty[userNorm] || subject.sectionFaculty[user.assignedSection]) : null;
        if (!existing || existing.facultyId === user.id || !existing.facultyId) {
          authorized.add(formatAcademicSectionLabel(userNorm));
        }
      }
    }

    // C. Check subject's designated section
    if (subject.section) {
      const subNorm = normalizeSectionCode(subject.section);
      const validSubNorm = normalizeValidAcademicSection(subject.section);
      if (subNorm && subNorm !== 'ALL' && validSubNorm) {
        const existing = subject.sectionFaculty ? (subject.sectionFaculty[validSubNorm] || subject.sectionFaculty[subject.section]) : null;
        if (!existing || existing.facultyId === user.id || !existing.facultyId) {
          authorized.add(formatAcademicSectionLabel(validSubNorm));
        }
      }
    }

    // D. If user is primary faculty (subject.facultyId === user.id) and no explicit sections added
    if (authorized.size === 0 && subject.facultyId === user.id) {
      baseSections.forEach(secStr => {
        const norm = normalizeSectionCode(secStr);
        const secAssignment = subject.sectionFaculty?.[norm] || subject.sectionFaculty?.[secStr];
        if (!secAssignment || secAssignment.facultyId === user.id || !secAssignment.facultyId) {
          authorized.add(secStr);
        }
      });
    }

    if (authorized.size > 0) {
      return Array.from(authorized).sort();
    }

    // Fallback if assigned to subject
    if (user.assignedSection) {
      const norm = normalizeValidAcademicSection(user.assignedSection);
      if (norm) return [formatAcademicSectionLabel(norm)];
    }

    return [formatAcademicSectionLabel(ACADEMIC_SECTIONS[0])];
  }

  return [];
}

/**
 * Resolves the authoritative list of subjects allocated to a teacher (faculty or lab_assistant).
 * Strictly filters by actual teacher-course allocation records:
 * - user.assignedSubjectIds / user.assignedSubjectId
 * - user.teachingAssignments
 * - subject.facultyId === user.id
 * - subject.sectionFaculty[sec].facultyId === user.id
 * Never leaks unassigned subjects from the same department.
 */
export function getAllocatedSubjectsForTeacher(
  user: UserProfile | null | undefined,
  subjects: Subject[],
  departments?: DepartmentInfo[]
): Subject[] {
  if (!user || !Array.isArray(subjects)) return [];

  // Enrich user's department name from departments list if missing on user profile
  let enrichedUser = user;
  if ((!user.department || !user.departmentCode) && Array.isArray(departments) && departments.length > 0) {
    const uCode = normalize(user.departmentCode);
    const uName = normalize(user.department);
    const matchedDept = departments.find(
      d => (uCode && normalize(d.code) === uCode) || (uName && normalize(d.name) === uName)
    );
    if (matchedDept) {
      enrichedUser = {
        ...user,
        departmentCode: user.departmentCode || matchedDept.code,
        department: user.department || matchedDept.name
      };
    }
  }

  return subjects.filter(sub =>
    isSubjectOperationAuthorized(enrichedUser, 'faculty', sub.id, subjects).authorized
  );
}

