import { StudentRecord } from '../services/firestore/students';
import { UserProfile, DepartmentInfo } from '../types';

export interface UnifiedStudentRecord {
  id: string;
  userId: string;
  name: string;
  email: string;
  rollNumber: string;
  usn: string;
  departmentCode: string;
  departmentName: string;
  semester: number;
  section: string;
  currentAcademicYear?: string;
  admissionYear?: number;
  status: string;
}

/**
 * Resolves authoritative department code and display name from any academic record.
 * Handles diverse schema variations:
 * - Direct codes (e.g. 'CSE', 'EEE', 'ECE')
 * - Prefixed IDs (e.g. 'dept-cse', 'dept-eee')
 * - Full Department names (e.g. 'Computer Science & Engineering' vs 'Computer Science and Engineering')
 * - Document IDs from Firestore
 */
export function resolveDepartmentInfo(
  deptCodeInput?: string,
  deptIdInput?: string,
  deptNameInput?: string,
  departmentsList: DepartmentInfo[] = []
): { code: string; name: string } {
  const normCode = (deptCodeInput || '').replace(/^dept-/i, '').trim().toUpperCase();
  const normId = (deptIdInput || '').trim();
  const normName = (deptNameInput || '').trim().toLowerCase();

  // 1. Check exact department code match against registered departments
  if (normCode && normCode !== 'UNASSIGNED') {
    const match = departmentsList.find(d => (d.code || '').toUpperCase() === normCode);
    if (match) return { code: match.code.toUpperCase(), name: match.name };
  }

  // 2. Check department ID against registered departments
  if (normId && normId.toLowerCase() !== 'unassigned') {
    const match = departmentsList.find(
      d => d.id === normId ||
           (d.code || '').toUpperCase() === normId.toUpperCase() ||
           d.id === `dept-${normId.toLowerCase()}`
    );
    if (match) return { code: match.code.toUpperCase(), name: match.name };

    // Also strip dept- prefix if any
    const strippedId = normId.replace(/^dept-/i, '').toUpperCase();
    const matchStripped = departmentsList.find(d => (d.code || '').toUpperCase() === strippedId);
    if (matchStripped) return { code: matchStripped.code.toUpperCase(), name: matchStripped.name };
  }

  // 3. Check department name against registered departments
  if (normName && !normName.includes('unassigned')) {
    const cleanQuery = normName.replace('&', 'and');
    const match = departmentsList.find(d => {
      const dName = (d.name || '').toLowerCase();
      const dClean = dName.replace('&', 'and');
      return (
        dName === normName ||
        dClean === cleanQuery ||
        dName.includes(normName) ||
        normName.includes(dName)
      );
    });
    if (match) return { code: match.code.toUpperCase(), name: match.name };
  }

  // 4. Return valid non-empty candidate if resolved
  if (normCode && normCode !== 'UNASSIGNED') {
    return {
      code: normCode,
      name: deptNameInput || (normCode === 'EEE' ? 'Electrical & Electronics Engineering' : normCode === 'CSE' ? 'Computer Science & Engineering' : `${normCode} Department`)
    };
  }

  if (normId && normId.toLowerCase() !== 'unassigned') {
    const cleaned = normId.replace(/^dept-/i, '').toUpperCase();
    return {
      code: cleaned,
      name: deptNameInput || `${cleaned} Department`
    };
  }

  return { code: 'UNASSIGNED', name: deptNameInput || 'Unassigned Department' };
}

/**
 * Collects and unifies all valid student records from both 'students' and 'users' collections.
 * 
 * Strict invariants:
 * 1. ZERO mock or hardcoded student records.
 * 2. Faculty, HOD, Lab Assistant, and Admin accounts are NEVER counted as students.
 * 3. Inactive records (status === 'inactive') are omitted.
 * 4. Deduplicates cross-collection records by UID, email, and roll number so no student is counted twice.
 * 5. Robustly resolves student's academic department, semester, and section.
 */
