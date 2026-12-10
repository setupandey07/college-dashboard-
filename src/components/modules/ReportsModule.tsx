import React, { useState, useMemo, useEffect } from 'react';
import {
  BarChart3,
  CalendarCheck,
  Award,
  Compass,
  Users,
  User,
  Building2,
  LayoutDashboard,
  Download,
  Search,
  Eye,
  AlertTriangle,
  ChevronDown,
  RefreshCw,
  Sparkles,
  BarChart2,
  UserCheck,
  UserX,
  GraduationCap,
  FileCheck,
  X,
  Camera,
  Inbox
} from 'lucide-react';
import { useAcademicData } from '../../context/AcademicDataContext';
import { useAuth } from '../../context/AuthContext';
import {
  AttendanceSession,
  AssessmentRecord,
  DepartmentInfo
} from '../../types';
import { resolveStudentAttendance, computeAttendanceAggregate } from '../../lib/attendanceCalculations';
import {
  getUnifiedStudents,
  filterStudentsByDepartment,
  resolveDepartmentInfo,
  UnifiedStudentRecord
} from '../../lib/studentCalculations';

export type ReportTab =
  | 'attendance'
  | 'marks'
  | 'cia'
  | 'external'
  | 'class_performance'
  | 'student_performance'
  | 'faculty_report'
  | 'department_report'
  | 'overview';

interface ReportsModuleProps {
  initialTab?: string;
}

/**
 * Universal CSV Export Helper — Exports active database records
 */