export function getUnifiedStudents(
  students: StudentRecord[] = [],
  users: UserProfile[] = [],
  departments: DepartmentInfo[] = []
): UnifiedStudentRecord[] {
  const studentMap = new Map<string, UnifiedStudentRecord>();

  // Map of non-student user IDs and emails to prevent ever counting faculty/admin as students
  const staffUids = new Set<string>();
  const staffEmails = new Set<string>();
  (users || []).forEach(u => {
    if (u.role && u.role !== 'student') {
      if (u.id) staffUids.add(u.id);
      if (u.email) staffEmails.add(u.email.toLowerCase().trim());
    }
  });

  // 1. Ingest valid records from 'students' collection
  (students || []).forEach(st => {
    if (!st || st.status === 'inactive') return;

    const sid = (st.userId || st.id || '').trim();
    const email = (st.email || '').toLowerCase().trim();
    const roll = (st.rollNumber || st.registrationNumber || '').trim();

    // Guard: Prevent counting staff/admin members
    if (sid && staffUids.has(sid)) return;
    if (email && staffEmails.has(email)) return;

    const key = sid || email || roll;
    if (!key) return;

    // Resolve Department
    const stRawCode = (st as any).departmentCode || '';
    const deptInfo = resolveDepartmentInfo(stRawCode, st.departmentId, st.departmentName, departments);

    const semNum = Number(st.semester) || 1;
    const sec = (st.section || 'A').trim();
    const admYear = st.admissionYear ? Number(st.admissionYear) : new Date().getFullYear();

    studentMap.set(key, {
      id: st.id || sid,
      userId: sid || st.id,
      name: st.name || (roll ? `Student (${roll})` : 'Enrolled Student'),
      email,
      rollNumber: roll,
      usn: roll,
      departmentCode: deptInfo.code,
      departmentName: deptInfo.name,
      semester: semNum,
      section: sec,
      currentAcademicYear: `${admYear} – ${admYear + 1}`,
      admissionYear: admYear,
      status: st.status || 'active'
    });
  });

  // 2. Ingest & Merge records from 'users' collection (strictly role === 'student')
  (users || []).forEach(u => {
    if (!u || u.role !== 'student' || u.status === 'inactive') return;

    const uid = (u.id || '').trim();
    const email = (u.email || '').toLowerCase().trim();
    const reg = (u.regId || '').trim();

    // Check if this student is already in studentMap by UID, email, or registration ID
    let matchedKey: string | null = null;
    if (uid && studentMap.has(uid)) matchedKey = uid;
    else if (email && studentMap.has(email)) matchedKey = email;
    else if (reg && studentMap.has(reg)) matchedKey = reg;

    // Resolve user's department
    const uRawCode = u.departmentCode || '';
    const uDeptName = u.department || '';
    const userDeptInfo = resolveDepartmentInfo(uRawCode, undefined, uDeptName, departments);

    const sem = Number(u.semester) || 1;
    const sec = (u.section || 'A').trim();

    if (matchedKey) {
      const existing = studentMap.get(matchedKey)!;

      // Update department if existing was UNASSIGNED and user has assigned department
      if (
        (!existing.departmentCode || existing.departmentCode === 'UNASSIGNED') &&
        userDeptInfo.code && userDeptInfo.code !== 'UNASSIGNED'
      ) {
        existing.departmentCode = userDeptInfo.code;
        existing.departmentName = userDeptInfo.name;
      }

      // Update semester / section if more specific
      if ((!existing.semester || existing.semester <= 1) && sem > 1) {
        existing.semester = sem;
      }
      if ((!existing.section || existing.section === 'A') && sec) {
        existing.section = sec;
      }

      // Update name if existing was generic placeholder
      if (u.name && (!existing.name || existing.name.includes('Enrolled Student'))) {
        existing.name = u.name;
      }

      if (u.currentAcademicYear) {
        existing.currentAcademicYear = u.currentAcademicYear;
      }
      if (u.admissionYear) {
        existing.admissionYear = Number(u.admissionYear);
      }
    } else {
      const key = uid || email || reg;
      if (key) {
        studentMap.set(key, {
          id: uid || key,
          userId: uid || key,
          name: u.name || (reg ? `Student (${reg})` : 'Enrolled Student'),
          email,
          rollNumber: reg,
          usn: reg,
          departmentCode: userDeptInfo.code,
          departmentName: userDeptInfo.name,
          semester: sem,
          section: sec,
          currentAcademicYear: u.currentAcademicYear,
          admissionYear: u.admissionYear ? Number(u.admissionYear) : new Date().getFullYear(),
          status: u.status || 'active'
        });
      }
    }
  });

  return Array.from(studentMap.values());
}

/**
 * Filters unified students based on caller role and active department selection.
 * - Admin:
 *   - When selectedDeptCode === 'all': sees all students institution-wide.
 *   - When selectedDeptCode is specific (e.g. 'CSE'): sees only students in CSE.
 * - HOD:
 *   - Strictly sees ONLY students belonging to their assigned department (userDeptCode).
 */
export function filterStudentsByDepartment(
  allStudents: UnifiedStudentRecord[],
  currentRole: string,
  userDeptCode: string,
  selectedDeptCode: string
): UnifiedStudentRecord[] {
  const isHod = currentRole === 'hod';
  const effectiveDept = isHod
    ? userDeptCode.toUpperCase().trim()
    : selectedDeptCode.toUpperCase().trim();

  if (!isHod && (effectiveDept === 'ALL' || !effectiveDept)) {
    return allStudents;
  }

  return allStudents.filter(st => {
    const stCode = (st.departmentCode || '').toUpperCase().trim();
    if (stCode === effectiveDept) return true;
    if (effectiveDept && (st.departmentName || '').toUpperCase().includes(effectiveDept)) return true;
    return false;
  });
}

/**
 * Calculates the authentic student count enrolled in a specific classroom (department + year/semester + section)
 * from deduplicated unified students.
 */
export function getClassroomStudentCount(
  unifiedStudents: UnifiedStudentRecord[],
  deptCode?: string,
  yearNumber?: number,
  semester?: number,
  section?: string
): number {
  const normDept = (deptCode || '').trim().toUpperCase();
  const normSec = (section || '').replace(/^Section\s+/i, '').trim().toUpperCase();

  return unifiedStudents.filter(st => {
    // 1. Department match
    if (normDept && normDept !== 'ALL') {
      const stDept = (st.departmentCode || '').trim().toUpperCase();
      if (stDept && stDept !== normDept) return false;
    }

    // 2. Semester / Year match
    if (semester && semester > 0) {
      if (st.semester !== semester) {
        return false;
      }
    } else if (yearNumber && yearNumber > 0) {
      if (Math.ceil((st.semester || 1) / 2) !== yearNumber) {
        return false;
      }
    }

    // 3. Section match
    if (normSec && normSec !== 'ALL') {
      const stSec = (st.section || '').replace(/^Section\s+/i, '').trim().toUpperCase();
      if (stSec && stSec !== normSec) {
        return false;
      }
    }

    return true;
  }).length;
}