function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const escapeCsv = (val: string | number | null | undefined) => {
    if (val === null || val === undefined) return '""';
    const s = String(val).replace(/"/g, '""');
    return `"${s}"`;
  };

  const csvContent = [
    headers.map(escapeCsv).join(','),
    ...rows.map(row => row.map(escapeCsv).join(','))
  ].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `${filename}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const ReportsModule: React.FC<ReportsModuleProps> = ({ initialTab }) => {
  const { currentRole, currentUser } = useAuth();
  const {
    departments,
    subjects,
    sections: dbSections,
    students,
    users,
    attendanceSessions,
    studentAttendance,
    personalAttendanceRecords,
    assessments,
    studentMarks
  } = useAcademicData();

  // Role Permissions
  const isAdmin = currentRole === 'admin';
  const isHod = currentRole === 'hod';
  const isFaculty = currentRole === 'faculty' || currentRole === 'lab_assistant';

  // Strict HOD & Staff Department Scoping
  const userDeptCode = (currentUser?.departmentCode || '').toUpperCase().trim();

  // Resolve Active Department
  // Admin defaults to 'all' (All Departments — institution-wide view)
  // HOD is strictly locked to their assigned department code
  const [selectedDeptCode, setSelectedDeptCode] = useState<string>(() => {
    if (isHod && userDeptCode && userDeptCode !== 'UNASSIGNED') {
      return userDeptCode;
    }
    if (isFaculty && userDeptCode && userDeptCode !== 'UNASSIGNED') {
      return userDeptCode;
    }
    if (isAdmin) {
      return 'all';
    }
    return userDeptCode && userDeptCode !== 'UNASSIGNED' ? userDeptCode : 'all';
  });

  // Keep HOD strictly locked to their assigned department
  useEffect(() => {
    if (isHod && userDeptCode && userDeptCode !== 'UNASSIGNED') {
      setSelectedDeptCode(userDeptCode);
    }
  }, [isHod, userDeptCode]);

  // Tab Navigation state
  const [activeTab, setActiveTab] = useState<ReportTab>(() => {
    if (initialTab === 'marks') return 'marks';
    if (initialTab === 'attendance') return 'attendance';
    if (initialTab === 'cia') return 'cia';
    if (initialTab === 'external') return 'external';
    if (initialTab === 'class_performance') return 'class_performance';
    if (initialTab === 'student_performance') return 'student_performance';
    if (initialTab === 'faculty_report') return 'faculty_report';
    if (initialTab === 'department_report') return 'department_report';
    if (initialTab === 'overview') return 'overview';
    return 'attendance';
  });

  useEffect(() => {
    if (initialTab) {
      const validTabs: ReportTab[] = [
        'attendance',
        'marks',
        'cia',
        'external',
        'class_performance',
        'student_performance',
        'faculty_report',
        'department_report',
        'overview'
      ];
      if (validTabs.includes(initialTab as ReportTab)) {
        setActiveTab(initialTab as ReportTab);
      }
    }
  }, [initialTab]);

  // -------------------------------------------------------------
  // DYNAMIC ACADEMIC FILTERS (Derived from real database relationships)
  // -------------------------------------------------------------
  const [academicYear, setAcademicYear] = useState<string>('2026 – 27');
  const [selectedSemester, setSelectedSemester] = useState<string>('all');
  const [selectedSection, setSelectedSection] = useState<string>('all');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('all');
  const [selectedFacultyId, setSelectedFacultyId] = useState<string>('all');
  const [selectedAssessmentType, setSelectedAssessmentType] = useState<string>('all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [searchFilter, setSearchFilter] = useState<string>('');

  const isAllDeptsSelected = selectedDeptCode === 'all' || !selectedDeptCode;

  // 1. Current Department Metadata from Firestore
  const currentDept = useMemo(() => {
    if (isAllDeptsSelected) {
      return {
        id: 'dept-all',
        code: 'ALL',
        name: 'All Departments (Institution-Wide)',
        hodName: 'Dean of Academic Affairs',
        hodEmail: 'dean.academics@academiccore.edu',
        facultyCount: users.filter(u => (u.role === 'faculty' || u.role === 'hod') && u.status !== 'inactive').length,
        studentCount: 0
      } as DepartmentInfo;
    }

    const match = departments.find(
      d => (d.code || '').toUpperCase() === selectedDeptCode.toUpperCase()
    );
    if (match) return match;

    const resolved = resolveDepartmentInfo(selectedDeptCode, undefined, undefined, departments);
    return {
      id: `dept-${selectedDeptCode.toLowerCase()}`,
      code: resolved.code,
      name: resolved.name,
      hodName: 'Unassigned',
      hodEmail: '',
      facultyCount: 0,
      studentCount: 0
    } as DepartmentInfo;
  }, [departments, selectedDeptCode, isAllDeptsSelected, users]);

  // 2. Real Sections strictly belonging to selected department (or all if institution-wide)
  const departmentSections = useMemo(() => {
    if (isAllDeptsSelected) {
      return (dbSections || []).filter(s => s.status !== 'inactive');
    }
    return (dbSections || []).filter(s => {
      if (s.status === 'inactive') return false;
      const sCode = (s.departmentCode || '').toUpperCase().trim();
      return sCode === selectedDeptCode.toUpperCase();
    });
  }, [dbSections, selectedDeptCode, isAllDeptsSelected]);

  // 3. Real Subjects strictly belonging to selected department (or all if institution-wide)
  const departmentSubjects = useMemo(() => {
    if (isAllDeptsSelected) {
      return subjects || [];
    }
    return (subjects || []).filter(s => {
      const sDeptCode = (s.departmentCode || '').toUpperCase().trim();
      const sDeptName = (s.department || '').toLowerCase().trim();
      const selCode = selectedDeptCode.toUpperCase();
      return (
        sDeptCode === selCode ||
        (selCode && sDeptName.includes(selCode.toLowerCase()))
      );
    });
  }, [subjects, selectedDeptCode, isAllDeptsSelected]);

  // 4. Subjects filtered by selected semester
  const availableSubjects = useMemo(() => {
    if (selectedSemester === 'all') return departmentSubjects;
    const semNum = Number(selectedSemester);
    return departmentSubjects.filter(s => !s.semester || s.semester === semNum);
  }, [departmentSubjects, selectedSemester]);

  // 5. Faculty members belonging to selected department (or all if institution-wide)
  const departmentFaculty = useMemo(() => {
    return (users || []).filter(u => {
      if (u.status === 'inactive') return false;
      const isTeacher = u.role === 'faculty' || u.role === 'lab_assistant' || u.role === 'hod';
      if (!isTeacher) return false;

      if (isAllDeptsSelected) return true;

      const uDeptCode = (u.departmentCode || '').toUpperCase().trim();
      const uDeptName = (u.department || '').toLowerCase().trim();
      const selCode = selectedDeptCode.toUpperCase();
      return (
        uDeptCode === selCode ||
        (selCode && uDeptName.includes(selCode.toLowerCase()))
      );
    });
  }, [users, selectedDeptCode, isAllDeptsSelected]);

  // 6. Unified genuine eligible students from both students and users collections
  const allEligibleStudents = useMemo(() => {
    return getUnifiedStudents(students, users, departments);
  }, [students, users, departments]);

  // Real Enrolled Students belonging to selected department / role scope
  const departmentStudents = useMemo(() => {
    return filterStudentsByDepartment(
      allEligibleStudents,
      currentRole,
      userDeptCode,
      selectedDeptCode
    );
  }, [allEligibleStudents, currentRole, userDeptCode, selectedDeptCode]);

  // Available sections dynamically derived from real department sections & student placements
  const availableSections = useMemo(() => {
    const secSet = new Set<string>();
    departmentSections.forEach(s => {
      if (s.sectionName) secSet.add(s.sectionName);
    });
    departmentStudents.forEach(st => {
      if (st.section) secSet.add(st.section);
    });
    return Array.from(secSet).sort();
  }, [departmentSections, departmentStudents]);

  // Academic year boundary helper
  const matchesAcademicYear = (dateStr?: string, yearFilter?: string): boolean => {
    if (!yearFilter || yearFilter === 'all') return true;
    if (!dateStr) return true;
    const startYr = parseInt(yearFilter.slice(0, 4), 10);
    if (isNaN(startYr)) return true;
    const startBound = `${startYr}-06-01`;
    const endBound = `${startYr + 1}-06-30`;
    return dateStr >= startBound && dateStr <= endBound;
  };

  // 7. Filtered Students matching active semester/section/search/academic year filters
  const filteredStudents = useMemo(() => {
    return departmentStudents.filter(st => {
      if (selectedSemester !== 'all' && st.semester && st.semester !== Number(selectedSemester)) {
        return false;
      }
      if (selectedSection !== 'all') {
        const secNorm = (st.section || '').replace(/^Section\s+/i, '').trim().toUpperCase();
        const selNorm = selectedSection.replace(/^Section\s+/i, '').trim().toUpperCase();
        if (secNorm && selNorm && secNorm !== selNorm && !selectedSection.includes(secNorm)) {
          return false;
        }
      }
      if (searchFilter.trim()) {
        const q = searchFilter.toLowerCase();
        const mName = (st.name || '').toLowerCase().includes(q);
        const mUsn = (st.usn || st.rollNumber || '').toLowerCase().includes(q);
        const mEmail = (st.email || '').toLowerCase().includes(q);
        if (!mName && !mUsn && !mEmail) return false;
      }
      return true;
    });
  }, [departmentStudents, selectedSemester, selectedSection, searchFilter]);

  // -------------------------------------------------------------
  // REAL ATTENDANCE SESSIONS FILTERING & DEDUPLICATION
  // -------------------------------------------------------------
  const filteredAttendanceSessions = useMemo(() => {
    const rawSessions = (attendanceSessions || []).filter(session => {
      // 1. Strict Department Scoping
      if (!isAllDeptsSelected) {
        const sessDeptCode = (session.departmentCode || '').toUpperCase().trim();
        const sessDeptName = (session.department || '').toLowerCase().trim();
        const selCode = selectedDeptCode.toUpperCase();
        const matchesDept =
          sessDeptCode === selCode ||
          (selCode && sessDeptName.includes(selCode.toLowerCase()));
        if (!matchesDept) return false;
      }

      // 2. Academic Year Filter
      if (academicYear !== 'all' && session.date && !matchesAcademicYear(session.date, academicYear)) {
        return false;
      }

      // 3. Semester Filter
      if (selectedSemester !== 'all' && session.semester && session.semester !== Number(selectedSemester)) {
        return false;
      }

      // 4. Section Filter
      if (selectedSection !== 'all') {
        const sSec = (session.section || '').replace(/^Section\s+/i, '').trim().toUpperCase();
        const selSec = selectedSection.replace(/^Section\s+/i, '').trim().toUpperCase();
        if (sSec && selSec && sSec !== selSec && !selectedSection.includes(sSec)) {
          return false;
        }
      }

      // 5. Subject Filter
      if (selectedSubjectId !== 'all') {
        if (session.subjectId !== selectedSubjectId && session.subjectCode !== selectedSubjectId) {
          return false;
        }
      }

      // 6. Faculty Filter
      if (selectedFacultyId !== 'all' && session.facultyId && session.facultyId !== selectedFacultyId) {
        return false;
      }

      // 7. Date Range Filter
      if (session.date) {
        if (startDate && session.date < startDate) return false;
        if (endDate && session.date > endDate) return false;
      }

      return true;
    });

    // Deduplicate by session ID or date+slot+subject
    const deduplicated: AttendanceSession[] = [];
    const seenKeys = new Set<string>();

    for (const s of rawSessions) {
      const key = s.id || `${s.date}_${s.slot || s.time}_${s.subjectCode || s.subjectId}_${s.section}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        deduplicated.push(s);
      }
    }

    return deduplicated.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [
    attendanceSessions,
    selectedDeptCode,
    isAllDeptsSelected,
    academicYear,
    selectedSemester,
    selectedSection,
    selectedSubjectId,
    selectedFacultyId,
    startDate,
    endDate
  ]);

  // -------------------------------------------------------------
  // REAL ASSESSMENTS & MARKS FILTERING
  // -------------------------------------------------------------
  const filteredAssessments = useMemo(() => {
    return (assessments || []).filter(ass => {
      // 1. Department Scope
      if (!isAllDeptsSelected) {
        const assDeptCode = (ass.departmentCode || '').toUpperCase().trim();
        const matchesDept =
          assDeptCode === selectedDeptCode.toUpperCase() ||
          (selectedDeptCode && (ass.subjectCode || '').toUpperCase().includes(selectedDeptCode.toUpperCase()));
        if (!matchesDept) return false;
      }

      // 2. Academic Year Filter
      if (academicYear !== 'all' && ass.date && !matchesAcademicYear(ass.date, academicYear)) {
        return false;
      }

      // 3. Semester Filter
      if (selectedSemester !== 'all' && ass.semester && ass.semester !== Number(selectedSemester)) {
        return false;
      }

      // 4. Section Filter
      if (selectedSection !== 'all') {
        const aSec = (ass.section || '').replace(/^Section\s+/i, '').trim().toUpperCase();
        const selSec = selectedSection.replace(/^Section\s+/i, '').trim().toUpperCase();
        if (aSec && selSec && aSec !== selSec && !selectedSection.includes(aSec)) {
          return false;
        }
      }

      // 5. Subject Filter
      if (selectedSubjectId !== 'all') {
        if (ass.subjectId !== selectedSubjectId && ass.subjectCode !== selectedSubjectId) {
          return false;
        }
      }

      // 6. Faculty Filter
      if (selectedFacultyId !== 'all' && ass.facultyId && ass.facultyId !== selectedFacultyId) {
        return false;
      }

      // 7. Assessment Type Filter
      if (selectedAssessmentType !== 'all') {
        if (ass.assessmentType !== selectedAssessmentType) return false;
      }

      // 8. Date Range Filter
      if (ass.date) {
        if (startDate && ass.date < startDate) return false;
        if (endDate && ass.date > endDate) return false;
      }

      return true;
    });
  }, [
    assessments,
    selectedDeptCode,
    isAllDeptsSelected,
    academicYear,
    selectedSemester,
    selectedSection,
    selectedSubjectId,
    selectedFacultyId,
    selectedAssessmentType,
    startDate,
    endDate
  ]);

  // Filtered Student Marks records from Firestore 'studentMarks'
  const filteredStudentMarks = useMemo(() => {
    return (studentMarks || []).filter(sm => {
      if (!isAllDeptsSelected) {
        const smDeptCode = (sm.departmentCode || '').toUpperCase().trim();
        const matchesDept =
          smDeptCode === selectedDeptCode.toUpperCase() ||
          (selectedDeptCode && (sm.subjectCode || '').toUpperCase().includes(selectedDeptCode.toUpperCase()));
        if (!matchesDept) return false;
      }

      if (selectedSemester !== 'all' && sm.semester && sm.semester !== Number(selectedSemester)) {
        return false;
      }

      if (selectedSection !== 'all') {
        const smSec = (sm.section || '').replace(/^Section\s+/i, '').trim().toUpperCase();
        const selSec = selectedSection.replace(/^Section\s+/i, '').trim().toUpperCase();
        if (smSec && selSec && smSec !== selSec && !selectedSection.includes(smSec)) {
          return false;
        }
      }

      if (selectedSubjectId !== 'all') {
        if (sm.subjectId !== selectedSubjectId && sm.subjectCode !== selectedSubjectId) {
          return false;
        }
      }

      return true;
    });
  }, [studentMarks, selectedDeptCode, isAllDeptsSelected, selectedSemester, selectedSection, selectedSubjectId]);

  // -------------------------------------------------------------
  // METRIC CARDS CALCULATIONS (Computed 100% from Real Records)
  // -------------------------------------------------------------
  const summaryMetrics = useMemo(() => {
    // 1. Total Students
    const totalStudentsCount = filteredStudents.length;

    // Distinct Class Sections in scope
    const uniqueSecNames = new Set<string>();
    filteredStudents.forEach(st => {
      if (st.section) uniqueSecNames.add(st.section);
    });
    departmentSections.forEach(s => {
      if (s.sectionName) uniqueSecNames.add(s.sectionName);
    });
    const sectionsCount = uniqueSecNames.size;

    // 2. Real Attendance Calculations
    let totalPresentSum = 0;
    let totalPossibleSum = 0;
    const conductedCount = filteredAttendanceSessions.length;

    filteredAttendanceSessions.forEach(sess => {
      const pres = typeof sess.presentCount === 'number'
        ? sess.presentCount
        : (sess.records ? sess.records.filter(r => r.status === 'present').length : 0);
      const abs = typeof sess.absentCount === 'number'
        ? sess.absentCount
        : (sess.records ? sess.records.filter(r => r.status === 'absent').length : 0);
      const tot = typeof sess.totalStudents === 'number' && sess.totalStudents > 0
        ? sess.totalStudents
        : (pres + abs || (sess.records ? sess.records.length : 0));

      totalPresentSum += pres;
      totalPossibleSum += tot;
    });

    const overallAttendanceRate = totalPossibleSum > 0
      ? Number(((totalPresentSum / totalPossibleSum) * 100).toFixed(1))
      : 0;

    // 3. Shortage & Absent Students calculation from real records
    let shortageCount = 0;
    filteredStudents.forEach(st => {
      const stAttendance = resolveStudentAttendance(
        st.id,
        st.usn || st.rollNumber,
        filteredAttendanceSessions,
        studentAttendance,
        departmentSubjects,
        personalAttendanceRecords
      );
      const agg = computeAttendanceAggregate(stAttendance);
      if (agg.totalClasses > 0 && agg.percentage < 75) {
        shortageCount++;
      }
    });

    const shortagePercentage = totalStudentsCount > 0
      ? Number(((shortageCount / totalStudentsCount) * 100).toFixed(1))
      : 0;

    // 4. Marks Metrics (Average Internal, Average External)
    // Rule: Missing marks are not treated as zero; only calculate from genuine scores
    let internalScoresSum = 0;
    let internalCount = 0;
    let externalScoresSum = 0;
    let externalCount = 0;

    filteredAssessments.forEach(ass => {
      if (typeof ass.averageScore === 'number' && ass.maxMarks && ass.maxMarks > 0) {
        const pct = (ass.averageScore / ass.maxMarks) * 100;
        if (ass.assessmentType === ('External Examination' as any) || ass.assessmentType === 'End Sem') {
          externalScoresSum += pct;
          externalCount++;
        } else {
          internalScoresSum += pct;
          internalCount++;
        }
      }
    });

    if (internalCount === 0 && filteredStudentMarks.length > 0) {
      filteredStudentMarks.forEach(sm => {
        const entries = [sm.minor1, sm.minor2, sm.midSem].filter((m): m is number => typeof m === 'number');
        if (entries.length > 0) {
          const avg = entries.reduce((a, b) => a + b, 0) / entries.length;
          internalScoresSum += avg;
          internalCount++;
        }
        if (typeof sm.endSem === 'number') {
          externalScoresSum += sm.endSem;
          externalCount++;
        }
      });
    }

    const avgInternalMarks = internalCount > 0
      ? Number((internalScoresSum / internalCount).toFixed(1))
      : 0;

    const avgExternalMarks = externalCount > 0
      ? Number((externalScoresSum / externalCount).toFixed(1))
      : 0;

    return {
      totalStudents: totalStudentsCount,
      sectionsCount,
      overallAttendance: overallAttendanceRate,
      hasAttendanceData: totalPossibleSum > 0,
      classesConducted: conductedCount,
      deptAttendanceAvg: overallAttendanceRate,
      absentStudents: shortageCount,
      absentPercentage: shortagePercentage,
      avgInternal: avgInternalMarks,
      hasInternalMarks: internalCount > 0,
      avgExternal: avgExternalMarks,
      hasExternalMarks: externalCount > 0
    };
  }, [
    filteredStudents,
    departmentSections,
    filteredAttendanceSessions,
    studentAttendance,
    departmentSubjects,
    personalAttendanceRecords,
    filteredAssessments,
    filteredStudentMarks
  ]);

  // -------------------------------------------------------------
  // REAL ATTENDANCE BY SECTION BREAKDOWN (Middle Row Table & Chart)
  // -------------------------------------------------------------
  const sectionAttendanceBreakdown = useMemo(() => {
    const sectionNamesMap = new Map<string, { present: number; absent: number; sessionsCount: number }>();

    departmentSections.forEach(s => {
      if (s.sectionName) {
        sectionNamesMap.set(s.sectionName, { present: 0, absent: 0, sessionsCount: 0 });
      }
    });

    filteredAttendanceSessions.forEach(sess => {
      const secKey = sess.section || 'Unassigned';
      const existing = sectionNamesMap.get(secKey) || { present: 0, absent: 0, sessionsCount: 0 };
      const p = typeof sess.presentCount === 'number'
        ? sess.presentCount
        : (sess.records ? sess.records.filter(r => r.status === 'present').length : 0);
      const a = typeof sess.absentCount === 'number'
        ? sess.absentCount
        : (sess.records ? sess.records.filter(r => r.status === 'absent').length : 0);
      sectionNamesMap.set(secKey, {
        present: existing.present + p,
        absent: existing.absent + a,
        sessionsCount: existing.sessionsCount + 1
      });
    });

    const list: {
      section: string;
      present: number;
      absent: number;
      rate: number;
      compRate: number;
      hasData: boolean;
    }[] = [];

    sectionNamesMap.forEach((val, sec) => {
      const total = val.present + val.absent;
      const rate = total > 0 ? Number(((val.present / total) * 100).toFixed(0)) : 0;
      const compRate = total > 0 ? Number(((val.absent / total) * 100).toFixed(0)) : 0;
      list.push({
        section: sec,
        present: val.present,
        absent: val.absent,
        rate,
        compRate,
        hasData: total > 0
      });
    });

    return list.sort((a, b) => a.section.localeCompare(b.section));
  }, [departmentSections, filteredAttendanceSessions]);

  // -------------------------------------------------------------
  // INSTITUTION-WIDE DEPARTMENT BREAKDOWN (For Admin Department Report Tab)
  // -------------------------------------------------------------
  const allDepartmentsBreakdown = useMemo(() => {
    return departments.map(dept => {
      const deptCode = (dept.code || '').toUpperCase().trim();
      const deptStudents = allEligibleStudents.filter(st => {
        const stCode = (st.departmentCode || '').toUpperCase().trim();
        return stCode === deptCode || (dept.name && (st.departmentName || '').toLowerCase().includes(dept.name.toLowerCase()));
      });

      const deptFaculty = (users || []).filter(u => {
        if (u.status === 'inactive') return false;
        const isTeacher = u.role === 'faculty' || u.role === 'lab_assistant' || u.role === 'hod';
        const uCode = (u.departmentCode || '').toUpperCase().trim();
        return isTeacher && (uCode === deptCode || (dept.name && (u.department || '').toLowerCase().includes(dept.name.toLowerCase())));
      });

      const deptSubs = (subjects || []).filter(s => {
        const sCode = (s.departmentCode || '').toUpperCase().trim();
        return sCode === deptCode || (dept.name && (s.department || '').toLowerCase().includes(dept.name.toLowerCase()));
      });

      const deptSecs = (dbSections || []).filter(s => {
        if (s.status === 'inactive') return false;
        return (s.departmentCode || '').toUpperCase().trim() === deptCode;
      });

      const deptSessions = (attendanceSessions || []).filter(s => {
        const sCode = (s.departmentCode || '').toUpperCase().trim();
        return sCode === deptCode;
      });

      let presSum = 0;
      let totSum = 0;
      deptSessions.forEach(s => {
        const p = typeof s.presentCount === 'number' ? s.presentCount : (s.records ? s.records.filter(r => r.status === 'present').length : 0);
        const a = typeof s.absentCount === 'number' ? s.absentCount : (s.records ? s.records.filter(r => r.status === 'absent').length : 0);
        const t = typeof s.totalStudents === 'number' && s.totalStudents > 0 ? s.totalStudents : (p + a);
        presSum += p;
        totSum += t;
      });

      const avgAtt = totSum > 0 ? Number(((presSum / totSum) * 100).toFixed(1)) : 0;

      let shortage = 0;
      deptStudents.forEach(st => {
        const stAtt = resolveStudentAttendance(
          st.id,
          st.usn || st.rollNumber,
          deptSessions,
          studentAttendance,
          deptSubs,
          personalAttendanceRecords
        );
        const agg = computeAttendanceAggregate(stAtt);
        if (agg.totalClasses > 0 && agg.percentage < 75) {
          shortage++;
        }
      });

      return {
        id: dept.id,
        code: dept.code,
        name: dept.name,
        hodName: dept.hodName || 'Unassigned',
        studentCount: deptStudents.length,
        facultyCount: deptFaculty.length,
        subjectCount: deptSubs.length,
        sectionCount: deptSecs.length,
        sessionsCount: deptSessions.length,
        attendanceRate: avgAtt,
        shortageCount: shortage,
        hasAttendance: totSum > 0
      };
    });
  }, [departments, allEligibleStudents, users, subjects, dbSections, attendanceSessions, studentAttendance, personalAttendanceRecords]);

  // -------------------------------------------------------------
  // MODAL / DRILL-DOWN INSPECTION STATE
  // -------------------------------------------------------------
  const [inspectingSession, setInspectingSession] = useState<AttendanceSession | null>(null);
  const [inspectingAssessment, setInspectingAssessment] = useState<AssessmentRecord | null>(null);
  const [inspectingStudent, setInspectingStudent] = useState<any | null>(null);

  // Reset Filters Action
  const handleResetFilters = () => {
    setSelectedSemester('all');
    setSelectedSection('all');
    setSelectedSubjectId('all');
    setSelectedFacultyId('all');
    setSelectedAssessmentType('all');
    setStartDate('');
    setEndDate('');
    setSearchFilter('');
  };

  // Generate Report Action
  const [isGenerating, setIsGenerating] = useState(false);
  const handleGenerateReport = async () => {
    setIsGenerating(true);
    await new Promise(r => setTimeout(r, 400));
    setIsGenerating(false);
  };

  // -------------------------------------------------------------
  // ACCURATE CSV EXPORT HANDLERS (Exporting Active Database Results)
  // -------------------------------------------------------------
  const deptTag = isAllDeptsSelected ? 'ALL_DEPTS' : selectedDeptCode;

  const handleExportAttendanceRecords = () => {
    const headers = [
      'Date',
      'Time Slot',
      'Department',
      'Subject Code',
      'Subject Name',
      'Class Section',
      'Faculty Name',
      'Total Enrolled',
      'Present Count',
      'Absent Count',
      'Attendance Percentage',
      'Topic Covered'
    ];
    const rows = filteredAttendanceSessions.map(r => {
      const pres = typeof r.presentCount === 'number'
        ? r.presentCount
        : (r.records ? r.records.filter(rec => rec.status === 'present').length : 0);
      const abs = typeof r.absentCount === 'number'
        ? r.absentCount
        : (r.records ? r.records.filter(rec => rec.status === 'absent').length : 0);
      const tot = typeof r.totalStudents === 'number' && r.totalStudents > 0
        ? r.totalStudents
        : (pres + abs || (r.records ? r.records.length : 0));
      const pct = tot > 0 ? ((pres / tot) * 100).toFixed(1) : '0.0';
      return [
        r.date,
        r.slot || r.time || '',
        r.departmentCode || selectedDeptCode,
        r.subjectCode || '',
        r.subjectName,
        r.section,
        r.facultyName || '',
        tot,
        pres,
        abs,
        `${pct}%`,
        r.topicCovered || ''
      ];
    });
    downloadCsv(`Attendance_Records_${deptTag}_${new Date().toISOString().split('T')[0]}`, headers, rows);
  };

  const handleExportMarksReport = () => {
    const headers = [
      'Assessment ID',
      'Date',
      'Assessment Type',
      'Department',
      'Subject Code',
      'Subject Name',
      'Class Section',
      'Semester',
      'Max Marks',
      'Class Average',
      'Total Candidates'
    ];
    const rows = filteredAssessments.map(a => [
      a.id,
      a.date,
      a.assessmentType,
      a.departmentCode || selectedDeptCode,
      a.subjectCode,
      a.subjectName,
      a.section,
      a.semester,
      a.maxMarks,
      a.averageScore !== null && a.averageScore !== undefined ? a.averageScore : 'Not Entered',
      a.entries?.length || 0
    ]);
    downloadCsv(`Marks_Report_${deptTag}_${new Date().toISOString().split('T')[0]}`, headers, rows);
  };

  const handleExportCiaReport = () => {
    const headers = [
      'Subject Code',
      'Subject Name',
      'Department',
      'Class Section',
      'Minor 1 Logged',
      'Minor 2 Logged',
      'Mid Sem Logged',
      'Total CIA Assessments',
      'Average Score'
    ];
    const ciaAssessments = filteredAssessments.filter(
      a => a.assessmentType === 'Minor 1' || a.assessmentType === 'Minor 2' || a.assessmentType === 'Mid Sem'
    );
    const rows = availableSubjects.map(sub => {
      const subAss = ciaAssessments.filter(a => a.subjectId === sub.id || a.subjectCode === sub.code);
      const scored = subAss.filter(a => a.averageScore !== null && a.averageScore !== undefined);
      const avg = scored.length > 0
        ? (scored.reduce((acc, curr) => acc + (curr.averageScore as number), 0) / scored.length).toFixed(1)
        : 'Not Entered';
      return [
        sub.code,
        sub.name,
        sub.departmentCode || selectedDeptCode,
        sub.section || 'All Sections',
        subAss.filter(a => a.assessmentType === 'Minor 1').length,
        subAss.filter(a => a.assessmentType === 'Minor 2').length,
        subAss.filter(a => a.assessmentType === 'Mid Sem').length,
        subAss.length,
        avg
      ];
    });
    downloadCsv(`CIA_Report_${deptTag}_${new Date().toISOString().split('T')[0]}`, headers, rows);
  };

  const handleExportExternalReport = () => {
    const headers = [
      'Subject Code',
      'Subject Name',
      'Department',
      'Semester',
      'External Assessments Count',
      'Class Average'
    ];
    const extAssessments = filteredAssessments.filter(
      a => a.assessmentType === ('External Examination' as any) || a.assessmentType === 'End Sem'
    );
    const rows = availableSubjects.map(sub => {
      const subAss = extAssessments.filter(a => a.subjectId === sub.id || a.subjectCode === sub.code);
      const scored = subAss.filter(a => a.averageScore !== null && a.averageScore !== undefined);
      const avg = scored.length > 0
        ? (scored.reduce((acc, curr) => acc + (curr.averageScore as number), 0) / scored.length).toFixed(1)
        : 'Not Entered';
      return [
        sub.code,
        sub.name,
        sub.departmentCode || selectedDeptCode,
        sub.semester || 1,
        subAss.length,
        avg
      ];
    });
    downloadCsv(`External_Marks_Report_${deptTag}_${new Date().toISOString().split('T')[0]}`, headers, rows);
  };

  const handleExportStudentPerformance = () => {
    const headers = [
      'Roll Number',
      'Student Name',
      'USN',
      'Department',
      'Semester',
      'Class Section',
      'Overall Attendance %',
      'Attendance Standing'
    ];
    const rows = filteredStudents.map(st => {
      const stAtt = resolveStudentAttendance(
        st.id,
        st.usn || st.rollNumber,
        filteredAttendanceSessions,
        studentAttendance,
        departmentSubjects,
        personalAttendanceRecords
      );
      const agg = computeAttendanceAggregate(stAtt);
      return [
        st.rollNumber || '',
        st.name,
        st.usn || st.rollNumber || '',
        st.departmentCode || selectedDeptCode,
        st.semester || 1,
        st.section || 'A',
        agg.totalClasses > 0 ? `${agg.percentage}%` : 'No Sessions Recorded',
        agg.totalClasses > 0 ? (agg.percentage >= 75 ? 'Eligible' : 'Shortage Alert') : 'Pending Data'
      ];
    });
    downloadCsv(`Student_Performance_${deptTag}_${new Date().toISOString().split('T')[0]}`, headers, rows);
  };

  const handleExportFacultyReport = () => {
    const headers = [
      'Faculty Member',
      'Email',
      'Designation',
      'Department',
      'Assigned Courses',
      'Classes Conducted in Period'
    ];
    const rows = departmentFaculty.map(fac => {
      const facSessions = filteredAttendanceSessions.filter(s => s.facultyId === fac.id);
      return [
        fac.name,
        fac.email || '',
        fac.designation || 'Faculty Member',
        fac.departmentCode || selectedDeptCode,
        fac.assignedSubjectNames?.join(', ') || 'Department Core Elective',
        facSessions.length
      ];
    });
    downloadCsv(`Faculty_Report_${deptTag}_${new Date().toISOString().split('T')[0]}`, headers, rows);
  };

  const handleExportDepartmentReport = () => {
    if (isAllDeptsSelected) {
      const headers = [
        'Department Code',
        'Department Name',
        'HOD Name',
        'Student Enrollment',
        'Faculty Cadre',
        'Curriculum Courses',
        'Active Sections',
        'Classes Conducted',
        'Overall Attendance %',
        'Students Below 75%'
      ];
      const rows = allDepartmentsBreakdown.map(d => [
        d.code,
        d.name,
        d.hodName,
        d.studentCount,
        d.facultyCount,
        d.subjectCount,
        d.sectionCount,
        d.sessionsCount,
        d.hasAttendance ? `${d.attendanceRate}%` : 'No records yet',
        d.shortageCount
      ]);
      downloadCsv(`Institution_Departments_Report_${new Date().toISOString().split('T')[0]}`, headers, rows);
    } else {
      const headers = ['Metric', 'Count / Value', 'Department'];
      const rows = [
        ['Total Student Enrollment', departmentStudents.length, selectedDeptCode],
        ['Teaching Faculty Cadre', departmentFaculty.length, selectedDeptCode],
        ['Curriculum Courses Configured', departmentSubjects.length, selectedDeptCode],
        ['Class Sections Configured', departmentSections.length, selectedDeptCode],
        ['Classes Conducted in Selected Period', summaryMetrics.classesConducted, selectedDeptCode],
        ['Overall Department Attendance Rate', summaryMetrics.hasAttendanceData ? `${summaryMetrics.overallAttendance}%` : 'No records yet', selectedDeptCode],
        ['Students with Attendance Shortage (<75%)', summaryMetrics.absentStudents, selectedDeptCode]
      ];
      downloadCsv(`Department_Report_${selectedDeptCode}_${new Date().toISOString().split('T')[0]}`, headers, rows);
    }
  };

  const handleExportClassPerformance = () => {
    const headers = ['Class Section', 'Enrolled Students', 'Total Present Count', 'Total Absent Count', 'Attendance Percentage', 'Status'];
    const rows = sectionAttendanceBreakdown.map(sec => [
      sec.section,
      filteredStudents.filter(st => {
        const normSt = (st.section || '').replace(/^Section\s+/i, '').trim().toUpperCase();
        const normSec = sec.section.replace(/^Section\s+/i, '').trim().toUpperCase();
        return normSt === normSec || sec.section.includes(normSt);
      }).length,
      sec.present,
      sec.absent,
      sec.hasData ? `${sec.rate}%` : 'No Sessions',
      sec.hasData ? (sec.rate >= 75 ? 'Optimal' : 'Shortage') : 'No Sessions'
    ]);
    downloadCsv(`Class_Performance_${deptTag}_${new Date().toISOString().split('T')[0]}`, headers, rows);
  };

  return (
    <div className="space-y-6 pb-12">
      {/* ------------------------------------------------------------- */}
      {/* 1. TOP HEADER BANNER (Matching Reference Image) */}
      {/* ------------------------------------------------------------- */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        {/* Left: Dark green icon badge + Title + Subtitle */}
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-[#14382C] text-white flex items-center justify-center shrink-0 shadow-xs">
            <BarChart3 className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl sm:text-[26px] font-extrabold text-[#14382C] tracking-tight">
              Reports & Analytics
            </h1>
            <p className="text-xs sm:text-sm text-[#4D6D61] font-medium mt-0.5">
              {isAdmin
                ? 'Institutional academic reports, attendance, marks, and performance analytics across all departments.'
                : `Academic reports, attendance, marks, and performance analytics for ${currentDept.name}.`}
            </p>
          </div>
        </div>

        {/* Right: Department Selector Dropdown (Locked for HOD, Selectable for Admin) */}
        <div className="bg-white border border-[#D9E6DE] rounded-2xl px-4 py-2 shadow-xs shrink-0 min-w-[280px]">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#6F8B7F] block">
            Academic Scope
          </span>
          {isHod ? (
            <div className="flex items-center justify-between mt-0.5 text-xs font-bold text-[#14382C]">
              <span>
                {selectedDeptCode} — {currentDept.name}
              </span>
              <span className="text-[10px] bg-[#EAF5EF] text-[#166E52] border border-[#CDE5D7] px-2 py-0.5 rounded-full font-semibold shrink-0 ml-2">
                Authorized HOD
              </span>
            </div>
          ) : (
            <div className="relative mt-0.5">
              <select
                value={selectedDeptCode}
                onChange={e => setSelectedDeptCode(e.target.value)}
                className="w-full text-xs font-bold text-[#14382C] bg-transparent focus:outline-none cursor-pointer pr-6 appearance-none"
              >
                <option value="all">🏛️ All Departments (Institution-Wide)</option>
                {departments.map(d => (
                  <option key={d.code} value={d.code}>
                    {d.code} — {d.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-4 h-4 text-[#6F8B7F] absolute right-0 top-0.5 pointer-events-none" />
            </div>
          )}
        </div>
      </div>

      {/* Unassigned HOD Guard Callout */}
      {isHod && (!userDeptCode || userDeptCode === 'UNASSIGNED') && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl p-5 text-xs text-amber-900 flex items-center gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
          <div>
            <p className="font-bold text-sm">Department Assignment Required</p>
            <p className="text-amber-700 mt-0.5">
              Your HOD account is not yet assigned to an academic department code. Please ask the Institutional Administrator to allocate your designated discipline (e.g., CSE, EEE, ECE) to generate reports.
            </p>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* 2. TAB NAVIGATION (Pill Style Matching Reference Image) */}
      {/* ------------------------------------------------------------- */}
      <div className="bg-white/80 p-1.5 rounded-2xl border border-[#D9E6DE] flex items-center gap-1.5 overflow-x-auto shadow-xs">
        <button
          onClick={() => setActiveTab('attendance')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all shrink-0 cursor-pointer ${
            activeTab === 'attendance'
              ? 'bg-[#14382C] text-white shadow-xs'
              : 'text-[#4D6D61] hover:text-[#14382C] hover:bg-[#F4F8F6]'
          }`}
        >
          <CalendarCheck className="w-4 h-4" />
          <span>Attendance Report</span>
        </button>

        <button
          onClick={() => setActiveTab('marks')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all shrink-0 cursor-pointer ${
            activeTab === 'marks'
              ? 'bg-[#14382C] text-white shadow-xs'
              : 'text-[#4D6D61] hover:text-[#14382C] hover:bg-[#F4F8F6]'
          }`}
        >
          <Award className="w-4 h-4" />
          <span>Marks Report</span>
        </button>

        <button
          onClick={() => setActiveTab('cia')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all shrink-0 cursor-pointer ${
            activeTab === 'cia'
              ? 'bg-[#14382C] text-white shadow-xs'
              : 'text-[#4D6D61] hover:text-[#14382C] hover:bg-[#F4F8F6]'
          }`}
        >
          <FileCheck className="w-4 h-4" />
          <span>Internal / CIA Report</span>
        </button>

        <button
          onClick={() => setActiveTab('external')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all shrink-0 cursor-pointer ${
            activeTab === 'external'
              ? 'bg-[#14382C] text-white shadow-xs'
              : 'text-[#4D6D61] hover:text-[#14382C] hover:bg-[#F4F8F6]'
          }`}
        >
          <GraduationCap className="w-4 h-4" />
          <span>External Marks Report</span>
        </button>

        <button
          onClick={() => setActiveTab('class_performance')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all shrink-0 cursor-pointer ${
            activeTab === 'class_performance'
              ? 'bg-[#14382C] text-white shadow-xs'
              : 'text-[#4D6D61] hover:text-[#14382C] hover:bg-[#F4F8F6]'
          }`}
        >
          <Compass className="w-4 h-4" />
          <span>Class Performance</span>
        </button>

        <button
          onClick={() => setActiveTab('student_performance')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all shrink-0 cursor-pointer ${
            activeTab === 'student_performance'
              ? 'bg-[#14382C] text-white shadow-xs'
              : 'text-[#4D6D61] hover:text-[#14382C] hover:bg-[#F4F8F6]'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Student Summary</span>
        </button>

        <button
          onClick={() => setActiveTab('faculty_report')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all shrink-0 cursor-pointer ${
            activeTab === 'faculty_report'
              ? 'bg-[#14382C] text-white shadow-xs'
              : 'text-[#4D6D61] hover:text-[#14382C] hover:bg-[#F4F8F6]'
          }`}
        >
          <User className="w-4 h-4" />
          <span>Faculty Report</span>
        </button>

        <button
          onClick={() => setActiveTab('department_report')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all shrink-0 cursor-pointer ${
            activeTab === 'department_report'
              ? 'bg-[#14382C] text-white shadow-xs'
              : 'text-[#4D6D61] hover:text-[#14382C] hover:bg-[#F4F8F6]'
          }`}
        >
          <Building2 className="w-4 h-4" />
          <span>Department Report</span>
        </button>

        <button
          onClick={() => setActiveTab('overview')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all shrink-0 cursor-pointer ${
            activeTab === 'overview'
              ? 'bg-[#14382C] text-white shadow-xs'
              : 'text-[#4D6D61] hover:text-[#14382C] hover:bg-[#F4F8F6]'
          }`}
        >
          <LayoutDashboard className="w-4 h-4" />
          <span>Overview</span>
        </button>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* 3. DYNAMIC ACADEMIC FILTERS CARD (Matching Reference Image) */}
      {/* ------------------------------------------------------------- */}
      <div className="bg-white rounded-2xl border border-[#D9E6DE] p-4 sm:p-5 shadow-xs space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {/* Filter 1: Academic Year */}
          <div>
            <label className="text-[11px] font-bold text-[#4D6D61] block mb-1">
              Academic Year
            </label>
            <div className="relative">
              <select
                value={academicYear}
                onChange={e => setAcademicYear(e.target.value)}
                className="w-full text-xs font-semibold text-[#14382C] bg-[#F4F8F6] border border-[#D9E6DE] rounded-xl px-3 py-2.5 appearance-none focus:outline-none focus:ring-1 focus:ring-[#14382C] cursor-pointer"
              >
                <option value="all">All Academic Years</option>
                <option value="2026 – 27">2026 – 27 (Current)</option>
                <option value="2025 – 26">2025 – 26</option>
                <option value="2024 – 25">2024 – 25</option>
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[#6F8B7F] absolute right-3 top-3 pointer-events-none" />
            </div>
          </div>

          {/* Filter 2: Semester */}
          <div>
            <label className="text-[11px] font-bold text-[#4D6D61] block mb-1">
              Semester
            </label>
            <div className="relative">
              <select
                value={selectedSemester}
                onChange={e => setSelectedSemester(e.target.value)}
                className="w-full text-xs font-semibold text-[#14382C] bg-[#F4F8F6] border border-[#D9E6DE] rounded-xl px-3 py-2.5 appearance-none focus:outline-none focus:ring-1 focus:ring-[#14382C] cursor-pointer"
              >
                <option value="all">All Semesters</option>
                <option value="1">Semester 1 (1st Year)</option>
                <option value="2">Semester 2 (1st Year)</option>
                <option value="3">Semester 3 (2nd Year)</option>
                <option value="4">Semester 4 (2nd Year)</option>
                <option value="5">Semester 5 (3rd Year)</option>
                <option value="6">Semester 6 (3rd Year)</option>
                <option value="7">Semester 7 (4th Year)</option>
                <option value="8">Semester 8 (4th Year)</option>
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[#6F8B7F] absolute right-3 top-3 pointer-events-none" />
            </div>
          </div>

          {/* Filter 3: Class Section */}
          <div>
            <label className="text-[11px] font-bold text-[#4D6D61] block mb-1">
              Class Section
            </label>
            <div className="relative">
              <select
                value={selectedSection}
                onChange={e => setSelectedSection(e.target.value)}
                className="w-full text-xs font-semibold text-[#14382C] bg-[#F4F8F6] border border-[#D9E6DE] rounded-xl px-3 py-2.5 appearance-none focus:outline-none focus:ring-1 focus:ring-[#14382C] cursor-pointer"
              >
                <option value="all">All Sections</option>
                {availableSections.map(secName => (
                  <option key={secName} value={secName}>
                    {secName.startsWith('Section') ? secName : `Section ${secName}`}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[#6F8B7F] absolute right-3 top-3 pointer-events-none" />
            </div>
          </div>

          {/* Filter 4: Subject */}
          <div>
            <label className="text-[11px] font-bold text-[#4D6D61] block mb-1">
              Subject
            </label>
            <div className="relative">
              <select
                value={selectedSubjectId}
                onChange={e => setSelectedSubjectId(e.target.value)}
                className="w-full text-xs font-semibold text-[#14382C] bg-[#F4F8F6] border border-[#D9E6DE] rounded-xl px-3 py-2.5 appearance-none focus:outline-none focus:ring-1 focus:ring-[#14382C] cursor-pointer"
              >
                <option value="all">All Subjects</option>
                {availableSubjects.map(sub => (
                  <option key={sub.id} value={sub.id}>
                    {sub.code} — {sub.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[#6F8B7F] absolute right-3 top-3 pointer-events-none" />
            </div>
          </div>
        </div>

        {/* Second Filter Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-end pt-1">
          {/* Filter 5: Faculty */}
          <div>
            <label className="text-[11px] font-bold text-[#4D6D61] block mb-1">
              Faculty In-Charge
            </label>
            <div className="relative">
              <select
                value={selectedFacultyId}
                onChange={e => setSelectedFacultyId(e.target.value)}
                className="w-full text-xs font-semibold text-[#14382C] bg-[#F4F8F6] border border-[#D9E6DE] rounded-xl px-3 py-2.5 appearance-none focus:outline-none focus:ring-1 focus:ring-[#14382C] cursor-pointer"
              >
                <option value="all">All Faculty Members</option>
                {departmentFaculty.map(f => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[#6F8B7F] absolute right-3 top-3 pointer-events-none" />
            </div>
          </div>

          {/* Filter 6: Assessment Type */}
          <div>
            <label className="text-[11px] font-bold text-[#4D6D61] block mb-1">
              Assessment Type
            </label>
            <div className="relative">
              <select
                value={selectedAssessmentType}
                onChange={e => setSelectedAssessmentType(e.target.value)}
                className="w-full text-xs font-semibold text-[#14382C] bg-[#F4F8F6] border border-[#D9E6DE] rounded-xl px-3 py-2.5 appearance-none focus:outline-none focus:ring-1 focus:ring-[#14382C] cursor-pointer"
              >
                <option value="all">All Assessment Types</option>
                <option value="Minor 1">Minor 1 (CIA)</option>
                <option value="Minor 2">Minor 2 (CIA)</option>
                <option value="Mid Sem">Mid Semester Examination</option>
                <option value="End Sem">End Semester Examination</option>
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[#6F8B7F] absolute right-3 top-3 pointer-events-none" />
            </div>
          </div>

          {/* Filter 7: Date Range */}
          <div>
            <label className="text-[11px] font-bold text-[#4D6D61] block mb-1">
              Date Range
            </label>
            <div className="flex items-center gap-1.5 bg-[#F4F8F6] border border-[#D9E6DE] rounded-xl px-2.5 py-1.5">
              <CalendarCheck className="w-3.5 h-3.5 text-[#6F8B7F] shrink-0" />
              <input
                type="date"
                value={startDate}
                onChange={e => setStartDate(e.target.value)}
                className="w-full text-[11px] font-semibold text-[#14382C] bg-transparent focus:outline-none cursor-pointer"
              />
              <span className="text-[11px] text-[#6F8B7F]">→</span>
              <input
                type="date"
                value={endDate}
                onChange={e => setEndDate(e.target.value)}
                className="w-full text-[11px] font-semibold text-[#14382C] bg-transparent focus:outline-none cursor-pointer"
              />
            </div>
          </div>

          {/* Filter 8: Action Buttons */}
          <div className="flex items-center gap-2">
            <button
              onClick={handleGenerateReport}
              disabled={isGenerating}
              className="flex-1 bg-[#14382C] hover:bg-[#0E2920] text-white px-4 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-2 shadow-xs transition-all cursor-pointer"
            >
              <Sparkles className={`w-3.5 h-3.5 ${isGenerating ? 'animate-spin' : ''}`} />
              <span>{isGenerating ? 'Updating...' : 'Generate Report'}</span>
            </button>
            <button
              onClick={handleResetFilters}
              title="Reset all filters"
              className="p-2.5 text-[#6F8B7F] hover:text-[#14382C] hover:bg-[#F4F8F6] border border-[#D9E6DE] rounded-xl transition-all cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* 4. SUMMARY METRIC CARDS (Calculated 100% From Real Records) */}
      {/* ------------------------------------------------------------- */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {/* Card 1: Total Students (Blue) */}
        <div className="bg-white rounded-2xl border border-[#D9E6DE] p-4.5 shadow-xs flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-bold text-[#6F8B7F]">Total Students</p>
            <h3 className="text-2xl font-black text-[#14382C] tracking-tight">
              {summaryMetrics.totalStudents}
            </h3>
            <p className="text-[11px] text-[#6F8B7F] mt-0.5">
              Across {summaryMetrics.sectionsCount} Class Section{summaryMetrics.sectionsCount === 1 ? '' : 's'}
            </p>
          </div>
        </div>

        {/* Card 2: Overall Attendance (Mint Green) */}
        <div className="bg-white rounded-2xl border border-[#D9E6DE] p-4.5 shadow-xs flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[#ECFDF5] text-[#10B981] flex items-center justify-center shrink-0">
            <BarChart2 className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-bold text-[#6F8B7F]">Overall Attendance</p>
            <h3 className="text-2xl font-black text-[#14382C] tracking-tight">
              {summaryMetrics.hasAttendanceData ? `${summaryMetrics.overallAttendance}%` : 'No records yet'}
            </h3>
            <p className="text-[11px] font-bold text-[#10B981] mt-0.5 flex items-center gap-1">
              {summaryMetrics.hasAttendanceData ? 'Live database average' : 'No records available yet'}
            </p>
          </div>
        </div>

        {/* Card 3: Classes Conducted (Coral Pink) */}
        <div className="bg-white rounded-2xl border border-[#D9E6DE] p-4.5 shadow-xs flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[#FFF1F2] text-[#F43F5E] flex items-center justify-center shrink-0">
            <CalendarCheck className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-bold text-[#6F8B7F]">Classes Conducted</p>
            <h3 className="text-2xl font-black text-[#14382C] tracking-tight">
              {summaryMetrics.classesConducted}
            </h3>
            <p className="text-[11px] text-[#6F8B7F] mt-0.5">
              Sessions recorded in period
            </p>
          </div>
        </div>

        {/* Card 4: Avg. Attendance (Purple) */}
        <div className="bg-white rounded-2xl border border-[#D9E6DE] p-4.5 shadow-xs flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[#F5F3FF] text-[#8B5CF6] flex items-center justify-center shrink-0">
            <UserCheck className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-bold text-[#6F8B7F]">
              Avg. Attendance ({isAllDeptsSelected ? 'Institution' : selectedDeptCode})
            </p>
            <h3 className="text-2xl font-black text-[#14382C] tracking-tight">
              {summaryMetrics.hasAttendanceData ? `${summaryMetrics.deptAttendanceAvg}%` : 'No records yet'}
            </h3>
            <p className="text-[11px] font-bold text-[#10B981] mt-0.5 flex items-center gap-1">
              {isAllDeptsSelected ? 'Institution-wide rate' : 'Department rate'}
            </p>
          </div>
        </div>

        {/* Card 5: Absent Students / Shortage (Amber Orange) */}
        <div className="bg-white rounded-2xl border border-[#D9E6DE] p-4.5 shadow-xs flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[#FFFBEB] text-[#F59E0B] flex items-center justify-center shrink-0">
            <UserX className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-bold text-[#6F8B7F]">Students Below 75%</p>
            <h3 className="text-2xl font-black text-[#B45309] tracking-tight">
              {summaryMetrics.absentStudents}
            </h3>
            <p className="text-[11px] font-bold text-[#D97706] mt-0.5">
              {summaryMetrics.totalStudents > 0 ? `${summaryMetrics.absentPercentage}% of total` : 'No active shortage'}
            </p>
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* 5. TAB VIEW CONTENT (100% Real Database Driven) */}
      {/* ------------------------------------------------------------- */}

      {/* TAB 1: ATTENDANCE REPORT */}
      {activeTab === 'attendance' && (
        <div className="space-y-6">
          {/* Middle Row: Left Grouped Bar Chart + Right Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left Card: Attendance Overview (Grouped Bar Chart) */}
            <div className="lg:col-span-7 bg-white rounded-2xl border border-[#D9E6DE] p-5 sm:p-6 shadow-xs flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-[#EAF5EF] text-[#166E52] flex items-center justify-center">
                      <Building2 className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-[#14382C]">
                        Attendance Overview
                      </h3>
                      <p className="text-xs text-[#6F8B7F]">
                        Class-wise attendance percentage for the selected period
                      </p>
                    </div>
                  </div>

                  {/* Top-Right Legend */}
                  <div className="flex items-center gap-4 text-xs font-semibold">
                    <div className="flex items-center gap-1.5 text-[#14382C]">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#165B43]" />
                      <span>Present</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[#4D6D61]">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#A7F3D0]" />
                      <span>Absent</span>
                    </div>
                  </div>
                </div>

                {/* Real Data Grouped Bar Chart */}
                {sectionAttendanceBreakdown.length === 0 || !sectionAttendanceBreakdown.some(s => s.hasData) ? (
                  <div className="my-12 text-center py-10 border border-dashed border-[#D9E6DE] rounded-2xl bg-[#F9FCFA]">
                    <Inbox className="w-10 h-10 text-[#6F8B7F] mx-auto mb-2 opacity-50" />
                    <h4 className="text-sm font-bold text-[#14382C]">No attendance records available yet</h4>
                    <p className="text-xs text-[#6F8B7F] max-w-sm mx-auto mt-1">
                      No attendance sessions have been conducted yet for this department and selected date range.
                    </p>
                  </div>
                ) : (
                  <div className="mt-8 relative pt-2 pb-2">
                    {/* Y-axis gridlines and labels */}
                    <div className="relative h-56 w-full flex flex-col justify-between border-b border-[#E2E8F0] pr-2">
                      {[100, 75, 50, 25, 0].map(val => (
                        <div key={val} className="w-full flex items-center gap-3">
                          <span className="w-8 text-right text-[10px] font-bold text-[#94A3B8]">
                            {val}%
                          </span>
                          <div className="flex-1 border-t border-dashed border-[#F1F5F9]" />
                        </div>
                      ))}

                      {/* Bars Container */}
                      <div className="absolute left-11 right-2 inset-y-0 flex items-end justify-between px-2 sm:px-4">
                        {sectionAttendanceBreakdown.map(sec => (
                          <div
                            key={sec.section}
                            className="flex flex-col items-center gap-1.5 flex-1 max-w-[70px] group"
                          >
                            <div className="flex items-end gap-1 w-full justify-center h-48">
                              {/* Dark Green Bar: Present Rate */}
                              <div className="flex flex-col items-center w-5 sm:w-6">
                                <span className="text-[10px] font-bold text-[#14382C] mb-1">
                                  {sec.rate}%
                                </span>
                                <div
                                  style={{ height: `${(sec.rate / 100) * 160}px` }}
                                  className="w-full bg-[#165B43] rounded-t-sm transition-all group-hover:brightness-110 shadow-2xs"
                                />
                              </div>

                              {/* Mint Green Bar: Absent / Comp Rate */}
                              <div className="flex flex-col items-center w-5 sm:w-6">
                                <span className="text-[9px] font-semibold text-[#6F8B7F] mb-1">
                                  {sec.compRate}%
                                </span>
                                <div
                                  style={{ height: `${(sec.compRate / 100) * 160}px` }}
                                  className="w-full bg-[#A7F3D0] rounded-t-sm transition-all group-hover:brightness-95"
                                />
                              </div>
                            </div>

                            {/* Section Label */}
                            <span className="text-[11px] font-bold text-[#4D6D61] text-center truncate max-w-[75px] mt-2">
                              {sec.section}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right Card: Attendance Summary by Section Table */}
            <div className="lg:col-span-5 bg-white rounded-2xl border border-[#D9E6DE] p-5 sm:p-6 shadow-xs flex flex-col justify-between">
              <div>
                <h3 className="text-base font-bold text-[#14382C]">
                  Attendance Summary by Section
                </h3>

                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-[#EAF0EC] text-[11px] font-bold uppercase tracking-wider text-[#6F8B7F]">
                        <th className="py-2.5 font-bold">Section</th>
                        <th className="py-2.5 font-bold">Present</th>
                        <th className="py-2.5 font-bold">Absent</th>
                        <th className="py-2.5 font-bold text-right">Attendance %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F4F8F6] text-xs">
                      {sectionAttendanceBreakdown.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-6 text-center text-[#6F8B7F]">
                            No sections configured for this selection.
                          </td>
                        </tr>
                      ) : (
                        sectionAttendanceBreakdown.map(row => (
                          <tr key={row.section} className="hover:bg-[#F9FCFA] transition-colors">
                            <td className="py-3 font-semibold text-[#14382C]">{row.section}</td>
                            <td className="py-3 text-[#4D6D61] font-mono">{row.present}</td>
                            <td className="py-3 text-[#4D6D61] font-mono">{row.absent}</td>
                            <td className="py-3 text-right">
                              <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#EAF5EF] text-[#166E52] border border-[#CDE5D7]">
                                {row.hasData ? `${row.rate}%` : 'No sessions'}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Card: Detailed Attendance Records Table */}
          <div className="bg-white rounded-2xl border border-[#D9E6DE] p-5 sm:p-6 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-[#EAF5EF] text-[#166E52] flex items-center justify-center">
                  <Camera className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#14382C]">
                    Detailed Attendance Records
                  </h3>
                  <p className="text-xs text-[#6F8B7F]">
                    Individual class-wise attendance with verified roster counts
                  </p>
                </div>
              </div>

              {/* Working Download Report Button */}
              <button
                onClick={handleExportAttendanceRecords}
                disabled={filteredAttendanceSessions.length === 0}
                className="flex items-center gap-2 border border-[#D9E6DE] text-[#14382C] hover:bg-[#F4F8F6] disabled:opacity-50 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shadow-2xs cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#165B43]" />
                <span>Download Report</span>
              </button>
            </div>

            {/* Table */}
            {filteredAttendanceSessions.length === 0 ? (
              <div className="text-center py-12 border border-dashed border-[#D9E6DE] rounded-2xl bg-[#F9FCFA]">
                <CalendarCheck className="w-10 h-10 text-[#6F8B7F] mx-auto mb-2 opacity-50" />
                <h4 className="text-sm font-bold text-[#14382C]">No attendance records found</h4>
                <p className="text-xs text-[#6F8B7F] max-w-md mx-auto mt-1">
                  No class sessions match your selected department, semester, section, and date range filters.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-[#EAF0EC] bg-[#F9FCFA] text-[11px] font-bold text-[#6F8B7F] uppercase tracking-wider">
                      <th className="py-3 px-3">Date</th>
                      <th className="py-3 px-3">Time / Slot</th>
                      <th className="py-3 px-3">Department</th>
                      <th className="py-3 px-3">Subject</th>
                      <th className="py-3 px-3">Class Section</th>
                      <th className="py-3 px-3 text-center">Total Students</th>
                      <th className="py-3 px-3 text-center">Present</th>
                      <th className="py-3 px-3 text-center">Absent</th>
                      <th className="py-3 px-3 text-center">Attendance %</th>
                      <th className="py-3 px-3 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F4F8F6] text-xs">
                    {filteredAttendanceSessions.map(sess => {
                      const pres = typeof sess.presentCount === 'number'
                        ? sess.presentCount
                        : (sess.records ? sess.records.filter(r => r.status === 'present').length : 0);
                      const abs = typeof sess.absentCount === 'number'
                        ? sess.absentCount
                        : (sess.records ? sess.records.filter(r => r.status === 'absent').length : 0);
                      const tot = typeof sess.totalStudents === 'number' && sess.totalStudents > 0
                        ? sess.totalStudents
                        : (pres + abs || (sess.records ? sess.records.length : 0));
                      const rate = tot > 0 ? ((pres / tot) * 100).toFixed(1) : '0.0';

                      return (
                        <tr key={sess.id} className="hover:bg-[#F9FCFA] transition-colors">
                          <td className="py-3.5 px-3 font-medium text-[#14382C] whitespace-nowrap">
                            {sess.date}
                          </td>
                          <td className="py-3.5 px-3 text-[#4D6D61] whitespace-nowrap">
                            {sess.slot || sess.time || '—'}
                          </td>
                          <td className="py-3.5 px-3 font-bold text-[#166E52] whitespace-nowrap">
                            {sess.departmentCode || selectedDeptCode}
                          </td>
                          <td className="py-3.5 px-3 font-semibold text-[#14382C]">
                            {sess.subjectName} <span className="font-mono text-[10px] text-[#6F8B7F]">({sess.subjectCode})</span>
                          </td>
                          <td className="py-3.5 px-3 text-[#4D6D61] whitespace-nowrap font-medium">
                            {sess.section}
                          </td>
                          <td className="py-3.5 px-3 text-center font-mono text-[#14382C]">
                            {tot}
                          </td>
                          <td className="py-3.5 px-3 text-center font-mono text-[#166E52] font-semibold">
                            {pres}
                          </td>
                          <td className="py-3.5 px-3 text-center font-mono text-[#D97706] font-semibold">
                            {abs}
                          </td>
                          <td className="py-3.5 px-3 text-center">
                            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#EAF5EF] text-[#166E52] border border-[#CDE5D7]">
                              {rate}%
                            </span>
                          </td>
                          <td className="py-3.5 px-3 text-center">
                            <button
                              onClick={() => setInspectingSession(sess)}
                              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-semibold bg-[#EAF5EF] hover:bg-[#D9EFE2] text-[#165B43] border border-[#CDE5D7] transition-all cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>View</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: MARKS REPORT */}
      {activeTab === 'marks' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-[#D9E6DE] p-5 sm:p-6 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
              <div>
                <h3 className="text-base font-bold text-[#14382C]">
                  Academic Marks & Examination Records
                </h3>
                <p className="text-xs text-[#6F8B7F]">
                  Subject-wise assessment records across Minor 1, Minor 2, Mid Sem, End Sem, and External Examination
                </p>
              </div>
              <button
                onClick={handleExportMarksReport}
                disabled={filteredAssessments.length === 0}
                className="flex items-center gap-2 border border-[#D9E6DE] text-[#14382C] hover:bg-[#F4F8F6] disabled:opacity-50 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shadow-2xs cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#165B43]" />
                <span>Download Marks Report</span>
              </button>
            </div>

            {filteredAssessments.length === 0 ? (
              <div className="text-center py-12 border border-dashed border-[#D9E6DE] rounded-2xl bg-[#F9FCFA]">
                <Award className="w-10 h-10 text-[#6F8B7F] mx-auto mb-2 opacity-50" />
                <h4 className="text-sm font-bold text-[#14382C]">No assessment marks recorded</h4>
                <p className="text-xs text-[#6F8B7F] max-w-md mx-auto mt-1">
                  There are no saved assessments matching the active department and semester filters.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-[#EAF0EC] bg-[#F9FCFA] text-[11px] font-bold text-[#6F8B7F] uppercase tracking-wider">
                      <th className="py-3 px-3">Date</th>
                      <th className="py-3 px-3">Assessment Type</th>
                      <th className="py-3 px-3">Department</th>
                      <th className="py-3 px-3">Subject</th>
                      <th className="py-3 px-3">Class Section</th>
                      <th className="py-3 px-3 text-center">Max Marks</th>
                      <th className="py-3 px-3 text-center">Class Average</th>
                      <th className="py-3 px-3 text-center">Candidates</th>
                      <th className="py-3 px-3 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F4F8F6] text-xs">
                    {filteredAssessments.map(ass => (
                      <tr key={ass.id} className="hover:bg-[#F9FCFA] transition-colors">
                        <td className="py-3.5 px-3 text-[#14382C] font-medium">{ass.date}</td>
                        <td className="py-3.5 px-3">
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#EAF5EF] text-[#166E52] border border-[#CDE5D7]">
                            {ass.assessmentType}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 font-bold text-[#166E52]">
                          {ass.departmentCode || selectedDeptCode}
                        </td>
                        <td className="py-3.5 px-3 font-semibold text-[#14382C]">
                          {ass.subjectName} ({ass.subjectCode})
                        </td>
                        <td className="py-3.5 px-3 text-[#4D6D61]">{ass.section}</td>
                        <td className="py-3.5 px-3 text-center font-mono font-bold text-[#14382C]">
                          {ass.maxMarks}
                        </td>
                        <td className="py-3.5 px-3 text-center font-mono font-bold text-[#166E52]">
                          {ass.averageScore !== null && ass.averageScore !== undefined ? ass.averageScore : 'Not Entered'}
                        </td>
                        <td className="py-3.5 px-3 text-center font-mono text-[#4D6D61]">
                          {ass.entries?.length || 0}
                        </td>
                        <td className="py-3.5 px-3 text-center">
                          <button
                            onClick={() => setInspectingAssessment(ass)}
                            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-semibold bg-[#EAF5EF] hover:bg-[#D9EFE2] text-[#165B43] border border-[#CDE5D7] transition-all cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Inspect Marksheet</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: INTERNAL / CIA REPORT */}
      {activeTab === 'cia' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-[#D9E6DE] p-5 sm:p-6 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
              <div>
                <h3 className="text-base font-bold text-[#14382C]">
                  Continuous Internal Assessment (CIA) Dossier
                </h3>
                <p className="text-xs text-[#6F8B7F]">
                  Internal assessment eligibility audit, Minor 1, Minor 2, and Mid Sem cumulative results
                </p>
              </div>
              <button
                onClick={handleExportCiaReport}
                disabled={availableSubjects.length === 0}
                className="flex items-center gap-2 border border-[#D9E6DE] text-[#14382C] hover:bg-[#F4F8F6] disabled:opacity-50 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shadow-2xs cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#165B43]" />
                <span>Export CIA Report</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
              <div className="bg-[#F4F8F6] p-4 rounded-2xl border border-[#D9E6DE]">
                <p className="text-xs font-bold text-[#6F8B7F]">Average Internal Score</p>
                <h4 className="text-2xl font-black text-[#14382C] mt-1">
                  {summaryMetrics.hasInternalMarks ? `${summaryMetrics.avgInternal}%` : 'No Marks Yet'}
                </h4>
                <p className="text-[11px] text-[#4D6D61] mt-0.5">Across all enrolled departmental courses</p>
              </div>
              <div className="bg-[#F4F8F6] p-4 rounded-2xl border border-[#D9E6DE]">
                <p className="text-xs font-bold text-[#6F8B7F]">CIA Regulatory Threshold</p>
                <h4 className="text-2xl font-black text-[#166E52] mt-1">40% Minimum</h4>
                <p className="text-[11px] text-[#4D6D61] mt-0.5">Required for End Sem examination eligibility</p>
              </div>
              <div className="bg-[#F4F8F6] p-4 rounded-2xl border border-[#D9E6DE]">
                <p className="text-xs font-bold text-[#6F8B7F]">Internal Assessments Recorded</p>
                <h4 className="text-2xl font-black text-[#14382C] mt-1">
                  {filteredAssessments.filter(a => a.assessmentType === 'Minor 1' || a.assessmentType === 'Minor 2' || a.assessmentType === 'Mid Sem').length}
                </h4>
                <p className="text-[11px] text-[#4D6D61] mt-0.5">Minor 1, Minor 2, and Mid Sem records in DB</p>
              </div>
            </div>

            {availableSubjects.length === 0 ? (
              <div className="text-center py-10 text-xs text-[#6F8B7F]">No subjects available in this context.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-[#EAF0EC] bg-[#F9FCFA] text-[11px] font-bold text-[#6F8B7F] uppercase tracking-wider">
                      <th className="py-3 px-3">Subject</th>
                      <th className="py-3 px-3">Department</th>
                      <th className="py-3 px-3">Class Section</th>
                      <th className="py-3 px-3 text-center">Assessments Count</th>
                      <th className="py-3 px-3 text-center">Average Score</th>
                      <th className="py-3 px-3 text-center">Eligibility Standing</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F4F8F6] text-xs">
                    {availableSubjects.map(sub => {
                      const subAssessments = filteredAssessments.filter(
                        a => (a.subjectId === sub.id || a.subjectCode === sub.code) &&
                             (a.assessmentType === 'Minor 1' || a.assessmentType === 'Minor 2' || a.assessmentType === 'Mid Sem')
                      );
                      const scoredAssessments = subAssessments.filter(a => a.averageScore !== null && a.averageScore !== undefined);
                      const avgSum = scoredAssessments.reduce((acc, curr) => acc + (curr.averageScore as number), 0);
                      const classAvg = scoredAssessments.length > 0 ? (avgSum / scoredAssessments.length).toFixed(1) : 'Not Entered';

                      return (
                        <tr key={sub.id} className="hover:bg-[#F9FCFA] transition-colors">
                          <td className="py-3 px-3 font-semibold text-[#14382C]">
                            {sub.name} <span className="font-mono text-[#6F8B7F]">({sub.code})</span>
                          </td>
                          <td className="py-3 px-3 font-bold text-[#166E52]">
                            {sub.departmentCode || selectedDeptCode}
                          </td>
                          <td className="py-3 px-3 text-[#4D6D61]">{sub.section || 'All Sections'}</td>
                          <td className="py-3 px-3 text-center font-mono font-bold text-[#14382C]">
                            {subAssessments.length}
                          </td>
                          <td className="py-3 px-3 text-center font-mono font-bold text-[#166E52]">
                            {classAvg}
                          </td>
                          <td className="py-3 px-3 text-center">
                            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#EAF5EF] text-[#166E52] border border-[#CDE5D7]">
                              {subAssessments.length > 0 ? 'Audited' : 'Pending'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: EXTERNAL MARKS REPORT */}
      {activeTab === 'external' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-[#D9E6DE] p-5 sm:p-6 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
              <div>
                <h3 className="text-base font-bold text-[#14382C]">
                  External Examination & University Marksheet Audit
                </h3>
                <p className="text-xs text-[#6F8B7F]">
                  End semester theory & practical university examination results and pass percentage analysis
                </p>
              </div>
              <button
                onClick={handleExportExternalReport}
                disabled={availableSubjects.length === 0}
                className="flex items-center gap-2 border border-[#D9E6DE] text-[#14382C] hover:bg-[#F4F8F6] disabled:opacity-50 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shadow-2xs cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#165B43]" />
                <span>Export External Report</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
              <div className="bg-[#F4F8F6] p-4 rounded-2xl border border-[#D9E6DE]">
                <p className="text-xs font-bold text-[#6F8B7F]">External Average Score</p>
                <h4 className="text-2xl font-black text-[#14382C] mt-1">
                  {summaryMetrics.hasExternalMarks ? `${summaryMetrics.avgExternal}%` : 'No Marks Yet'}
                </h4>
                <p className="text-[11px] text-[#4D6D61] mt-0.5">End semester examination average</p>
              </div>
              <div className="bg-[#F4F8F6] p-4 rounded-2xl border border-[#D9E6DE]">
                <p className="text-xs font-bold text-[#6F8B7F]">External Assessments</p>
                <h4 className="text-2xl font-black text-[#166E52] mt-1">
                  {filteredAssessments.filter(a => a.assessmentType === ('External Examination' as any) || a.assessmentType === 'End Sem').length}
                </h4>
                <p className="text-[11px] text-[#4D6D61] mt-0.5">End Sem / External assessments recorded</p>
              </div>
              <div className="bg-[#F4F8F6] p-4 rounded-2xl border border-[#D9E6DE]">
                <p className="text-xs font-bold text-[#6F8B7F]">Courses In Scope</p>
                <h4 className="text-2xl font-black text-[#14382C] mt-1">
                  {availableSubjects.length}
                </h4>
                <p className="text-[11px] text-[#4D6D61] mt-0.5">Theory and laboratory modules</p>
              </div>
            </div>

            {availableSubjects.length === 0 ? (
              <div className="text-center py-10 text-xs text-[#6F8B7F]">No subjects available in this context.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-[#EAF0EC] bg-[#F9FCFA] text-[11px] font-bold text-[#6F8B7F] uppercase tracking-wider">
                      <th className="py-3 px-3">Subject</th>
                      <th className="py-3 px-3">Department</th>
                      <th className="py-3 px-3">Semester</th>
                      <th className="py-3 px-3 text-center">Assessments In DB</th>
                      <th className="py-3 px-3 text-center">Average Score</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F4F8F6] text-xs">
                    {availableSubjects.map(sub => {
                      const extAssessments = filteredAssessments.filter(
                        a => (a.subjectId === sub.id || a.subjectCode === sub.code) &&
                             (a.assessmentType === ('External Examination' as any) || a.assessmentType === 'End Sem')
                      );
                      const scoredAssessments = extAssessments.filter(a => a.averageScore !== null && a.averageScore !== undefined);
                      const avgSum = scoredAssessments.reduce((acc, curr) => acc + (curr.averageScore as number), 0);
                      const classAvg = scoredAssessments.length > 0 ? (avgSum / scoredAssessments.length).toFixed(1) : 'Not Entered';

                      return (
                        <tr key={sub.id} className="hover:bg-[#F9FCFA] transition-colors">
                          <td className="py-3 px-3 font-semibold text-[#14382C]">
                            {sub.name} <span className="font-mono text-[#6F8B7F]">({sub.code})</span>
                          </td>
                          <td className="py-3 px-3 font-bold text-[#166E52]">
                            {sub.departmentCode || selectedDeptCode}
                          </td>
                          <td className="py-3 px-3 text-[#4D6D61]">Sem {sub.semester || 1}</td>
                          <td className="py-3 px-3 text-center font-mono font-bold text-[#14382C]">
                            {extAssessments.length}
                          </td>
                          <td className="py-3 px-3 text-center font-mono font-bold text-[#166E52]">
                            {classAvg}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: CLASS PERFORMANCE */}
      {activeTab === 'class_performance' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-[#D9E6DE] p-5 sm:p-6 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
              <div>
                <h3 className="text-base font-bold text-[#14382C]">
                  Class & Section-Wise Academic Performance Analysis
                </h3>
                <p className="text-xs text-[#6F8B7F]">
                  Real-time section enrollment, attendance rates, and shortage indicators
                </p>
              </div>
              <button
                onClick={handleExportClassPerformance}
                disabled={sectionAttendanceBreakdown.length === 0}
                className="flex items-center gap-2 border border-[#D9E6DE] text-[#14382C] hover:bg-[#F4F8F6] disabled:opacity-50 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shadow-2xs cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#165B43]" />
                <span>Export Class Performance</span>
              </button>
            </div>

            {sectionAttendanceBreakdown.length === 0 ? (
              <div className="text-center py-10 text-xs text-[#6F8B7F]">No class sections configured for this selection yet.</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {sectionAttendanceBreakdown.map(sec => {
                  const secStudents = filteredStudents.filter(st => {
                    const normSt = (st.section || '').replace(/^Section\s+/i, '').trim().toUpperCase();
                    const normSec = sec.section.replace(/^Section\s+/i, '').trim().toUpperCase();
                    return normSt === normSec || sec.section.includes(normSt);
                  });

                  return (
                    <div key={sec.section} className="p-4 rounded-2xl border border-[#D9E6DE] bg-[#F9FCFA]">
                      <div className="flex items-center justify-between">
                        <h4 className="font-bold text-[#14382C]">{sec.section}</h4>
                        <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-[#EAF5EF] text-[#166E52] border border-[#CDE5D7]">
                          {sec.hasData ? `${sec.rate}% Attendance` : 'No Sessions'}
                        </span>
                      </div>
                      <div className="mt-3 space-y-1.5 text-xs text-[#4D6D61]">
                        <div className="flex justify-between">
                          <span>Enrolled Students:</span>
                          <strong className="font-mono text-[#14382C]">{secStudents.length}</strong>
                        </div>
                        <div className="flex justify-between">
                          <span>Total Present Logged:</span>
                          <strong className="font-mono text-[#14382C]">{sec.present}</strong>
                        </div>
                        <div className="flex justify-between">
                          <span>Total Absent Logged:</span>
                          <strong className="font-mono text-[#D97706]">{sec.absent}</strong>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 6: STUDENT PERFORMANCE (Student Summary) */}
      {activeTab === 'student_performance' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-[#D9E6DE] p-5 sm:p-6 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
              <div>
                <h3 className="text-base font-bold text-[#14382C]">
                  {isAllDeptsSelected ? 'Institution-Wide Student Roster' : `${currentDept.name} Student Roster`}
                </h3>
                <p className="text-xs text-[#6F8B7F]">
                  Attendance percentage, assessment results, and regulatory academic standing
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#6F8B7F] absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="Search student by name or USN..."
                    value={searchFilter}
                    onChange={e => setSearchFilter(e.target.value)}
                    className="text-xs pl-8 pr-3 py-2 bg-[#F4F8F6] border border-[#D9E6DE] rounded-xl focus:outline-none focus:ring-1 focus:ring-[#14382C] text-[#14382C]"
                  />
                </div>
                <button
                  onClick={handleExportStudentPerformance}
                  disabled={filteredStudents.length === 0}
                  className="flex items-center gap-1.5 border border-[#D9E6DE] text-[#14382C] hover:bg-[#F4F8F6] disabled:opacity-50 px-3 py-2 rounded-xl text-xs font-bold transition-all shadow-2xs cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#165B43]" />
                  <span>Export</span>
                </button>
              </div>
            </div>

            {filteredStudents.length === 0 ? (
              <div className="text-center py-12 border border-dashed border-[#D9E6DE] rounded-2xl bg-[#F9FCFA]">
                <Users className="w-10 h-10 text-[#6F8B7F] mx-auto mb-2 opacity-50" />
                <h4 className="text-sm font-bold text-[#14382C]">No students found</h4>
                <p className="text-xs text-[#6F8B7F] max-w-md mx-auto mt-1">
                  No enrolled students match your selected department, semester, and search criteria.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-[#EAF0EC] bg-[#F9FCFA] text-[11px] font-bold text-[#6F8B7F] uppercase tracking-wider">
                      <th className="py-3 px-3">Roll No</th>
                      <th className="py-3 px-3">Student Name</th>
                      <th className="py-3 px-3">USN</th>
                      <th className="py-3 px-3">Department</th>
                      <th className="py-3 px-3">Section</th>
                      <th className="py-3 px-3 text-center">Attendance Rate</th>
                      <th className="py-3 px-3 text-center">Regulatory Standing</th>
                      <th className="py-3 px-3 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F4F8F6] text-xs">
                    {filteredStudents.map(st => {
                      const stAtt = resolveStudentAttendance(
                        st.id,
                        st.usn || st.rollNumber,
                        filteredAttendanceSessions,
                        studentAttendance,
                        departmentSubjects,
                        personalAttendanceRecords
                      );
                      const agg = computeAttendanceAggregate(stAtt);
                      const isShortage = agg.totalClasses > 0 && agg.percentage < 75;

                      return (
                        <tr key={st.id} className="hover:bg-[#F9FCFA] transition-colors">
                          <td className="py-3 px-3 font-mono font-bold text-[#14382C]">
                            {st.rollNumber || '—'}
                          </td>
                          <td className="py-3 px-3 font-bold text-[#14382C]">
                            {st.name}
                          </td>
                          <td className="py-3 px-3 font-mono text-[#4D6D61]">
                            {st.usn || st.rollNumber || '—'}
                          </td>
                          <td className="py-3 px-3 font-bold text-[#166E52]">
                            {st.departmentCode || selectedDeptCode}
                          </td>
                          <td className="py-3 px-3 text-[#4D6D61]">
                            {st.section || '—'}
                          </td>
                          <td className="py-3 px-3 text-center">
                            {agg.totalClasses > 0 ? (
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                                  isShortage
                                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                                    : 'bg-[#EAF5EF] text-[#166E52] border-[#CDE5D7]'
                                }`}
                              >
                                {agg.percentage}%
                              </span>
                            ) : (
                              <span className="text-slate-400 font-mono text-[11px]">No sessions</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-center">
                            {agg.totalClasses > 0 ? (
                              <span
                                className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                  isShortage
                                    ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                    : 'bg-[#EAF5EF] text-[#166E52] border border-[#CDE5D7]'
                                }`}
                              >
                                {isShortage ? 'Shortage Alert' : 'Good Standing'}
                              </span>
                            ) : (
                              <span className="text-slate-400 font-mono text-[11px]">Pending</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-center">
                            <button
                              onClick={() => setInspectingStudent({ ...st, agg, stAtt })}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-semibold bg-[#EAF5EF] hover:bg-[#D9EFE2] text-[#165B43] border border-[#CDE5D7] transition-all cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Dossier</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 7: FACULTY REPORT */}
      {activeTab === 'faculty_report' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-[#D9E6DE] p-5 sm:p-6 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
              <div>
                <h3 className="text-base font-bold text-[#14382C]">
                  Department Faculty Teaching & Evaluation Dossier
                </h3>
                <p className="text-xs text-[#6F8B7F]">
                  Faculty assignments, course coverage, and sessions conducted in active period
                </p>
              </div>
              <button
                onClick={handleExportFacultyReport}
                disabled={departmentFaculty.length === 0}
                className="flex items-center gap-2 border border-[#D9E6DE] text-[#14382C] hover:bg-[#F4F8F6] disabled:opacity-50 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shadow-2xs cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#165B43]" />
                <span>Export Faculty Report</span>
              </button>
            </div>

            {departmentFaculty.length === 0 ? (
              <div className="text-center py-10 text-xs text-[#6F8B7F]">No faculty members registered for this department.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-[#EAF0EC] bg-[#F9FCFA] text-[11px] font-bold text-[#6F8B7F] uppercase tracking-wider">
                      <th className="py-3 px-3">Faculty Member</th>
                      <th className="py-3 px-3">Department</th>
                      <th className="py-3 px-3">Designation</th>
                      <th className="py-3 px-3">Assigned Courses</th>
                      <th className="py-3 px-3 text-center">Classes Conducted</th>
                      <th className="py-3 px-3 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F4F8F6] text-xs">
                    {departmentFaculty.map(fac => {
                      const facSessions = filteredAttendanceSessions.filter(s => s.facultyId === fac.id);
                      return (
                        <tr key={fac.id} className="hover:bg-[#F9FCFA] transition-colors">
                          <td className="py-3.5 px-3 font-bold text-[#14382C]">{fac.name}</td>
                          <td className="py-3.5 px-3 font-bold text-[#166E52]">{fac.departmentCode || selectedDeptCode}</td>
                          <td className="py-3.5 px-3 text-[#4D6D61]">{fac.designation || 'Faculty Member'}</td>
                          <td className="py-3.5 px-3 font-medium text-[#14382C]">
                            {fac.assignedSubjectNames?.join(', ') || 'Department Core Elective'}
                          </td>
                          <td className="py-3.5 px-3 text-center font-mono font-bold text-[#14382C]">
                            {facSessions.length}
                          </td>
                          <td className="py-3.5 px-3 text-center">
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              Active
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 8: DEPARTMENT REPORT */}
      {activeTab === 'department_report' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-[#D9E6DE] p-5 sm:p-6 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
              <div>
                <h3 className="text-base font-bold text-[#14382C]">
                  {isAllDeptsSelected
                    ? 'Institution-Wide Department Comparative Audit'
                    : `${selectedDeptCode} — ${currentDept.name} Comprehensive Department Report`}
                </h3>
                <p className="text-xs text-[#6F8B7F]">
                  Statutory institutional audit dossier for accreditation bodies (NAAC / NBA / NIRF)
                </p>
              </div>
              <button
                onClick={handleExportDepartmentReport}
                className="flex items-center gap-2 border border-[#D9E6DE] text-[#14382C] hover:bg-[#F4F8F6] px-3.5 py-2 rounded-xl text-xs font-bold transition-all shadow-2xs cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#165B43]" />
                <span>Export Department Report</span>
              </button>
            </div>

            {/* If Admin views All Departments, show cross-department comparison table */}
            {isAllDeptsSelected ? (
              <div className="overflow-x-auto mt-4">
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-[#EAF0EC] bg-[#F9FCFA] text-[11px] font-bold text-[#6F8B7F] uppercase tracking-wider">
                      <th className="py-3 px-3">Code</th>
                      <th className="py-3 px-3">Department Name</th>
                      <th className="py-3 px-3">HOD</th>
                      <th className="py-3 px-3 text-center">Enrolled Students</th>
                      <th className="py-3 px-3 text-center">Faculty Cadre</th>
                      <th className="py-3 px-3 text-center">Courses</th>
                      <th className="py-3 px-3 text-center">Classes Run</th>
                      <th className="py-3 px-3 text-center">Overall Attendance %</th>
                      <th className="py-3 px-3 text-center">Shortage (&lt;75%)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F4F8F6] text-xs">
                    {allDepartmentsBreakdown.map(dept => (
                      <tr key={dept.id} className="hover:bg-[#F9FCFA] transition-colors">
                        <td className="py-3.5 px-3 font-mono font-bold text-[#166E52]">{dept.code}</td>
                        <td className="py-3.5 px-3 font-semibold text-[#14382C]">{dept.name}</td>
                        <td className="py-3.5 px-3 text-[#4D6D61]">{dept.hodName}</td>
                        <td className="py-3.5 px-3 text-center font-mono font-bold text-[#14382C]">{dept.studentCount}</td>
                        <td className="py-3.5 px-3 text-center font-mono text-[#4D6D61]">{dept.facultyCount}</td>
                        <td className="py-3.5 px-3 text-center font-mono text-[#4D6D61]">{dept.subjectCount}</td>
                        <td className="py-3.5 px-3 text-center font-mono text-[#4D6D61]">{dept.sessionsCount}</td>
                        <td className="py-3.5 px-3 text-center">
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#EAF5EF] text-[#166E52] border border-[#CDE5D7]">
                            {dept.hasAttendance ? `${dept.attendanceRate}%` : 'No records yet'}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 text-center font-mono font-bold text-amber-700">
                          {dept.shortageCount}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-5">
                <div className="p-4 rounded-2xl border border-[#D9E6DE] bg-[#F4F8F6]">
                  <p className="text-xs font-bold text-[#6F8B7F]">Total Student Enrollment</p>
                  <h4 className="text-2xl font-black text-[#14382C] mt-1">{departmentStudents.length}</h4>
                  <p className="text-[11px] text-[#4D6D61] mt-0.5">Enrolled across departmental sections</p>
                </div>
                <div className="p-4 rounded-2xl border border-[#D9E6DE] bg-[#F4F8F6]">
                  <p className="text-xs font-bold text-[#6F8B7F]">Teaching Faculty Cadre</p>
                  <h4 className="text-2xl font-black text-[#14382C] mt-1">{departmentFaculty.length}</h4>
                  <p className="text-[11px] text-[#4D6D61] mt-0.5">Active faculty and in-charge staff</p>
                </div>
                <div className="p-4 rounded-2xl border border-[#D9E6DE] bg-[#F4F8F6]">
                  <p className="text-xs font-bold text-[#6F8B7F]">Curriculum Courses Configured</p>
                  <h4 className="text-2xl font-black text-[#14382C] mt-1">{departmentSubjects.length}</h4>
                  <p className="text-[11px] text-[#4D6D61] mt-0.5">Theory, lab, and integrated modules</p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 9: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-[#D9E6DE] p-5 sm:p-6 shadow-xs">
            <h3 className="text-base font-bold text-[#14382C]">
              Integrated Academic Performance & Governance Overview
            </h3>
            <p className="text-xs text-[#6F8B7F] mt-1">
              Holistic correlation between attendance adherence, continuous internal assessment, and external university results
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-5">
              <div className="p-4 rounded-2xl border border-[#D9E6DE] bg-[#F9FCFA]">
                <p className="text-xs font-bold text-[#6F8B7F]">Overall Attendance</p>
                <h4 className="text-2xl font-black text-[#166E52] mt-1">
                  {summaryMetrics.hasAttendanceData ? `${summaryMetrics.overallAttendance}%` : 'No records yet'}
                </h4>
                <p className="text-[11px] text-[#4D6D61] mt-0.5">
                  {summaryMetrics.hasAttendanceData ? 'Live database average' : 'No sessions recorded yet'}
                </p>
              </div>
              <div className="p-4 rounded-2xl border border-[#D9E6DE] bg-[#F9FCFA]">
                <p className="text-xs font-bold text-[#6F8B7F]">Students Requiring Attention</p>
                <h4 className="text-2xl font-black text-[#D97706] mt-1">{summaryMetrics.absentStudents}</h4>
                <p className="text-[11px] text-[#4D6D61] mt-0.5">Attendance below 75% threshold</p>
              </div>
              <div className="p-4 rounded-2xl border border-[#D9E6DE] bg-[#F9FCFA]">
                <p className="text-xs font-bold text-[#6F8B7F]">Classes Conducted</p>
                <h4 className="text-2xl font-black text-[#14382C] mt-1">{summaryMetrics.classesConducted}</h4>
                <p className="text-[11px] text-[#4D6D61] mt-0.5">In chosen academic timeframe</p>
              </div>
              <div className="p-4 rounded-2xl border border-[#D9E6DE] bg-[#F9FCFA]">
                <p className="text-xs font-bold text-[#6F8B7F]">Assessments Logged</p>
                <h4 className="text-2xl font-black text-[#166E52] mt-1">{filteredAssessments.length}</h4>
                <p className="text-[11px] text-[#4D6D61] mt-0.5">Minor 1, Minor 2, Mid Sem, End Sem</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* 6. MODALS FOR DRILL-DOWN INSPECTION */}
      {/* ------------------------------------------------------------- */}

      {/* Session Drill-down Modal */}
      {inspectingSession && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-white border border-[#D9E6DE] rounded-3xl p-6 max-w-xl w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#EAF0EC] pb-3">
              <div>
                <h3 className="font-extrabold text-base text-[#14382C]">
                  {inspectingSession.subjectName}
                </h3>
                <p className="text-xs text-[#6F8B7F]">
                  {inspectingSession.date} • {inspectingSession.slot || inspectingSession.time} • {inspectingSession.section}
                </p>
              </div>
              <button
                onClick={() => setInspectingSession(null)}
                className="p-1 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="bg-[#F4F8F6] p-3.5 rounded-2xl border border-[#D9E6DE]">
                <p className="text-[11px] font-bold text-[#6F8B7F]">Topic Covered</p>
                <p className="text-xs font-semibold text-[#14382C] mt-0.5">
                  {inspectingSession.topicCovered || 'Regular course curriculum lecture'}
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-[#EAF5EF] p-2.5 rounded-xl border border-[#CDE5D7]">
                  <p className="text-[10px] text-[#166E52] font-bold">Total Students</p>
                  <p className="text-base font-black text-[#14382C]">
                    {inspectingSession.totalStudents || ((inspectingSession.presentCount || 0) + (inspectingSession.absentCount || 0))}
                  </p>
                </div>
                <div className="bg-emerald-50 p-2.5 rounded-xl border border-emerald-200">
                  <p className="text-[10px] text-emerald-700 font-bold">Present Count</p>
                  <p className="text-base font-black text-emerald-800">{inspectingSession.presentCount || 0}</p>
                </div>
                <div className="bg-rose-50 p-2.5 rounded-xl border border-rose-200">
                  <p className="text-[10px] text-rose-700 font-bold">Absent Count</p>
                  <p className="text-base font-black text-rose-800">{inspectingSession.absentCount || 0}</p>
                </div>
              </div>

              {inspectingSession.classPhotoUrl && (
                <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                      <Camera className="w-3.5 h-3.5 text-emerald-600" />
                      Class Photo Evidence
                    </span>
                    <span className="text-[10px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-bold">
                      Verified
                    </span>
                  </div>
                  <img
                    src={inspectingSession.classPhotoUrl}
                    alt="Class attendance evidence"
                    loading="lazy"
                    decoding="async"
                    className="w-full h-40 object-cover rounded-xl border border-slate-200"
                  />
                </div>
              )}

              {/* Real Student Attendance Roster if recorded */}
              {inspectingSession.records && inspectingSession.records.length > 0 && (
                <div className="max-h-48 overflow-y-auto border border-[#EAF0EC] rounded-xl p-2 bg-[#F9FCFA]">
                  <p className="text-[11px] font-bold text-[#6F8B7F] mb-1.5 px-1">Session Attendance Roster:</p>
                  <div className="space-y-1">
                    {inspectingSession.records.map((rec, rIdx) => (
                      <div key={rIdx} className="flex items-center justify-between px-2 py-1 bg-white rounded-lg border border-[#EAF0EC] text-[11px]">
                        <span className="font-semibold text-[#14382C]">{rec.studentName} ({rec.usn})</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          rec.status === 'present' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                        }`}>
                          {rec.status.toUpperCase()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="pt-2 flex justify-end gap-2">
              <button
                onClick={() => setInspectingSession(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#14382C] text-white hover:bg-[#0E2920] cursor-pointer"
              >
                Close Inspection
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Marksheet Drill-down Modal */}
      {inspectingAssessment && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-white border border-[#D9E6DE] rounded-3xl p-6 max-w-2xl w-full shadow-2xl space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-[#EAF0EC] pb-3">
              <div>
                <h3 className="font-extrabold text-base text-[#14382C]">
                  {inspectingAssessment.assessmentType} Marksheet: {inspectingAssessment.subjectName}
                </h3>
                <p className="text-xs text-[#6F8B7F]">
                  Max Marks: {inspectingAssessment.maxMarks} • Section: {inspectingAssessment.section}
                </p>
              </div>
              <button
                onClick={() => setInspectingAssessment(null)}
                className="p-1 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto">
              {!inspectingAssessment.entries || inspectingAssessment.entries.length === 0 ? (
                <div className="text-center py-8 text-xs text-[#6F8B7F]">No individual marks entries logged for this assessment yet.</div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#EAF0EC] bg-[#F9FCFA] text-[11px] font-bold text-[#6F8B7F] uppercase">
                      <th className="py-2.5 px-3">Student Name</th>
                      <th className="py-2.5 px-3">USN / Roll</th>
                      <th className="py-2.5 px-3 text-center">Marks Obtained</th>
                      <th className="py-2.5 px-3 text-center">Grade</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F4F8F6]">
                    {inspectingAssessment.entries.map((e, idx) => (
                      <tr key={idx} className="hover:bg-[#F9FCFA]">
                        <td className="py-2.5 px-3 font-semibold text-[#14382C]">{e.studentName}</td>
                        <td className="py-2.5 px-3 font-mono text-[#6F8B7F]">{e.usn}</td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold text-[#14382C]">
                          {e.marksObtained !== null && e.marksObtained !== undefined ? `${e.marksObtained} / ${inspectingAssessment.maxMarks}` : 'Not Entered'}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#EAF5EF] text-[#166E52]">
                            {e.grade || (e.marksObtained !== null && e.marksObtained !== undefined && e.marksObtained >= (inspectingAssessment.maxMarks * 0.7) ? 'A' : 'B')}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="pt-2 flex justify-end">
              <button
                onClick={() => setInspectingAssessment(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#14382C] text-white hover:bg-[#0E2920] cursor-pointer"
              >
                Close Marksheet
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Student Dossier Modal */}
      {inspectingStudent && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-white border border-[#D9E6DE] rounded-3xl p-6 max-w-lg w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#EAF0EC] pb-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-[#14382C] text-white flex items-center justify-center font-bold text-sm">
                  {inspectingStudent.name?.charAt(0) || 'S'}
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-[#14382C]">{inspectingStudent.name}</h3>
                  <p className="text-xs text-[#6F8B7F]">USN: {inspectingStudent.usn || inspectingStudent.rollNumber || 'N/A'}</p>
                </div>
              </div>
              <button
                onClick={() => setInspectingStudent(null)}
                className="p-1 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-[#F4F8F6] p-3 rounded-xl border border-[#D9E6DE]">
                  <p className="text-[10px] text-[#6F8B7F] font-bold">Overall Attendance</p>
                  <p className="text-lg font-black text-[#166E52] mt-0.5">
                    {inspectingStudent.agg?.totalClasses > 0 ? `${inspectingStudent.agg.percentage}%` : 'No Classes Logged'}
                  </p>
                </div>
                <div className="bg-[#F4F8F6] p-3 rounded-xl border border-[#D9E6DE]">
                  <p className="text-[10px] text-[#6F8B7F] font-bold">Academic Standing</p>
                  <p className="text-lg font-black text-[#14382C] mt-0.5">
                    {inspectingStudent.agg?.isEligible ? 'Eligible' : 'Review Required'}
                  </p>
                </div>
              </div>

              <div className="p-3 bg-[#EAF5EF] rounded-xl border border-[#CDE5D7]">
                <p className="text-xs font-bold text-[#166E52]">Enrolled Academic Context</p>
                <p className="text-[11px] text-[#14382C] mt-0.5">
                  Semester {inspectingStudent.semester || '—'} • {inspectingStudent.section || 'Section Unassigned'} • {inspectingStudent.departmentCode || selectedDeptCode}
                </p>
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                onClick={() => setInspectingStudent(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#14382C] text-white hover:bg-[#0E2920] cursor-pointer"
              >
                Close Dossier
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
