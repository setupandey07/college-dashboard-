import React, { useState, useMemo, useRef, useEffect, useCallback, useDeferredValue } from 'react';
import {
  CalendarCheck,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Download,
  Filter,
  Users,
  Trash2,
  Edit3,
  RotateCcw,
  X,
  Camera,
  Image,
  Eye,
  ShieldCheck,
  Search,
  Building2,
  Calendar,
  Layers,
  ChevronRight,
  ExternalLink,
  Sparkles,
  Video,
  VideoOff,
  RefreshCw,
  Check,
  Upload,
  Info,
  AlertOctagon,
  BookOpen,
  FileText,
  BookMarked
} from 'lucide-react';
import { useAcademicData } from '../../context/AcademicDataContext';
import { useAuth } from '../../context/AuthContext';
import { StudentAttendanceStatus, AttendanceSession, Subject, MasterNote } from '../../types';
import { uploadAttendancePhoto } from '../../services/storage';
import { sortStudentsByRollNumber } from '../../lib/academicSort';
import { assertSubjectOperationAuthorized, isSubjectOperationAuthorized } from '../../lib/subjectSecurity';
import { FacultyAttendanceAssistPanel } from '../biometric/FacultyAttendanceAssistPanel';
import { AttendanceReconciliationResult } from '../biometric/facultyAttendanceLogic';
import {
  resolveStudentAttendance,
  computeAttendanceAggregate,
  getStudentPersonalAttendanceHistory
} from '../../lib/attendanceCalculations';
import { getSectionAssignedSubjects } from '../../lib/subjectSync';
import {
  TimetableDay,
  TimetableSlotConfig,
  ClassTimetable,
  DEFAULT_TIMETABLE_SLOTS,
  normalizeTimetableSlots
} from '../../services/firestore/timetables';

export interface AttendanceModuleProps {
  initialTab?: 'marking' | 'sessions' | 'studentView' | 'shortage' | 'myHistory' | 'myShortage' | 'missedCatchUp';
}

export const AttendanceModule: React.FC<AttendanceModuleProps> = ({ initialTab }) => {
  const { currentRole, currentUser, actualRole, isSimulatingRole } = useAuth();
  const {
    subjects,
    departments,
    sections,
    timetables,
    attendanceSessions,
    studentAttendance,
    personalAttendanceRecords,
    notes,
    markAttendance,
    deleteAttendanceSessionRecord,
    students,
    users,
    loadingState,
    errorState
  } = useAcademicData();

  const isTeacherOrAdmin =
    currentRole === 'faculty' ||
    currentRole === 'lab_assistant' ||
    currentRole === 'hod' ||
    currentRole === 'admin';

  const isFacultyUser = currentRole === 'faculty' || currentRole === 'lab_assistant';

  const userDeptCode = (currentUser?.departmentCode || '').toUpperCase().trim();

  // Active Navigation Tab: Students see personal views only
  const [activeTab, setActiveTab] = useState<
    'marking' | 'sessions' | 'studentView' | 'shortage' | 'myHistory' | 'myShortage' | 'missedCatchUp'
  >(initialTab || (isTeacherOrAdmin && actualRole !== 'student' ? 'marking' : 'studentView'));

  // Personal Attendance History Filter States
  const [historySearch, setHistorySearch] = useState('');
  const deferredHistorySearch = useDeferredValue(historySearch);
  const [historySubjectFilter, setHistorySubjectFilter] = useState('all');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'all' | 'present' | 'absent'>('all');

  // Missed Topics & Learning Catch-Up Filter States
  const [missedSearch, setMissedSearch] = useState('');
  const deferredMissedSearch = useDeferredValue(missedSearch);
  const [missedSubjectFilter, setMissedSubjectFilter] = useState('all');

  // SECTION FILTER: Strictly Database Sections (Section A, Section B)
  // Non-negotiable requirement: ONLY Section A and Section B. No fake C, D, or random numbers.
  const validSections = useMemo(() => {
    const list = Array.from(
      new Set([
        ...(sections || [])
          .map(s => s.sectionName)
          .filter(name => name === 'Section A' || name === 'Section B' || name === 'A' || name === 'B'),
        'Section A',
        'Section B'
      ])
    );
    // Normalize format
    return list.map(s => (s.startsWith('Section') ? s : `Section ${s}`));
  }, [sections]);

  // ATTENDANCE MARKING STATE
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>(subjects[0]?.id || '');
  const [date, setDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [slot, setSlot] = useState<string>('09:00 AM – 09:50 AM (Period 1)');
  const [section, setSection] = useState<string>('Section A');
  const [topicCovered, setTopicCovered] = useState<string>('');
  const [roster, setRoster] = useState<StudentAttendanceStatus[]>([]);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);

  // TIMETABLE AUTO-SELECTION STATE
  const [timetableMatchStatus, setTimetableMatchStatus] = useState<{
    found: boolean;
    message: string;
  } | null>(null);

  // CLASS PHOTO EVIDENCE STATE (Mandatory requirement)
  const [classPhoto, setClassPhoto] = useState<string | null>(null);
  const [classPhotoTimestamp, setClassPhotoTimestamp] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // FACE RECOGNITION ASSIST STATE (Optional AI assist; never auto-saves attendance)
  const [manuallyReviewedStudentIds, setManuallyReviewedStudentIds] = useState<Set<string>>(() => new Set());
  const [aiAssistReviewState, setAiAssistReviewState] = useState<{
    reconciliation: AttendanceReconciliationResult | null;
    ambiguousResultsReviewed: boolean;
    suggestionsApplied?: boolean;
    facultyAiApproved?: boolean;
  }>({ reconciliation: null, ambiguousResultsReviewed: false, suggestionsApplied: false, facultyAiApproved: false });

  // LIVE DEVICE CAMERA STATE (Requirement 4)
  const [isCameraModalOpen, setIsCameraModalOpen] = useState(false);
  const [isCameraLoading, setIsCameraLoading] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [capturedPhotoTemp, setCapturedPhotoTemp] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // SHORTAGE SECTION FILTER STATE (Requirement 3)
  const [shortageSubjectId, setShortageSubjectId] = useState<string>('all');
  const [shortageSection, setShortageSection] = useState<string>('all');

  // ATTENDANCE HISTORY FILTER STATES
  const [filterDept, setFilterDept] = useState<string>(
    isFacultyUser || currentRole === 'hod' ? userDeptCode : 'all'
  );
  const [filterYear, setFilterYear] = useState<string>('all');
  const [filterSection, setFilterSection] = useState<string>('all');
  const [filterSubject, setFilterSubject] = useState<string>('all');
  const [filterFaculty, setFilterFaculty] = useState<string>(
    isFacultyUser ? currentUser.id : 'all'
  );
  const [filterDate, setFilterDate] = useState<string>('');

  // DISPUTE VERIFICATION MODAL STATE
  const [verifyingSession, setVerifyingSession] = useState<AttendanceSession | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const showNotification = (type: 'success' | 'error', message: string) => {
    setNotification({ type, message });
    setTimeout(() => setNotification(null), 4000);
  };

  // Strict Role Verification from trusted database / auth context
  const isRealStudent = actualRole === 'student';
  const isStudentRole = currentRole === 'student' || isRealStudent;

  // Student specific class placement strictly from trusted user profile
  const studentDeptCode = currentUser?.departmentCode && currentUser.departmentCode !== 'UNASSIGNED'
    ? currentUser.departmentCode.trim().toUpperCase()
    : '';
  const studentDeptName = currentUser?.department && currentUser.department !== 'Unassigned Department'
    ? currentUser.department.trim()
    : '';
  const studentSem = Number(currentUser?.semester) || 0;
  const studentSec = (currentUser?.section || '').trim();
  const normalizedSec = studentSec.replace(/^Section\s+/i, '').trim().toUpperCase();
  const stuYear = studentSem > 0
    ? Math.ceil(studentSem / 2)
    : (currentUser?.currentAcademicYear ? Number(currentUser.currentAcademicYear.charAt(0)) : 1);

  // Student Section
  const mySection = useMemo(() => {
    if (!studentDeptCode) return undefined;
    return sections.find(s => {
      const secDeptCode = (s.departmentCode || '').toUpperCase().trim();
      const secDeptName = (s.departmentName || '').toLowerCase().trim();
      const deptMatch =
        secDeptCode === studentDeptCode ||
        (studentDeptName && secDeptName === studentDeptName.toLowerCase());
      if (!deptMatch) return false;
      if (stuYear > 0 && s.yearNumber !== stuYear) return false;
      if (normalizedSec) {
        const classSecNorm = (s.sectionName || '').replace(/^Section\s+/i, '').trim().toUpperCase();
        if (classSecNorm !== normalizedSec) return false;
      }
      return s.status !== 'inactive';
    });
  }, [sections, studentDeptCode, studentDeptName, stuYear, normalizedSec]);

  // Enrolled subjects strictly for student's department, year/semester, and section
  const myClassSubjects = useMemo(() => {
    if (!isStudentRole) return [];
    return getSectionAssignedSubjects(
      subjects,
      mySection || {
        departmentCode: studentDeptCode,
        departmentName: studentDeptName,
        yearNumber: stuYear,
        semester: studentSem > 0 ? studentSem : undefined,
        sectionName: studentSec || 'Section A'
      },
      studentDeptCode
    );
  }, [isStudentRole, subjects, mySection, studentDeptCode, studentDeptName, stuYear, studentSem, studentSec]);

  // Target student identity: ONLY authentic student sees their own records. Admin preview does not attach another student's data.
  const targetStudentId = isRealStudent ? currentUser.id : '';
  const targetRegId = isRealStudent ? currentUser.regId : '';

  // Authoritative real database attendance records: Isolated strictly to real student accounts across enrolled courses
  const displayedAttendance = useMemo(() => {
    if (!isRealStudent) return [];
    return resolveStudentAttendance(
      targetStudentId,
      targetRegId,
      attendanceSessions,
      studentAttendance,
      myClassSubjects,
      personalAttendanceRecords
    );
  }, [isRealStudent, targetStudentId, targetRegId, attendanceSessions, studentAttendance, myClassSubjects, personalAttendanceRecords]);

  // Aggregate Attendance Metrics
  const { totalClasses, attendedClasses: totalAttended, absentClasses: totalAbsent, percentage: overallPercentage } = useMemo(() => {
    return computeAttendanceAggregate(displayedAttendance);
  }, [displayedAttendance]);

  // Personal Shortage Subjects (<75%)
  const personalShortageSubjects = useMemo(() => {
    return isRealStudent ? displayedAttendance.filter(a => a.totalClasses > 0 && a.percentage < 75) : [];
  }, [isRealStudent, displayedAttendance]);

  // Personal Lecture Attendance History (Strictly only the student's records)
  const personalHistory = useMemo(() => {
    if (!isRealStudent) return [];
    return getStudentPersonalAttendanceHistory(
      targetStudentId,
      targetRegId,
      personalAttendanceRecords,
      attendanceSessions,
      myClassSubjects
    );
  }, [isRealStudent, targetStudentId, targetRegId, personalAttendanceRecords, attendanceSessions, myClassSubjects]);

  const filteredPersonalHistory = useMemo(() => {
    return personalHistory.filter(rec => {
      if (historyStatusFilter !== 'all' && rec.status !== historyStatusFilter) {
        return false;
      }
      if (historySubjectFilter !== 'all') {
        const subCode = (rec.subjectCode || rec.subjectId || '').trim().toUpperCase();
        if (subCode !== historySubjectFilter.trim().toUpperCase()) {
          return false;
        }
      }
      if (deferredHistorySearch.trim()) {
        const q = deferredHistorySearch.toLowerCase().trim();
        const topicMatch = (rec.topicCovered || '').toLowerCase().includes(q);
        const subMatch = (rec.subjectName || '').toLowerCase().includes(q) || (rec.subjectCode || '').toLowerCase().includes(q);
        const facMatch = (rec.facultyName || '').toLowerCase().includes(q);
        if (!topicMatch && !subMatch && !facMatch) return false;
      }
      return true;
    });
  }, [personalHistory, historyStatusFilter, historySubjectFilter, deferredHistorySearch]);

  // Missed Classes (Strictly personal attendance records where status === 'absent')
  const missedClasses = useMemo(() => {
    if (!isRealStudent) return [];
    return personalHistory.filter(r => r.status === 'absent');
  }, [isRealStudent, personalHistory]);

  const filteredMissedClasses = useMemo(() => {
    return missedClasses.filter(rec => {
      if (missedSubjectFilter !== 'all') {
        const subCode = (rec.subjectCode || rec.subjectId || '').trim().toUpperCase();
        if (subCode !== missedSubjectFilter.trim().toUpperCase()) {
          return false;
        }
      }
      if (deferredMissedSearch.trim()) {
        const q = deferredMissedSearch.toLowerCase().trim();
        const topicMatch = (rec.topicCovered || '').toLowerCase().includes(q);
        const subMatch =
          (rec.subjectName || '').toLowerCase().includes(q) ||
          (rec.subjectCode || '').toLowerCase().includes(q);
        const facMatch = (rec.facultyName || '').toLowerCase().includes(q);
        if (!topicMatch && !subMatch && !facMatch) return false;
      }
      return true;
    });
  }, [missedClasses, missedSubjectFilter, deferredMissedSearch]);

  const handleViewNote = (note: MasterNote) => {
    if (!note.fileUrl) {
      showNotification('error', 'Note file URL is not available.');
      return;
    }
    window.open(note.fileUrl, '_blank', 'noopener,noreferrer');
  };

  const handleDownloadNote = (note: MasterNote) => {
    if (!note.fileUrl) {
      showNotification('error', 'Note file URL is not available.');
      return;
    }
    const link = document.createElement('a');
    link.href = note.fileUrl;
    link.download = note.fileName || `${note.title}.pdf`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Security Guard: Prevent students from accessing faculty marking or class rolls
  useEffect(() => {
    if (isRealStudent) {
      if (activeTab === 'marking' || activeTab === 'sessions' || activeTab === 'shortage') {
        setActiveTab('studentView');
      }
    }
  }, [isRealStudent, activeTab]);

  const facultyAssignedIds = useMemo(() => {
    const ids = new Set<string>();
    if (Array.isArray(currentUser?.assignedSubjectIds)) {
      currentUser.assignedSubjectIds.forEach(id => ids.add(id));
    }
    if (currentUser?.assignedSubjectId) {
      ids.add(currentUser.assignedSubjectId);
    }
    if (Array.isArray(currentUser?.teachingAssignments)) {
      currentUser.teachingAssignments.forEach(ta => {
        if (ta.subjectId) ids.add(ta.subjectId);
        if (ta.subjectCode) ids.add(ta.subjectCode);
      });
    }
    // Include subjects directly assigned to faculty in subject record or section assignments
    subjects.forEach(s => {
      if (s.facultyId === currentUser?.id) {
        ids.add(s.id);
        ids.add(s.code);
      }
      if (s.sectionFaculty) {
        Object.values(s.sectionFaculty).forEach(sf => {
          if (sf.facultyId === currentUser?.id) {
            ids.add(s.id);
            ids.add(s.code);
          }
        });
      }
    });
    return ids;
  }, [currentUser, subjects]);

  // Authoritative subjects accessible to the current role (Strict Role & Department Isolation)
  const availableSubjects = useMemo(() => {
    if (currentRole === 'admin') {
      return subjects || [];
    }
    if (currentRole === 'hod') {
      const hodDeptCode = (currentUser?.departmentCode || '').toUpperCase().trim();
      const hodDeptName = (currentUser?.department || '').toLowerCase().trim();
      return (subjects || []).filter(s => {
        const subDeptCode = (s.departmentCode || '').toUpperCase().trim();
        const subDeptName = (s.department || '').toLowerCase().trim();
        return (
          (hodDeptCode && subDeptCode === hodDeptCode) ||
          (hodDeptName && (subDeptName === hodDeptName || subDeptName.includes(hodDeptName))) ||
          (hodDeptCode && subDeptName.includes(hodDeptCode.toLowerCase()))
        );
      });
    }
    if (isFacultyUser) {
      const userDeptCode = (currentUser?.departmentCode || '').toUpperCase().trim();
      const userDeptName = (currentUser?.department || '').toLowerCase().trim();
      return (subjects || []).filter(s => {
        const isAssigned =
          facultyAssignedIds.has(s.id) ||
          facultyAssignedIds.has(s.code) ||
          s.facultyId === currentUser?.id ||
          (s.sectionFaculty &&
            Object.values(s.sectionFaculty).some(sf => sf.facultyId === currentUser?.id));
        const subDeptCode = (s.departmentCode || '').toUpperCase().trim();
        const subDeptName = (s.department || '').toLowerCase().trim();
        const isDeptMatch =
          !userDeptCode || subDeptCode === userDeptCode || subDeptName === userDeptName || (userDeptCode && subDeptName.includes(userDeptCode.toLowerCase()));
        const auth = isSubjectOperationAuthorized(currentUser, actualRole || currentRole, s.id, subjects);
        return (isAssigned && isDeptMatch) || auth.authorized;
      });
    }
    return [];
  }, [subjects, currentRole, currentUser, facultyAssignedIds, isFacultyUser, actualRole]);

  const currentSubject = useMemo(() => {
    return availableSubjects.find(s => s.id === selectedSubjectId) || availableSubjects[0] || null;
  }, [availableSubjects, selectedSubjectId]);

  useEffect(() => {
    if (availableSubjects.length > 0) {
      if (!selectedSubjectId || !availableSubjects.some(s => s.id === selectedSubjectId)) {
        setSelectedSubjectId(availableSubjects[0].id);
      }
    } else {
      setSelectedSubjectId('');
    }
  }, [availableSubjects, selectedSubjectId]);

  // Automatically synchronize section to match subject's designated section/classroom
  useEffect(() => {
    if (currentSubject?.section) {
      const formatted = currentSubject.section.startsWith('Section')
        ? currentSubject.section
        : `Section ${currentSubject.section}`;
      setSection(formatted);
    }
  }, [currentSubject]);

  // Resolve day of week from selected session date (Monday-Friday)
  const selectedDayOfWeek = useMemo<TimetableDay | null>(() => {
    if (!date) return null;
    const parts = date.split('-').map(Number);
    if (parts.length !== 3) return null;
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    const days: (TimetableDay | null)[] = [
      null, // Sunday
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      null // Saturday
    ];
    return days[d.getDay()] || null;
  }, [date]);

  // Match class section and timetable from database
  const activeTimetable = useMemo<ClassTimetable | null>(() => {
    if (!timetables || timetables.length === 0) return null;

    const targetSec = (section || '').replace(/^Section\s+/i, '').trim().toUpperCase();
    const deptCode = (currentSubject?.departmentCode || userDeptCode).trim().toUpperCase();
    const subYear =
      currentSubject?.year ||
      (currentSubject?.semester ? Math.ceil(currentSubject.semester / 2) : undefined);

    // 1. Try matching with matching section ID
    const matchedSec = (sections || []).find(s => {
      const sSec = (s.sectionName || '').replace(/^Section\s+/i, '').trim().toUpperCase();
      const sDept = (s.departmentCode || '').trim().toUpperCase();
      const sYear = s.yearNumber || (s.academicYear ? parseInt(s.academicYear) : undefined);
      return sSec === targetSec && (!deptCode || sDept === deptCode) && (!subYear || sYear === subYear);
    });

    if (matchedSec) {
      const matchById = timetables.find(
        t => t.sectionId === matchedSec.id || t.id === matchedSec.id
      );
      if (matchById) return matchById;
    }

    // 2. Match by timetable metadata
    return (
      timetables.find(t => {
        const tSec = (t.sectionName || '').replace(/^Section\s+/i, '').trim().toUpperCase();
        const tDept = (t.departmentCode || '').trim().toUpperCase();
        const tYear = t.academicYear ? parseInt(t.academicYear) : undefined;
        return (
          tSec === targetSec &&
          (!deptCode || tDept === deptCode) &&
          (!subYear || tYear === subYear)
        );
      }) ||
      timetables.find(t => {
        const tSec = (t.sectionName || '').replace(/^Section\s+/i, '').trim().toUpperCase();
        return tSec === targetSec;
      }) ||
      null
    );
  }, [timetables, sections, section, currentSubject, userDeptCode]);

  // Generate valid timetable slot options for the selected day from the database timetable
  const timetableDaySlots = useMemo(() => {
    if (!selectedDayOfWeek) return [];

    const slotsConfig: TimetableSlotConfig[] = normalizeTimetableSlots(activeTimetable?.slotsConfig);
    const daySchedule = activeTimetable?.schedule?.[selectedDayOfWeek] || {};

    const handledLabGroups = new Set<string>();
    const options: {
      slotValue: string;
      timeRange: string;
      label: string;
      subjectId?: string;
      subjectCode?: string;
      subjectName?: string;
      facultyId?: string;
      facultyName?: string;
      room?: string;
      isTeacherSlot: boolean;
      displayLabel: string;
    }[] = [];

    slotsConfig.forEach(slotCfg => {
      if (slotCfg.isBreak) return; // skip lunch break

      const cell = daySchedule[slotCfg.id];

      // Handle continuous lab practical reservations
      if (cell?.isLabSession && cell.labGroupId) {
        const groupKey = `${activeTimetable?.sectionId || 'lab'}-${cell.labGroupId}`;
        if (handledLabGroups.has(groupKey)) return;
        handledLabGroups.add(groupKey);

        const timeRange = cell.timeRange || '09:00 AM – 11:50 AM';
        const label = `Periods ${
          cell.occupiedPeriods ? cell.occupiedPeriods.join(', ') : '1–3'
        } • Lab Practical`;
        const slotValue = `${timeRange} (${label})`;

        const isTeacherSlot = !!(
          (cell.facultyId && cell.facultyId === currentUser.id) ||
          (cell.facultyName &&
            currentUser.name &&
            cell.facultyName.toLowerCase() === currentUser.name.toLowerCase()) ||
          facultyAssignedIds.has(cell.subjectId) ||
          facultyAssignedIds.has(cell.subjectCode)
        );

        options.push({
          slotValue,
          timeRange,
          label,
          subjectId: cell.subjectId,
          subjectCode: cell.subjectCode,
          subjectName: cell.subjectName,
          facultyId: cell.facultyId,
          facultyName: cell.facultyName,
          room: cell.roomNumber || cell.room || 'Laboratory',
          isTeacherSlot,
          displayLabel: `${timeRange} (${label}) — ${cell.subjectCode}: ${cell.subjectName} [${section}${
            cell.roomNumber || cell.room ? ` • ${cell.roomNumber || cell.room}` : ''
          }]`
        });
        return;
      }

      const timeRange = slotCfg.timeRange;
      const label = slotCfg.label;
      const slotValue = `${timeRange} (${label})`;

      if (cell) {
        const isTeacherSlot = !!(
          (cell.facultyId && cell.facultyId === currentUser.id) ||
          (cell.facultyName &&
            currentUser.name &&
            cell.facultyName.toLowerCase() === currentUser.name.toLowerCase()) ||
          facultyAssignedIds.has(cell.subjectId) ||
          facultyAssignedIds.has(cell.subjectCode)
        );

        options.push({
          slotValue,
          timeRange,
          label,
          subjectId: cell.subjectId,
          subjectCode: cell.subjectCode,
          subjectName: cell.subjectName,
          facultyId: cell.facultyId,
          facultyName: cell.facultyName,
          room: cell.roomNumber || cell.room || 'Classroom',
          isTeacherSlot,
          displayLabel: `${timeRange} (${label}) — ${cell.subjectCode}: ${cell.subjectName} [${section}${
            cell.roomNumber || cell.room ? ` • ${cell.roomNumber || cell.room}` : ''
          }]`
        });
      } else {
        // Period slot without subject assignment
        options.push({
          slotValue,
          timeRange,
          label,
          isTeacherSlot: false,
          displayLabel: `${timeRange} (${label}) — Unscheduled Slot [${section}]`
        });
      }
    });

    return options;
  }, [activeTimetable, selectedDayOfWeek, currentUser, facultyAssignedIds, section]);

  // Requirement 1: Auto-select subject and slot if teacher is scheduled on that day
  useEffect(() => {
    if (editingSessionId) return;

    if (!selectedDayOfWeek) {
      setTimetableMatchStatus({
        found: false,
        message: `Selected date (${date}) falls on a weekend. No scheduled timetable slots for this day.`
      });
      return;
    }

    if (timetableDaySlots.length === 0) {
      setTimetableMatchStatus({
        found: false,
        message: `No active timetable schedule found for ${section} on ${selectedDayOfWeek}.`
      });
      return;
    }

    // 1. Check if the teacher is scheduled for the currently selected subject in this class
    const matchingSubjectSlot = timetableDaySlots.find(
      s =>
        s.isTeacherSlot &&
        (s.subjectId === currentSubject?.id || s.subjectCode === currentSubject?.code)
    );

    if (matchingSubjectSlot) {
      setSlot(matchingSubjectSlot.slotValue);
      setTimetableMatchStatus({
        found: true,
        message: `Timetable Verified: Auto-selected ${currentSubject?.code} at ${matchingSubjectSlot.timeRange} (${matchingSubjectSlot.label}) on ${selectedDayOfWeek}.`
      });
      return;
    }

    // 2. Check if the teacher has any scheduled slot today in this class
    const anyTeacherSlot = timetableDaySlots.find(s => s.isTeacherSlot);
    if (anyTeacherSlot) {
      if (
        anyTeacherSlot.subjectId &&
        availableSubjects.some(sub => sub.id === anyTeacherSlot.subjectId)
      ) {
        setSelectedSubjectId(anyTeacherSlot.subjectId);
      }
      setSlot(anyTeacherSlot.slotValue);
      setTimetableMatchStatus({
        found: true,
        message: `Timetable Verified: Auto-selected scheduled slot for ${
          anyTeacherSlot.subjectCode || 'your class'
        } at ${anyTeacherSlot.timeRange} on ${selectedDayOfWeek}.`
      });
      return;
    }

    // 3. If no matching timetable entry exists for this teacher on this day, clearly inform them
    setTimetableMatchStatus({
      found: false,
      message: `No scheduled timetable slot found for you on ${selectedDayOfWeek} in ${section}. Please select an available slot below.`
    });
  }, [
    selectedDayOfWeek,
    timetableDaySlots,
    currentSubject?.id,
    currentSubject?.code,
    section,
    date,
    availableSubjects,
    editingSessionId
  ]);

  // Dynamic automatic attendance roster generation from active Firestore students
  useEffect(() => {
    if (editingSessionId) return;

    if (!currentSubject) {
      setRoster([]);
      return;
    }

    const normalizeSec = (secStr?: string) =>
      (secStr || '').replace(/^Section\s+/i, '').trim().toUpperCase();
    const effectiveSec = currentSubject.section || section;
    const currentSecNorm = normalizeSec(effectiveSec);

    const matchingStudents = students.filter(s => {
      const matchDept =
        !currentSubject.department ||
        s.departmentName?.toLowerCase().includes(currentSubject.department.toLowerCase()) ||
        s.departmentId?.toLowerCase().includes(currentSubject.department.toLowerCase()) ||
        currentSubject.department.toLowerCase().includes(s.departmentName?.toLowerCase() || '') ||
        (currentSubject.departmentCode &&
          (s.departmentId?.toLowerCase().includes(currentSubject.departmentCode.toLowerCase()) ||
            s.departmentName?.toLowerCase().includes(currentSubject.departmentCode.toLowerCase())));
      const matchSem =
        !currentSubject.semester ||
        s.semester === currentSubject.semester ||
        s.year === Math.ceil(currentSubject.semester / 2);
      const matchSection =
        !effectiveSec || effectiveSec.trim() === '' || normalizeSec(s.section) === currentSecNorm;
      const matchStatus = s.status === 'active';
      return matchDept && matchSem && matchSection && matchStatus;
    });

    const matchingUsers = users.filter(u => {
      if (u.role !== 'student' || u.status !== 'active') return false;
      const alreadyInStudents = matchingStudents.some(
        s => s.userId === u.id || s.email === u.email || s.id === u.id
      );
      if (alreadyInStudents) return false;
      const matchDept =
        !currentSubject.department ||
        u.department.toLowerCase().includes(currentSubject.department.toLowerCase());
      const matchSection =
        !effectiveSec ||
        effectiveSec.trim() === '' ||
        !u.section ||
        normalizeSec(u.section) === currentSecNorm;
      return matchDept && matchSection;
    });

    const combinedRoster: StudentAttendanceStatus[] = [
      ...matchingStudents.map(s => ({
        studentId: s.userId || s.id,
        studentName: s.name,
        usn: s.rollNumber || s.registrationNumber,
        status: 'present' as const
      })),
      ...matchingUsers.map(u => ({
        studentId: u.id,
        studentName: u.name,
        usn: u.regId,
        status: 'present' as const
      }))
    ];

    const seen = new Set<string>();
    const uniqueRoster: StudentAttendanceStatus[] = [];
    for (const r of combinedRoster) {
      const key = (r.studentId || r.usn).toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        uniqueRoster.push(r);
      }
    }

    // Strict numerical sorting by roll number / USN
    setRoster(sortStudentsByRollNumber(uniqueRoster));
    setManuallyReviewedStudentIds(new Set());
  }, [selectedSubjectId, section, students, users, currentSubject, editingSessionId]);

  const toggleStudentStatus = (studentId: string, status: 'present' | 'absent' | 'late') => {
    setRoster(prev =>
      prev.map(r => (r.studentId === studentId ? { ...r, status } : r))
    );
    setManuallyReviewedStudentIds(prev => {
      const next = new Set(prev);
      next.add(studentId);
      return next;
    });
  };

  const markAll = (status: 'present' | 'absent') => {
    setRoster(prev => prev.map(r => ({ ...r, status })));
    setManuallyReviewedStudentIds(new Set());
  };

  const handleApplyAiRosterUpdate = useCallback(
    (nextRoster: StudentAttendanceStatus[], reconciliation: AttendanceReconciliationResult) => {
      setRoster(nextRoster);
      setAiAssistReviewState(prev => ({ ...prev, reconciliation }));
    },
    []
  );

  const handleAssistStateChange = useCallback(
    (state: {
      reconciliation: AttendanceReconciliationResult | null;
      ambiguousResultsReviewed: boolean;
      suggestionsApplied?: boolean;
      facultyAiApproved?: boolean;
    }) => {
      setAiAssistReviewState(state);
    },
    []
  );

  // Requirement 4: Live Device Camera Actions
  const startLiveCamera = useCallback(async () => {
    setIsCameraLoading(true);
    setCameraError(null);
    setCapturedPhotoTemp(null);

    if (cameraStream) {
      cameraStream.getTracks().forEach(track => track.stop());
      setCameraStream(null);
    }

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error(
          'Camera access is not supported by your browser or environment. Camera access requires a secure HTTPS context or localhost.'
        );
      }

      let stream: MediaStream;
      try {
        // Prefer rear camera on mobile devices for classroom photography
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 }
          },
          audio: false
        });
      } catch (firstErr) {
        // Fallback to any available webcam
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false
        });
      }

      setCameraStream(stream);

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        try {
          await videoRef.current.play();
        } catch {
          // Play promise catch
        }
      }
    } catch (err: any) {
      console.warn('Camera access failed:', err);
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        setCameraError(
          'Camera permission was denied. Please grant camera access in your browser site permissions to capture classroom photo evidence.'
        );
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        setCameraError(
          'No camera device detected on your system. Please connect a webcam or use the device file upload option.'
        );
      } else {
        setCameraError(err.message || 'Unable to open device camera.');
      }
    } finally {
      setIsCameraLoading(false);
    }
  }, [cameraStream]);

  const stopLiveCamera = useCallback(() => {
    if (cameraStream) {
      cameraStream.getTracks().forEach(track => track.stop());
      setCameraStream(null);
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, [cameraStream]);

  const openCameraModal = () => {
    setIsCameraModalOpen(true);
    setCapturedPhotoTemp(null);
    startLiveCamera();
  };

  const closeCameraModal = () => {
    stopLiveCamera();
    setIsCameraModalOpen(false);
    setCapturedPhotoTemp(null);
    setCameraError(null);
  };

  const capturePhotoFromVideo = () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current || document.createElement('canvas');

    const width = video.videoWidth || 640;
    const height = video.videoHeight || 480;

    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, width, height);

    // Add timestamp watermark on the canvas evidence
    const timestampStr = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.fillRect(0, height - 32, width, 32);
    ctx.fillStyle = '#ffffff';
    ctx.font = '12px monospace';
    ctx.fillText(
      `CLASS EVIDENCE • ${currentSubject?.code || 'CLASS'} • ${timestampStr}`,
      12,
      height - 12
    );

    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    setCapturedPhotoTemp(dataUrl);

    // Pause video playback while previewing photo
    video.pause();
  };

  const retakePhoto = () => {
    setCapturedPhotoTemp(null);
    if (videoRef.current) {
      videoRef.current.play().catch(() => {});
    }
  };

  const useCapturedPhoto = () => {
    if (!capturedPhotoTemp) return;
    setClassPhoto(capturedPhotoTemp);
    const timestamp = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
    setClassPhotoTimestamp(timestamp);
    stopLiveCamera();
    setIsCameraModalOpen(false);
    showNotification('success', 'Classroom photo evidence captured and attached!');
  };

  // Clean up camera stream on unmount
  useEffect(() => {
    return () => {
      if (cameraStream) {
        cameraStream.getTracks().forEach(track => track.stop());
      }
    };
  }, [cameraStream]);

  // Secondary Photo File Upload
  const handlePhotoFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onloadend = () => {
      setClassPhoto(reader.result as string);
      setClassPhotoTimestamp(new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }));
      showNotification('success', 'Class photo evidence loaded successfully!');
    };
    reader.readAsDataURL(file);
  };

  // Save Attendance Session
  const handleSaveAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentSubject) {
      showNotification('error', 'Please select a valid subject.');
      return;
    }

    // 1. Strict Subject Authorization Check (Requirement 1 & 5)
    try {
      assertSubjectOperationAuthorized(
        currentUser,
        currentRole,
        currentSubject.id,
        subjects,
        'Mark Attendance'
      );
    } catch (authErr: any) {
      showNotification(
        'error',
        authErr.message || 'Access Denied: You are not authorized to mark attendance for this subject.'
      );
      return;
    }

    // 2. MANDATORY PHOTO EVIDENCE RULE (Requirement 4)
    if (!classPhoto) {
      showNotification(
        'error',
        'Mandatory Evidence Required: You must capture classroom photo evidence before submitting attendance.'
      );
      return;
    }

    // 2B. Enforce explicit faculty permission/approval when AI suggestions were applied or ambiguous faces remain
    if (
      aiAssistReviewState.reconciliation &&
      aiAssistReviewState.reconciliation.unresolvedAmbiguousCount > 0 &&
      !aiAssistReviewState.ambiguousResultsReviewed
    ) {
      showNotification(
        'error',
        'Please review and confirm all uncertain or blocked AI face detections before submitting attendance.'
      );
      return;
    }

    if (aiAssistReviewState.suggestionsApplied && !aiAssistReviewState.facultyAiApproved) {
      showNotification(
        'error',
        'Faculty Permission Required: Please check the AI attendance approval confirmation box before committing.'
      );
      return;
    }

    // 3. Prevent Duplicate Attendance Submission (Requirement 5)
    if (!editingSessionId) {
      const normSection = (secStr?: string) =>
        (secStr || '').replace(/^Section\s+/i, '').trim().toUpperCase();
      const duplicate = attendanceSessions.find(
        s =>
          (s.subjectId === currentSubject.id || s.subjectCode === currentSubject.code) &&
          s.date === date &&
          s.slot === slot &&
          normSection(s.section) === normSection(section)
      );
      if (duplicate) {
        showNotification(
          'error',
          `Attendance has already been recorded for ${currentSubject.code} (${section}) on ${date} for slot "${slot}". To modify it, please edit the existing session from Attendance History.`
        );
        return;
      }
    }

    const presentCount = roster.filter(r => r.status === 'present').length;
    const absentCount = roster.filter(r => r.status === 'absent').length;
    const sessionId = editingSessionId || `att-sess-${Date.now()}`;

    // Upload photo to Firebase Storage (with explicit error handling)
    let photoUrl = '';
    if (classPhoto) {
      if (classPhoto.startsWith('http://') || classPhoto.startsWith('https://')) {
        photoUrl = classPhoto;
      } else {
        try {
          photoUrl = await uploadAttendancePhoto(classPhoto, sessionId);
        } catch (photoErr: any) {
          console.error('[Attendance] Photo storage upload failure:', photoErr);
          showNotification(
            'error',
            `Failed to upload attendance photo to Firebase Storage: ${photoErr?.message || 'Storage error'}. Please retry.`
          );
          return;
        }
      }
    }

    const sessionPayload: Omit<AttendanceSession, 'id'> = {
      subjectId: currentSubject.id,
      subjectCode: currentSubject.code,
      subjectName: currentSubject.name,
      facultyId: currentUser.id,
      facultyName: currentUser.name || currentSubject.facultyName,
      date,
      time: slot.split('-')[0].trim(),
      slot,
      semester: currentSubject.semester,
      year:
        currentSubject.year ||
        (currentSubject.semester ? Math.ceil(currentSubject.semester / 2) : 2),
      department: currentSubject.department,
      departmentCode: currentSubject.departmentCode || currentSubject.department,
      section,
      topicCovered: topicCovered || 'Regular Scheduled Lecture & Practical Session',
      totalStudents: roster.length,
      presentCount,
      absentCount,
      records: roster,
      classPhotoUrl: photoUrl,
      classPhotoTimestamp: classPhotoTimestamp || new Date().toISOString()
    };

    try {
      await markAttendance(sessionPayload, editingSessionId || undefined);

      if (editingSessionId) {
        showNotification(
          'success',
          `Attendance record updated with evidence for ${currentSubject.code}! Present: ${presentCount}, Absent: ${absentCount}`
        );
        setEditingSessionId(null);
      } else {
        showNotification(
          'success',
          `Attendance committed with photographic proof for ${currentSubject.code}! Present: ${presentCount}, Absent: ${absentCount}`
        );
      }

      setTopicCovered('');
      setClassPhoto(null);
      setClassPhotoTimestamp('');
    } catch (err: any) {
      showNotification('error', err?.message || 'Failed to record attendance session.');
    }
  };

  const handleStartEditSession = (sess: AttendanceSession) => {
    setEditingSessionId(sess.id);
    setSelectedSubjectId(sess.subjectId);
    setDate(sess.date);
    setSlot(sess.slot);
    setSection(sess.section.startsWith('Section') ? sess.section : `Section ${sess.section}`);
    setTopicCovered(sess.topicCovered || '');
    setRoster(sess.records || []);
    setClassPhoto(sess.classPhotoUrl || null);
    setClassPhotoTimestamp(sess.classPhotoTimestamp || '');
    setActiveTab('marking');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCancelEdit = () => {
    setEditingSessionId(null);
    setTopicCovered('');
    setClassPhoto(null);
    setClassPhotoTimestamp('');
  };

  // AUDITABLE ATTENDANCE HISTORY FILTERING & ROLE SCOPING (Requirement 2)
  const filteredSessions = useMemo(() => {
    return attendanceSessions.filter(sess => {
      // 1. Strict Role-based scoping:
      // Faculty can see ONLY attendance records where facultyId matches their authenticated user ID
      if (isFacultyUser) {
        if (sess.facultyId !== currentUser.id) {
          return false;
        }
        // Also ensure subject is assigned to them (subject isolation)
        const isAssigned =
          facultyAssignedIds.has(sess.subjectId) ||
          facultyAssignedIds.has(sess.subjectCode) ||
          availableSubjects.some(
            s => s.id === sess.subjectId || s.code === sess.subjectCode
          );
        if (!isAssigned) {
          return false;
        }
      }

      // HOD can see ONLY their department's attendance records
      if (currentRole === 'hod') {
        const isMyDept =
          (sess.departmentCode || '').toUpperCase() === userDeptCode ||
          (sess.department || '').toLowerCase() === (currentUser.department || '').toLowerCase();
        if (!isMyDept) return false;
      }

      // 2. Department filter
      if (filterDept !== 'all') {
        const sessDeptCode = (sess.departmentCode || '').toUpperCase();
        const sessDeptName = (sess.department || '').toUpperCase();
        if (
          sessDeptCode !== filterDept.toUpperCase() &&
          sessDeptName !== filterDept.toUpperCase()
        ) {
          return false;
        }
      }

      // 3. Year filter
      if (filterYear !== 'all') {
        const sessYear = sess.year || (sess.semester ? Math.ceil(sess.semester / 2) : 0);
        if (sessYear !== Number(filterYear)) {
          return false;
        }
      }

      // 4. Section filter: Strictly Section A or Section B
      if (filterSection !== 'all') {
        const normFilter = filterSection.replace(/^Section\s+/i, '').toUpperCase();
        const normSess = (sess.section || '').replace(/^Section\s+/i, '').toUpperCase();
        if (normSess !== normFilter) {
          return false;
        }
      }

      // 5. Subject filter
      if (filterSubject !== 'all') {
        if (sess.subjectId !== filterSubject && sess.subjectCode !== filterSubject) {
          return false;
        }
      }

      // 6. Faculty filter
      if (filterFaculty !== 'all') {
        if (sess.facultyId !== filterFaculty && sess.facultyName !== filterFaculty) {
          return false;
        }
      }

      // 7. Date filter
      if (filterDate) {
        if (sess.date !== filterDate) {
          return false;
        }
      }

      return true;
    });
  }, [
    attendanceSessions,
    isFacultyUser,
    currentRole,
    currentUser.id,
    currentUser.department,
    userDeptCode,
    facultyAssignedIds,
    availableSubjects,
    filterDept,
    filterYear,
    filterSection,
    filterSubject,
    filterFaculty,
    filterDate
  ]);

  // Requirement 3: Accurate Subject-Wise Shortage Calculation (<75% Cutoff)
  const shortageData = useMemo(() => {
    // Determine which subjects to calculate shortage for
    const targetSubjects =
      shortageSubjectId === 'all'
        ? availableSubjects
        : availableSubjects.filter(
            s => s.id === shortageSubjectId || s.code === shortageSubjectId
          );

    if (targetSubjects.length === 0) return [];

    const normSec = (secStr?: string) =>
      (secStr || '').replace(/^Section\s+/i, '').trim().toUpperCase();
    const shortageList: {
      id: string;
      studentId: string;
      studentName: string;
      usn: string;
      subjectId: string;
      subjectCode: string;
      subjectName: string;
      facultyName: string;
      department: string;
      section: string;
      year: number;
      totalClasses: number;
      attendedClasses: number;
      percentage: number;
      shortageStatus: 'critical' | 'warning';
    }[] = [];

    const seenEntries = new Set<string>();

    targetSubjects.forEach(sub => {
      // Find students enrolled in this subject's department, year/semester, and section
      const enrolledStudents = students.filter(s => {
        const matchDept =
          !sub.department ||
          s.departmentName?.toLowerCase().includes(sub.department.toLowerCase()) ||
          s.departmentId?.toLowerCase().includes(sub.department.toLowerCase()) ||
          sub.department.toLowerCase().includes(s.departmentName?.toLowerCase() || '') ||
          (sub.departmentCode &&
            (s.departmentId?.toLowerCase().includes(sub.departmentCode.toLowerCase()) ||
              s.departmentName?.toLowerCase().includes(sub.departmentCode.toLowerCase())));
        const subYear = sub.year || (sub.semester ? Math.ceil(sub.semester / 2) : undefined);
        const matchSem = !subYear || s.semester === sub.semester || s.year === subYear;
        const matchSection =
          shortageSection === 'all'
            ? true
            : normSec(s.section) === normSec(shortageSection);
        return matchDept && matchSem && matchSection && s.status === 'active';
      });

      const enrolledUsers = users.filter(u => {
        if (u.role !== 'student' || u.status !== 'active') return false;
        const alreadyInStudents = enrolledStudents.some(
          s => s.userId === u.id || s.email === u.email || s.id === u.id
        );
        if (alreadyInStudents) return false;
        const matchDept =
          !sub.department || u.department.toLowerCase().includes(sub.department.toLowerCase());
        const subYear = sub.year || (sub.semester ? Math.ceil(sub.semester / 2) : undefined);
        const matchYear =
          !subYear ||
          u.semester === sub.semester ||
          (u.semester && Math.ceil(u.semester / 2) === subYear);
        const matchSection =
          shortageSection === 'all'
            ? true
            : normSec(u.section) === normSec(shortageSection);
        return matchDept && matchYear && matchSection;
      });

      const candidateStudents = [
        ...enrolledStudents.map(s => ({
          studentId: s.userId || s.id,
          studentName: s.name,
          usn: s.rollNumber || s.registrationNumber,
          department: s.departmentName || sub.department,
          section: s.section || 'Section A',
          year: s.year || (sub.semester ? Math.ceil(sub.semester / 2) : 1)
        })),
        ...enrolledUsers.map(u => ({
          studentId: u.id,
          studentName: u.name,
          usn: u.regId,
          department: u.department || sub.department,
          section: u.section || 'Section A',
          year: u.semester ? Math.ceil(u.semester / 2) : sub.year || 1
        }))
      ];

      // Sessions conducted for this subject (and matching section/faculty if applicable)
      const subSessions = attendanceSessions.filter(sess => {
        const matchSub = sess.subjectId === sub.id || sess.subjectCode === sub.code;
        const matchSec =
          shortageSection === 'all'
            ? true
            : normSec(sess.section) === normSec(shortageSection);
        const matchFaculty = !isFacultyUser || sess.facultyId === currentUser.id;
        return matchSub && matchSec && matchFaculty;
      });

      const totalConducted = subSessions.length;

      candidateStudents.forEach(cand => {
        const sid = (cand.studentId || '').trim().toLowerCase();
        const susn = (cand.usn || '').trim().toLowerCase();
        if (!sid && !susn) return;

        const dedupeKey = `${susn || sid}_${sub.code}`.toLowerCase();
        if (seenEntries.has(dedupeKey)) return;

        let total = totalConducted;
        let attended = 0;

        if (totalConducted > 0) {
          attended = subSessions.filter(sess =>
            sess.records?.some(r => {
              const rsid = (r.studentId || '').trim().toLowerCase();
              const rusn = (r.usn || '').trim().toLowerCase();
              return (
                ((sid && rsid === sid) || (susn && rusn === susn)) &&
                r.status === 'present'
              );
            })
          ).length;
        } else {
          // Check if there is an authoritative stored summary
          const summary = studentAttendance.find(sa => {
            const said = (sa.studentId || '').trim().toLowerCase();
            const sausn = (sa.usn || '').trim().toLowerCase();
            const matchCand = (sid && said === sid) || (susn && sausn === susn);
            const matchSub = sa.subjectId === sub.id || sa.subjectCode === sub.code;
            return matchCand && matchSub;
          });
          if (summary && summary.totalClasses > 0) {
            total = summary.totalClasses;
            attended = summary.attendedClasses;
          }
        }

        // Only compute shortage if at least 1 class has been conducted
        if (total > 0) {
          const percentage = Number(((attended / total) * 100).toFixed(1));
          // Institutional standard cutoff: strictly < 75%
          if (percentage < 75) {
            seenEntries.add(dedupeKey);
            shortageList.push({
              id: dedupeKey,
              studentId: cand.studentId,
              studentName: cand.studentName,
              usn: cand.usn,
              subjectId: sub.id,
              subjectCode: sub.code,
              subjectName: sub.name,
              facultyName: sub.facultyName || currentUser.name,
              department: cand.department,
              section: cand.section.startsWith('Section')
                ? cand.section
                : `Section ${cand.section}`,
              year: cand.year,
              totalClasses: total,
              attendedClasses: attended,
              percentage,
              shortageStatus: percentage < 65 ? 'critical' : 'warning'
            });
          }
        }
      });
    });

    // Sort by percentage ascending (most critical first), then roll number
    return shortageList.sort(
      (a, b) => a.percentage - b.percentage || a.usn.localeCompare(b.usn)
    );
  }, [
    shortageSubjectId,
    shortageSection,
    availableSubjects,
    students,
    users,
    attendanceSessions,
    studentAttendance,
    isFacultyUser,
    currentUser
  ]);

  // 1. Department Subjects for HOD (strictly isolated)
  const deptSubjects = useMemo(() => {
    if (currentRole !== 'hod') return [];
    const hodDeptCode = (currentUser?.departmentCode || '').toUpperCase().trim();
    const hodDeptName = (currentUser?.department || '').toLowerCase().trim();
    return (subjects || []).filter(s => {
      const sDeptCode = (s.departmentCode || '').toUpperCase().trim();
      const sDeptName = (s.department || '').toLowerCase().trim();
      return (
        (hodDeptCode && sDeptCode === hodDeptCode) ||
        (hodDeptName && sDeptName === hodDeptName) ||
        (hodDeptCode && sDeptName.includes(hodDeptCode.toLowerCase())) ||
        (hodDeptName && sDeptName.includes(hodDeptName))
      );
    });
  }, [subjects, currentRole, currentUser]);

  // 2. Department Attendance Sessions for HOD (matches HodDashboard.tsx: lines 128-130)
  const deptAttSessions = useMemo(() => {
    if (currentRole !== 'hod') return [];
    return (attendanceSessions || []).filter(
      sess => deptSubjects.some(s => s.id === sess.subjectId || s.code === sess.subjectCode)
    );
  }, [attendanceSessions, deptSubjects, currentRole]);

  // 3. Department Average Attendance Percentage (matches HodDashboard.tsx: lines 131-135)
  const avgDeptAttendance = useMemo(() => {
    return deptAttSessions.length > 0
      ? Math.round(
          deptAttSessions.reduce((acc, s) => acc + (s.totalStudents > 0 ? (s.presentCount / s.totalStudents) * 100 : 0), 0) / deptAttSessions.length
        )
      : 0;
  }, [deptAttSessions]);

  // 4. Faculty Assigned Sessions (matches FacultyDashboard.tsx: lines 169-171)
  const facultySessions = useMemo(() => {
    if (!isFacultyUser) return [];
    return (attendanceSessions || []).filter(
      sess => availableSubjects.some(s => s.id === sess.subjectId || s.code === sess.subjectCode) &&
             (sess.facultyId === currentUser?.id || sess.facultyName === currentUser?.name)
    );
  }, [attendanceSessions, availableSubjects, currentUser, isFacultyUser]);

  // 5. Faculty Average Attendance Percentage (matches FacultyDashboard.tsx: lines 172-176)
  const avgFacultyAttendance = useMemo(() => {
    return facultySessions.length > 0
      ? Math.round(
          facultySessions.reduce((acc, s) => acc + (s.totalStudents > 0 ? (s.presentCount / s.totalStudents) * 100 : 0), 0) / facultySessions.length
        )
      : 0;
  }, [facultySessions]);

  // 6. Institutional Attendance Sessions for Admin
  const institutionalSessions = attendanceSessions || [];
  const avgInstitutionalAttendance = useMemo(() => {
    return institutionalSessions.length > 0
      ? Math.round(
          institutionalSessions.reduce((acc, s) => acc + (s.totalStudents > 0 ? (s.presentCount / s.totalStudents) * 100 : 0), 0) / institutionalSessions.length
        )
      : 0;
  }, [institutionalSessions]);

  // 7. Role-Specific Unified Summary Metrics
  const summaryMetrics = useMemo(() => {
    if (currentRole === 'hod') {
      const totalPresent = deptAttSessions.reduce((acc, s) => acc + (s.presentCount || 0), 0);
      const totalAbsent = deptAttSessions.reduce((acc, s) => acc + (s.absentCount || 0), 0);
      const totalTurnout = totalPresent + totalAbsent;
      return {
        scopeLabel: `${userDeptCode || 'Department'} Scope`,
        percentage: avgDeptAttendance,
        sessionsCount: deptAttSessions.length,
        presentCount: totalPresent,
        absentCount: totalAbsent,
        turnoutPercentage: totalTurnout > 0 ? Math.round((totalPresent / totalTurnout) * 100) : avgDeptAttendance,
        shortageCount: shortageData.length,
        shortageCriticalCount: shortageData.filter(s => s.percentage < 65).length,
        subjectsCount: deptSubjects.length,
        label: 'Department Attendance'
      };
    }
    if (isFacultyUser) {
      const totalPresent = facultySessions.reduce((acc, s) => acc + (s.presentCount || 0), 0);
      const totalAbsent = facultySessions.reduce((acc, s) => acc + (s.absentCount || 0), 0);
      const totalTurnout = totalPresent + totalAbsent;
      return {
        scopeLabel: 'Assigned Courses Scope',
        percentage: avgFacultyAttendance,
        sessionsCount: facultySessions.length,
        presentCount: totalPresent,
        absentCount: totalAbsent,
        turnoutPercentage: totalTurnout > 0 ? Math.round((totalPresent / totalTurnout) * 100) : avgFacultyAttendance,
        shortageCount: shortageData.length,
        shortageCriticalCount: shortageData.filter(s => s.percentage < 65).length,
        subjectsCount: availableSubjects.length,
        label: 'Class Attendance'
      };
    }
    // Admin
    const totalPresent = institutionalSessions.reduce((acc, s) => acc + (s.presentCount || 0), 0);
    const totalAbsent = institutionalSessions.reduce((acc, s) => acc + (s.absentCount || 0), 0);
    const totalTurnout = totalPresent + totalAbsent;
    return {
      scopeLabel: 'Institutional Scope',
      percentage: avgInstitutionalAttendance,
      sessionsCount: institutionalSessions.length,
      presentCount: totalPresent,
      absentCount: totalAbsent,
      turnoutPercentage: totalTurnout > 0 ? Math.round((totalPresent / totalTurnout) * 100) : avgInstitutionalAttendance,
      shortageCount: shortageData.length,
      shortageCriticalCount: shortageData.filter(s => s.percentage < 65).length,
      subjectsCount: (subjects || []).length,
      label: 'Institutional Attendance'
    };
  }, [
    currentRole,
    isFacultyUser,
    userDeptCode,
    avgDeptAttendance,
    deptAttSessions,
    deptSubjects,
    avgFacultyAttendance,
    facultySessions,
    availableSubjects,
    institutionalSessions,
    avgInstitutionalAttendance,
    shortageData,
    subjects
  ]);

  // Loading State Guard
  if (loadingState?.attendance && (!attendanceSessions || attendanceSessions.length === 0)) {
    return (
      <div className="space-y-5">
        <div className="bg-white p-6 rounded-2xl border border-[#D9E6DE] shadow-xs flex items-center justify-center py-20">
          <div className="text-center space-y-3">
            <RefreshCw className="w-8 h-8 animate-spin text-[#1B8B67] mx-auto" />
            <h3 className="text-sm font-bold text-[#14382C]">Loading Attendance Registry...</h3>
            <p className="text-xs text-[#527568]">Fetching live lecture records and student attendance rosters from database</p>
          </div>
        </div>
      </div>
    );
  }

  // Error State Guard
  if (errorState?.attendance && (!attendanceSessions || attendanceSessions.length === 0)) {
    return (
      <div className="space-y-5">
        <div className="bg-red-50 border border-red-200 p-6 rounded-2xl text-center space-y-3 shadow-xs">
          <AlertTriangle className="w-8 h-8 text-red-600 mx-auto" />
          <h3 className="text-sm font-bold text-red-900">Failed to Load Attendance Records</h3>
          <p className="text-xs text-red-700">{errorState.attendance}</p>
          <button
            onClick={() => window.location.reload()}
            className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-semibold cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Toast Notification */}
      {notification && (
        <div
          className={`p-3 rounded-lg text-xs font-semibold flex items-center justify-between shadow-xs transition-all ${
            notification.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
              : 'bg-red-50 text-red-800 border border-red-300'
          }`}
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>{notification.message}</span>
          </div>
          <button onClick={() => setNotification(null)} className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Header Banner matching SaaS styling */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-[#D9E6DE] shadow-xs">
        <div>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#1B8B67] text-white flex items-center justify-center shrink-0 shadow-xs">
              <CalendarCheck className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-base font-bold text-[#14382C]">Attendance & Class Photo Evidence Registry</h1>
              <p className="text-xs text-[#527568] mt-0.5">
                Statutory attendance records with tamper-proof photographic proof and transparent student dispute verification
              </p>
            </div>
          </div>
        </div>

        {/* Tab Controls */}
        <div className="flex flex-wrap items-center bg-[#EBF3EE] p-1 rounded-xl border border-[#D9E6DE] gap-1 text-xs">
          {isTeacherOrAdmin && !isRealStudent && (
            <button
              onClick={() => setActiveTab('marking')}
              className={`px-3.5 py-1.5 rounded-lg font-bold transition-all cursor-pointer ${
                activeTab === 'marking'
                  ? 'bg-[#1B8B67] text-white shadow-xs'
                  : 'text-[#3D6052] hover:text-[#14382C]'
              }`}
            >
              Take Attendance
            </button>
          )}

          {isTeacherOrAdmin && !isRealStudent && (
            <button
              onClick={() => setActiveTab('sessions')}
              className={`px-3.5 py-1.5 rounded-lg font-bold transition-all cursor-pointer ${
                activeTab === 'sessions'
                  ? 'bg-[#1B8B67] text-white shadow-xs'
                  : 'text-[#3D6052] hover:text-[#14382C]'
              }`}
            >
              Attendance History ({filteredSessions.length})
            </button>
          )}

          {/* Student Tabs: ONLY rendered for students */}
          {isStudentRole && (
            <>
              <button
                onClick={() => setActiveTab('studentView')}
                className={`px-3.5 py-1.5 rounded-lg font-bold transition-all cursor-pointer ${
                  activeTab === 'studentView'
                    ? 'bg-[#1B8B67] text-white shadow-xs'
                    : 'text-[#3D6052] hover:text-[#14382C]'
                }`}
              >
                {isRealStudent ? 'My Course Breakdown' : 'Student View (Preview)'}
              </button>

              <button
                onClick={() => setActiveTab('myHistory')}
                className={`px-3.5 py-1.5 rounded-lg font-bold transition-all cursor-pointer ${
                  activeTab === 'myHistory'
                    ? 'bg-[#1B8B67] text-white shadow-xs'
                    : 'text-[#3D6052] hover:text-[#14382C]'
                }`}
              >
                My Attendance Log ({personalHistory.length})
              </button>

              <button
                onClick={() => setActiveTab('missedCatchUp')}
                className={`px-3.5 py-1.5 rounded-lg font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                  activeTab === 'missedCatchUp'
                    ? missedClasses.length > 0 ? 'bg-amber-600 text-white shadow-xs' : 'bg-[#1B8B67] text-white shadow-xs'
                    : 'text-[#3D6052] hover:text-[#14382C]'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>Missed Topics ({missedClasses.length})</span>
              </button>

              <button
                onClick={() => setActiveTab('myShortage')}
                className={`px-3.5 py-1.5 rounded-lg font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                  activeTab === 'myShortage'
                    ? personalShortageSubjects.length > 0 ? 'bg-[#DC2626] text-white shadow-xs' : 'bg-[#1B8B67] text-white shadow-xs'
                    : 'text-[#3D6052] hover:text-[#14382C]'
                }`}
              >
                {personalShortageSubjects.length > 0 ? (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
                    Shortage Alert ({personalShortageSubjects.length})
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    Shortage Status
                  </>
                )}
              </button>
            </>
          )}

          {/* Staff Shortage Tab: ONLY for teachers/admins, NEVER for students */}
          {isTeacherOrAdmin && !isRealStudent && (
            <button
              onClick={() => setActiveTab('shortage')}
              className={`px-3.5 py-1.5 rounded-lg font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'shortage'
                  ? 'bg-[#DC2626] text-white shadow-xs'
                  : 'text-[#3D6052] hover:text-[#14382C]'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
              Shortage Roll ({shortageData.length})
            </button>
          )}
        </div>
      </div>

      {/* 2. Top Attendance Metrics Row (Staff: Admin, HOD, Faculty) */}
      {isTeacherOrAdmin && !isRealStudent && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {/* Card 1: Attendance Percentage (100% matches Dashboard calculation) */}
          <div className="bg-white p-4 rounded-xl border border-[#D9E6DE] shadow-2xs hover:border-[#1B8B67] transition-all">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-500 block">{summaryMetrics.label}</span>
              <span className="text-[10px] font-bold text-[#1B8B67] bg-[#EBF3EE] px-2 py-0.5 rounded-full border border-[#D9E6DE]">
                {summaryMetrics.scopeLabel}
              </span>
            </div>
            <div className="flex items-baseline gap-2 mt-1.5">
              <span
                className={`text-2xl font-black font-mono ${
                  summaryMetrics.sessionsCount === 0
                    ? 'text-slate-800'
                    : summaryMetrics.percentage >= 75
                    ? 'text-[#166E52]'
                    : 'text-[#DC2626]'
                }`}
              >
                {summaryMetrics.sessionsCount > 0 ? `${summaryMetrics.percentage}%` : '0%'}
              </span>
              <span className="text-[11px] text-slate-500 font-medium">
                {summaryMetrics.sessionsCount} session{summaryMetrics.sessionsCount === 1 ? '' : 's'}
              </span>
            </div>
            <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden mt-2">
              <div
                className={`h-full rounded-full transition-all ${
                  summaryMetrics.sessionsCount === 0
                    ? 'bg-slate-300'
                    : summaryMetrics.percentage >= 75
                    ? 'bg-[#10B981]'
                    : 'bg-[#DC2626]'
                }`}
                style={{ width: `${Math.min(100, summaryMetrics.percentage)}%` }}
              />
            </div>
            <p className="text-[10px] text-slate-500 mt-2 flex items-center justify-between">
              <span>{summaryMetrics.percentage >= 75 ? 'Healthy Average (≥75%)' : 'Needs Review (<75%)'}</span>
              <span className="font-semibold text-slate-700">{summaryMetrics.turnoutPercentage}% turnout</span>
            </p>
          </div>

          {/* Card 2: Conducted Sessions */}
          <div
            onClick={() => setActiveTab('sessions')}
            className="bg-white p-4 rounded-xl border border-[#D9E6DE] shadow-2xs hover:border-[#1B8B67] transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-500 block">Conducted Sessions</span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#1B8B67] group-hover:translate-x-0.5 transition-all" />
            </div>
            <span className="text-2xl font-black text-slate-900 mt-1.5 block font-mono">
              {summaryMetrics.sessionsCount}
            </span>
            <p className="text-[11px] text-emerald-700 font-semibold mt-1 flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3 text-emerald-600" />
              <span>{summaryMetrics.subjectsCount} course{summaryMetrics.subjectsCount === 1 ? '' : 's'} tracked</span>
            </p>
            <p className="text-[10px] text-slate-400 mt-1">Click to view session history</p>
          </div>

          {/* Card 3: Total Present vs Absent Marked */}
          <div className="bg-white p-4 rounded-xl border border-[#D9E6DE] shadow-2xs hover:border-[#1B8B67] transition-all">
            <span className="text-[11px] font-semibold text-slate-500 block">Roll Call Turnout</span>
            <div className="flex items-baseline gap-2 mt-1.5">
              <span className="text-2xl font-black text-slate-900 font-mono">
                {summaryMetrics.presentCount}
              </span>
              <span className="text-[11px] font-semibold text-emerald-700">Present</span>
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
              <span className="text-red-700 font-semibold">{summaryMetrics.absentCount} Absent</span>
              <span>Total roll: {summaryMetrics.presentCount + summaryMetrics.absentCount}</span>
            </div>
            <p className="text-[10px] text-slate-400 mt-1">From recorded class rosters</p>
          </div>

          {/* Card 4: Shortage Watchlist (<75%) */}
          <div
            onClick={() => setActiveTab('shortage')}
            className="bg-white p-4 rounded-xl border border-[#D9E6DE] shadow-2xs hover:border-[#DC2626] transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-500 block">Shortage Watchlist (&lt;75%)</span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#DC2626] group-hover:translate-x-0.5 transition-all" />
            </div>
            <div className="flex items-baseline gap-2 mt-1.5">
              <span
                className={`text-2xl font-black font-mono ${
                  summaryMetrics.shortageCount > 0 ? 'text-[#DC2626]' : 'text-emerald-700'
                }`}
              >
                {summaryMetrics.shortageCount}
              </span>
              <span className="text-[11px] text-slate-500 font-medium">students</span>
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px]">
              {summaryMetrics.shortageCount > 0 ? (
                <>
                  <span className="text-red-700 font-semibold flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3 text-red-600" />
                    {summaryMetrics.shortageCriticalCount} critical (&lt;65%)
                  </span>
                  <span className="text-[10px] font-bold text-red-800 bg-red-50 px-1.5 py-0.5 rounded border border-red-200">
                    Action Req.
                  </span>
                </>
              ) : (
                <span className="text-emerald-700 font-semibold flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                  100% Compliant (≥75%)
                </span>
              )}
            </div>
            <p className="text-[10px] text-slate-400 mt-1">Click to view shortage roll</p>
          </div>
        </div>
      )}

      {/* 2b. Top Attendance Metrics Row (Student View) */}
      {isRealStudent && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="bg-white p-4 rounded-xl border border-[#D9E6DE] shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-500 block">Overall Attendance</span>
              <span className="text-[10px] font-bold text-[#1B8B67] bg-[#EBF3EE] px-2 py-0.5 rounded-full border border-[#D9E6DE]">
                Enrolled Courses Scope
              </span>
            </div>
            <div className="flex items-baseline gap-2 mt-1.5">
              <span
                className={`text-2xl font-black font-mono ${
                  totalClasses === 0
                    ? 'text-slate-800'
                    : overallPercentage >= 75
                    ? 'text-[#166E52]'
                    : 'text-[#DC2626]'
                }`}
              >
                {totalClasses > 0 ? `${overallPercentage}%` : '0%'}
              </span>
              <span className="text-[11px] text-slate-500 font-medium">
                {totalAttended}/{totalClasses} classes
              </span>
            </div>
            <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden mt-2">
              <div
                className={`h-full rounded-full transition-all ${
                  totalClasses === 0
                    ? 'bg-slate-300'
                    : overallPercentage >= 75
                    ? 'bg-[#10B981]'
                    : 'bg-[#DC2626]'
                }`}
                style={{ width: `${Math.min(100, overallPercentage)}%` }}
              />
            </div>
          </div>

          <div className="bg-white p-4 rounded-xl border border-[#D9E6DE] shadow-2xs">
            <span className="text-[11px] font-semibold text-slate-500 block">Classes Attended</span>
            <span className="text-2xl font-black text-slate-900 mt-1.5 block font-mono">
              {totalAttended}
            </span>
            <span className="text-[11px] text-emerald-700 font-semibold mt-1 flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3 text-emerald-600" /> Present records
            </span>
          </div>

          <div className="bg-white p-4 rounded-xl border border-[#D9E6DE] shadow-2xs">
            <span className="text-[11px] font-semibold text-slate-500 block">Classes Absent</span>
            <span className="text-2xl font-black text-slate-900 mt-1.5 block font-mono">
              {totalAbsent}
            </span>
            <span className="text-[11px] text-slate-500 font-medium mt-1 block">
              Out of {totalClasses} conducted
            </span>
          </div>

          <div className="bg-white p-4 rounded-xl border border-[#D9E6DE] shadow-2xs">
            <span className="text-[11px] font-semibold text-slate-500 block">Examination Standing</span>
            <span
              className={`text-sm font-extrabold mt-1.5 block ${
                totalClasses === 0
                  ? 'text-slate-600'
                  : overallPercentage >= 75
                  ? 'text-[#166E52]'
                  : 'text-[#DC2626]'
              }`}
            >
              {totalClasses === 0 ? 'Pending Sessions' : overallPercentage >= 75 ? 'Eligible for Exams' : 'Shortage Alert'}
            </span>
            <span className="text-[11px] text-slate-500 font-medium mt-0.5 block">
              Mandatory threshold: 75%
            </span>
          </div>
        </div>
      )}

      {/* 1. TAKE ATTENDANCE FORM (MANDATORY CLASS PHOTO EVIDENCE) */}
      {activeTab === 'marking' && isTeacherOrAdmin && !isRealStudent && (
        availableSubjects.length === 0 ? (
          <div className="bg-white rounded-lg border border-[#E2E8F0] p-10 text-center shadow-xs">
            <div className="w-12 h-12 mx-auto rounded-full bg-amber-50 text-amber-600 flex items-center justify-center mb-3">
              <AlertTriangle className="w-6 h-6 text-amber-600" />
            </div>
            <h3 className="font-bold text-slate-800 text-sm">No Subjects Currently Assigned</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto leading-relaxed">
              You do not have any assigned courses or laboratories in {currentUser?.departmentCode || 'your department'}. Under institutional security rules, faculty and lab assistants can only take attendance for their explicitly assigned subjects. Please contact your Head of Department or Institutional Administrator to allocate your subjects.
            </p>
          </div>
        ) : (
        <div className="bg-white rounded-lg border border-[#E2E8F0] overflow-hidden">
          <div className="p-4 border-b border-[#E2E8F0] bg-white">
            <h2 className="text-xs font-bold text-[#0F172A] uppercase tracking-wider flex items-center gap-1.5">
              <Camera className="w-4 h-4 text-indigo-600" />
              <span>Lecture Roll Call & Compulsory Class Photo Evidence</span>
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Mark enrolled students and attach live classroom evidence photo to generate an auditable record
            </p>
          </div>

          {/* Timetable Auto-Selection Status Banner (Requirement 1) */}
          {timetableMatchStatus && (
            <div
              className={`p-3.5 border-b text-xs flex items-center justify-between gap-2 ${
                timetableMatchStatus.found
                  ? 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50/80 border-amber-200 text-amber-900'
              }`}
            >
              <div className="flex items-center gap-2">
                {timetableMatchStatus.found ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <Info className="w-4 h-4 text-amber-600 shrink-0" />
                )}
                <span>
                  <strong>Timetable Status ({selectedDayOfWeek || date}):</strong> {timetableMatchStatus.message}
                </span>
              </div>
              <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-white/80 border border-current font-bold shrink-0">
                {activeTimetable ? `${activeTimetable.sectionName} Timetable` : 'Database Schedule'}
              </span>
            </div>
          )}

          {editingSessionId && (
            <div className="p-3 bg-amber-50 border-b border-amber-200 text-amber-900 text-xs flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  <strong>Edit Mode:</strong> Modifying recorded session for <strong>{currentSubject?.code}</strong>. Updating Present/Absent will automatically update student attendance totals and audit log.
                </span>
              </div>
              <button
                type="button"
                onClick={handleCancelEdit}
                className="px-2.5 py-1 rounded bg-white hover:bg-amber-100 border border-amber-300 font-semibold text-amber-800 text-[11px] transition-colors cursor-pointer"
              >
                Cancel Edit
              </button>
            </div>
          )}

          <form onSubmit={handleSaveAttendance} className="p-4 space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Course Code & Name</label>
                <select
                  value={selectedSubjectId}
                  onChange={e => setSelectedSubjectId(e.target.value)}
                  className="w-full text-xs p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] font-medium text-slate-800 focus:bg-white focus:ring-1 focus:ring-[#4F46E5]"
                >
                  {availableSubjects.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.code} - {s.name} ({s.year ? `${s.year}yr ` : ''}{s.section ? (s.section.startsWith('Section') ? s.section : `Section ${s.section}`) : 'All Sections'}) [{s.type.toUpperCase()}]
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Session Date</label>
                <input
                  type="date"
                  value={date}
                  onChange={e => setDate(e.target.value)}
                  className="w-full text-xs p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] font-medium text-slate-800 focus:bg-white focus:ring-1 focus:ring-[#4F46E5]"
                />
              </div>

              {/* Requirement 1: Database Class Timetable Slot with Rich Metadata */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Class Timetable Slot</label>
                <select
                  value={slot}
                  onChange={e => setSlot(e.target.value)}
                  className="w-full text-xs p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] font-medium text-slate-800 focus:bg-white focus:ring-1 focus:ring-[#4F46E5]"
                >
                  {timetableDaySlots.length === 0 ? (
                    <option value="">No timetable slots available for this day</option>
                  ) : (
                    timetableDaySlots.map(s => (
                      <option key={s.slotValue} value={s.slotValue}>
                        {s.displayLabel}
                      </option>
                    ))
                  )}
                </select>
              </div>

              {/* SECTION: Strictly Database Sections (Section A, Section B) */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Section</label>
                <select
                  value={section}
                  onChange={e => setSection(e.target.value)}
                  className="w-full text-xs p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] font-medium text-slate-800 focus:bg-white focus:ring-1 focus:ring-[#4F46E5]"
                >
                  {validSections.map(sec => (
                    <option key={sec} value={sec}>
                      {sec}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Conducted Syllabus Topic / Practical Exercise
              </label>
              <input
                type="text"
                value={topicCovered}
                onChange={e => setTopicCovered(e.target.value)}
                placeholder="e.g. Unit 2: Armature Reaction and Commutation in DC Generators"
                className="w-full text-xs p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] font-medium text-slate-800 focus:bg-white focus:ring-1 focus:ring-[#4F46E5]"
                required
              />
            </div>

            {/* MANDATORY CLASS PHOTO EVIDENCE PANEL (Requirement 4: Live Camera First) */}
            <div className="p-4 rounded-lg bg-indigo-50/40 border border-indigo-200/80 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-[#0F172A] flex items-center gap-1.5 uppercase tracking-wider">
                    <Camera className="w-4 h-4 text-[#4F46E5]" />
                    <span>Mandatory Class Photo Evidence</span>
                    <span className="text-[10px] text-red-600 font-bold">*Required</span>
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Capture live classroom evidence using device camera to authenticate this session against disputes.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="file"
                    ref={fileInputRef}
                    accept="image/*"
                    onChange={handlePhotoFileUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={openCameraModal}
                    className="px-3.5 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <Camera className="w-3.5 h-3.5 text-white" />
                    <span>Capture Classroom Evidence</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-md bg-white hover:bg-slate-50 border border-[#E2E8F0] text-slate-700 font-medium text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
                    title="Or upload an image file from your device"
                  >
                    <Upload className="w-3.5 h-3.5 text-slate-500" />
                    <span>Upload Image File</span>
                  </button>
                </div>
              </div>

              {/* Photo Preview */}
              {classPhoto ? (
                <div className="relative inline-block border-2 border-indigo-300 rounded-lg overflow-hidden shadow-xs bg-slate-900">
                  <img
                    src={classPhoto}
                    alt="Class attendance evidence"
                    loading="lazy"
                    decoding="async"
                    className="w-64 h-40 object-cover"
                  />
                  <div className="absolute bottom-0 inset-x-0 bg-black/75 p-1.5 text-white text-[10px] flex items-center justify-between">
                    <span className="flex items-center gap-1 text-emerald-400 font-semibold">
                      <ShieldCheck className="w-3 h-3" />
                      Evidence Attached
                    </span>
                    <span className="font-mono text-[9px] text-slate-300">{classPhotoTimestamp || 'Timestamped'}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setClassPhoto(null);
                      setClassPhotoTimestamp('');
                    }}
                    className="absolute top-1 right-1 p-1 rounded-full bg-black/60 hover:bg-red-600 text-white transition-colors cursor-pointer"
                    title="Remove and retake photo"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <div className="p-4 rounded-md border-2 border-dashed border-indigo-200 bg-white text-center">
                  <Camera className="w-8 h-8 text-indigo-300 mx-auto mb-1.5" />
                  <p className="text-xs font-semibold text-slate-700">No classroom photo evidence attached yet</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    Click "Capture Classroom Evidence" to open your device camera and take authentic proof before submitting.
                  </p>
                </div>
              )}
            </div>

            {!editingSessionId && (
              <FacultyAttendanceAssistPanel
                currentUser={currentUser}
                actualRole={actualRole}
                currentRole={currentRole}
                isSimulatingRole={isSimulatingRole}
                subject={currentSubject}
                subjects={subjects}
                section={section}
                date={date}
                classPhoto={classPhoto}
                roster={roster}
                manuallyReviewedStudentIds={manuallyReviewedStudentIds}
                onApplyAiRosterUpdate={handleApplyAiRosterUpdate}
                onToggleStudentStatus={toggleStudentStatus}
                onAnalysisStateChange={handleAssistStateChange}
              />
            )}

            {/* Student Roster Table */}
            <div className="border border-[#E2E8F0] rounded-md overflow-hidden">
              <div className="p-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between">
                <span className="text-xs font-bold text-[#0F172A]">
                  Student Roster ({roster.length} Enrolled Candidates)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => markAll('present')}
                    className="text-[10px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 px-2 py-0.5 rounded border border-emerald-200 cursor-pointer"
                  >
                    Mark All Present
                  </button>
                  <button
                    type="button"
                    onClick={() => markAll('absent')}
                    className="text-[10px] font-semibold text-red-800 bg-red-50 hover:bg-red-100 px-2 py-0.5 rounded border border-red-200 cursor-pointer"
                  >
                    Mark All Absent
                  </button>
                </div>
              </div>

              {roster.length === 0 ? (
                <div className="p-8 text-center text-slate-500 bg-white">
                  <Users className="w-8 h-8 text-slate-300 mx-auto mb-1.5" />
                  <p className="font-semibold text-slate-700">No enrolled students found</p>
                  <p className="text-xs text-slate-400 mt-0.5">
                    No active students match {currentSubject?.name} for {section}.
                  </p>
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 bg-white">
                  {roster.map(r => (
                    <div
                      key={r.studentId}
                      className="p-2.5 flex items-center justify-between hover:bg-slate-50/70 transition-colors"
                    >
                      <div>
                        <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-slate-100 border border-slate-200 text-slate-700 font-bold mr-2">
                          {r.usn}
                        </span>
                        <span className="font-semibold text-slate-900 text-xs">{r.studentName}</span>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => toggleStudentStatus(r.studentId, 'present')}
                          className={`px-3 py-1 rounded text-xs font-bold transition-all cursor-pointer ${
                            r.status === 'present'
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          Present
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleStudentStatus(r.studentId, 'absent')}
                          className={`px-3 py-1 rounded text-xs font-bold transition-all cursor-pointer ${
                            r.status === 'absent'
                              ? 'bg-red-600 text-white shadow-xs'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          Absent
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Submit Action */}
            <div className="pt-2 flex items-center justify-between border-t border-[#E2E8F0]">
              <div className="text-xs text-slate-600">
                Summary: <strong className="text-emerald-700">{roster.filter(r => r.status === 'present').length} Present</strong>,{' '}
                <strong className="text-red-700">{roster.filter(r => r.status === 'absent').length} Absent</strong> of{' '}
                <strong className="text-slate-900">{roster.length} Total</strong>
              </div>

              <div className="flex items-center gap-2">
                {editingSessionId && (
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    className="px-4 py-2 rounded-md text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
                {Boolean(
                  aiAssistReviewState.reconciliation &&
                    aiAssistReviewState.reconciliation.unresolvedAmbiguousCount > 0 &&
                    !aiAssistReviewState.ambiguousResultsReviewed
                ) && (
                  <span className="text-[11px] font-medium text-amber-700">
                    Review uncertain AI detections before committing
                  </span>
                )}
                {Boolean(aiAssistReviewState.suggestionsApplied && !aiAssistReviewState.facultyAiApproved) && (
                  <span className="text-[11px] font-medium text-emerald-800">
                    Confirm faculty approval checkbox above to submit
                  </span>
                )}
                <button
                  type="submit"
                  disabled={
                    roster.length === 0 ||
                    Boolean(
                      aiAssistReviewState.reconciliation &&
                        aiAssistReviewState.reconciliation.unresolvedAmbiguousCount > 0 &&
                        !aiAssistReviewState.ambiguousResultsReviewed
                    ) ||
                    Boolean(aiAssistReviewState.suggestionsApplied && !aiAssistReviewState.facultyAiApproved)
                  }
                  className="px-5 py-2 rounded-md text-xs font-bold bg-[#0F172A] hover:bg-slate-800 text-white shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                >
                  {editingSessionId ? 'Commit Attendance Updates' : 'Commit & Lock Attendance Session'}
                </button>
              </div>
            </div>
          </form>
        </div>
        )
      )}

      {/* 2. OFFICIAL ATTENDANCE HISTORY VIEW (AUDITABLE WITH PHOTO VERIFICATION) */}
      {activeTab === 'sessions' && isTeacherOrAdmin && !isRealStudent && (
        <div className="space-y-4">
          {/* Functional Real Cascading Filters */}
          <div className="bg-white p-4 rounded-lg border border-[#E2E8F0] space-y-3 shadow-2xs">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 text-xs">
              <div className="flex items-center gap-2 font-bold text-slate-800 uppercase tracking-wider">
                <Filter className="w-3.5 h-3.5 text-[#4F46E5]" />
                <span>Attendance History Filters</span>
              </div>
              <button
                onClick={() => {
                  setFilterDept(isFacultyUser || currentRole === 'hod' ? userDeptCode : 'all');
                  setFilterYear('all');
                  setFilterSection('all');
                  setFilterSubject('all');
                  setFilterFaculty(isFacultyUser ? currentUser.id : 'all');
                  setFilterDate('');
                }}
                className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
              >
                Reset Filters
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
              {/* Department Filter (Locked for Faculty and HOD) */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  Department
                </label>
                <select
                  value={filterDept}
                  onChange={e => setFilterDept(e.target.value)}
                  disabled={isFacultyUser || currentRole === 'hod'}
                  className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] font-medium text-slate-800 focus:bg-white focus:ring-1 focus:ring-[#4F46E5] disabled:opacity-75"
                >
                  {!isFacultyUser && currentRole !== 'hod' && <option value="all">All Departments</option>}
                  {(currentRole === 'hod' && userDeptCode && userDeptCode !== 'UNASSIGNED'
                    ? departments.filter(d => d.code.toUpperCase() === userDeptCode)
                    : departments
                  ).map(d => (
                    <option key={d.id} value={d.code}>
                      {d.code} - {d.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Year Filter */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  Year
                </label>
                <select
                  value={filterYear}
                  onChange={e => setFilterYear(e.target.value)}
                  className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] font-medium text-slate-800 focus:bg-white focus:ring-1 focus:ring-[#4F46E5]"
                >
                  <option value="all">All Years</option>
                  <option value="1">1st Year</option>
                  <option value="2">2nd Year</option>
                  <option value="3">3rd Year</option>
                  <option value="4">4th Year</option>
                </select>
              </div>

              {/* Section Filter: Strictly Section A & Section B */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  Section
                </label>
                <select
                  value={filterSection}
                  onChange={e => setFilterSection(e.target.value)}
                  className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] font-medium text-slate-800 focus:bg-white focus:ring-1 focus:ring-[#4F46E5]"
                >
                  <option value="all">All Sections</option>
                  <option value="Section A">Section A</option>
                  <option value="Section B">Section B</option>
                </select>
              </div>

              {/* Subject Filter (Strictly Assigned Subjects for Faculty) */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  Subject
                </label>
                <select
                  value={filterSubject}
                  onChange={e => setFilterSubject(e.target.value)}
                  className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] font-medium text-slate-800 focus:bg-white focus:ring-1 focus:ring-[#4F46E5]"
                >
                  <option value="all">All {isFacultyUser ? 'Assigned ' : ''}Subjects</option>
                  {(isFacultyUser ? availableSubjects : subjects).map(s => (
                    <option key={s.id} value={s.id}>
                      {s.code} - {s.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Faculty Filter (Strictly Locked to Authenticated Teacher) */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  Faculty
                </label>
                <select
                  value={isFacultyUser ? currentUser.name : filterFaculty}
                  onChange={e => setFilterFaculty(e.target.value)}
                  disabled={isFacultyUser}
                  className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] font-medium text-slate-800 focus:bg-white focus:ring-1 focus:ring-[#4F46E5] disabled:opacity-75"
                >
                  {isFacultyUser ? (
                    <option value={currentUser.name}>{currentUser.name} (My Records)</option>
                  ) : (
                    <>
                      <option value="all">All Faculty</option>
                      {users
                        .filter(u => u.role === 'faculty' || u.role === 'hod' || u.role === 'lab_assistant')
                        .map(u => (
                          <option key={u.id} value={u.name}>
                            {u.name}
                          </option>
                        ))}
                    </>
                  )}
                </select>
              </div>

              {/* Date Filter */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  Date
                </label>
                <input
                  type="date"
                  value={filterDate}
                  onChange={e => setFilterDate(e.target.value)}
                  className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] font-medium text-slate-800 focus:bg-white focus:ring-1 focus:ring-[#4F46E5]"
                />
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
              <span>
                Showing <strong>{filteredSessions.length}</strong> verified attendance session{filteredSessions.length === 1 ? '' : 's'}
              </span>
              {currentRole === 'hod' && (
                <span className="font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
                  HOD Scope: {userDeptCode} Department Records
                </span>
              )}
            </div>
          </div>

          {/* Official Academic Attendance Table */}
          <div className="bg-white rounded-lg border border-[#E2E8F0] overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-slate-700 font-bold uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Time / Slot</th>
                    <th className="py-2.5 px-3">Subject</th>
                    <th className="py-2.5 px-3">Year & Sem</th>
                    <th className="py-2.5 px-3">Section</th>
                    <th className="py-2.5 px-3">Faculty In-Charge</th>
                    <th className="py-2.5 px-3 text-center">Present</th>
                    <th className="py-2.5 px-3 text-center">Absent</th>
                    <th className="py-2.5 px-3 text-center">Class Photo</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                    <th className="py-2.5 px-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredSessions.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-12 text-center text-slate-500">
                        <CalendarCheck className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                        <h4 className="font-bold text-slate-800">No attendance records found.</h4>
                        <p className="text-xs text-slate-400 mt-0.5">
                          No sessions match the selected department, subject, section, or date filters.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    filteredSessions.map(sess => {
                      const turnout = sess.totalStudents > 0 ? Math.round((sess.presentCount / sess.totalStudents) * 100) : 0;
                      const hasPhoto = !!sess.classPhotoUrl;

                      return (
                        <tr key={sess.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-3 px-3 font-semibold text-slate-900 font-mono">
                            {sess.date}
                          </td>
                          <td className="py-3 px-3 text-slate-600">
                            <span className="font-semibold text-slate-800">{sess.time || sess.slot.split('-')[0].trim()}</span>
                            <br />
                            <span className="text-[10px] text-slate-400 font-mono">{sess.slot}</span>
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900">
                              <span className="px-1.5 py-0.2 rounded bg-slate-100 border border-slate-200 text-slate-800 font-mono text-[10px] mr-1.5 font-bold">
                                {sess.subjectCode}
                              </span>
                              {sess.subjectName}
                            </div>
                            <span className="text-[10px] text-slate-400">{sess.topicCovered}</span>
                          </td>
                          <td className="py-3 px-3 text-slate-700 font-medium">
                            {sess.year ? `${sess.year} Year` : `Sem ${sess.semester}`}
                          </td>
                          <td className="py-3 px-3">
                            <span className="px-2 py-0.5 rounded font-bold font-mono text-[10px] bg-slate-100 border border-slate-200 text-slate-800">
                              {sess.section.startsWith('Section') ? sess.section : `Section ${sess.section}`}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-slate-700 font-medium">
                            {sess.facultyName || 'Course Faculty'}
                          </td>
                          <td className="py-3 px-3 text-center font-bold text-emerald-700">
                            {sess.presentCount}
                          </td>
                          <td className="py-3 px-3 text-center font-bold text-red-700">
                            {sess.absentCount}
                          </td>
                          {/* Class Photo Evidence Thumbnail */}
                          <td className="py-3 px-3 text-center">
                            {hasPhoto ? (
                              <button
                                type="button"
                                onClick={() => setVerifyingSession(sess)}
                                className="relative group inline-block rounded overflow-hidden border border-indigo-300 hover:border-indigo-600 shadow-2xs cursor-pointer"
                                title="Click to view class photo evidence and audit record"
                              >
                                <img
                                  src={sess.classPhotoUrl}
                                  alt="Evidence"
                                  loading="lazy"
                                  decoding="async"
                                  className="w-12 h-9 object-cover group-hover:scale-105 transition-transform"
                                />
                                <div className="absolute inset-0 bg-black/30 group-hover:bg-black/10 flex items-center justify-center">
                                  <Camera className="w-3.5 h-3.5 text-white drop-shadow-xs" />
                                </div>
                              </button>
                            ) : (
                              <span className="text-[10px] text-amber-700 font-semibold bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                                Missing
                              </span>
                            )}
                          </td>
                          {/* Status */}
                          <td className="py-3 px-3 text-center">
                            <span
                              className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${
                                hasPhoto
                                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border border-amber-200'
                              }`}
                            >
                              {hasPhoto ? 'Photo Verified' : 'Logged'} ({turnout}%)
                            </span>
                          </td>
                          {/* Actions */}
                          <td className="py-3 px-3 text-center">
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => setVerifyingSession(sess)}
                                className="p-1 rounded text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition-colors cursor-pointer"
                                title="Open full attendance roll and dispute verification"
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                              {isTeacherOrAdmin && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleStartEditSession(sess)}
                                    className="p-1 rounded text-slate-400 hover:text-amber-600 hover:bg-amber-50 transition-colors cursor-pointer"
                                    title="Edit Attendance Session Record"
                                  >
                                    <Edit3 className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeleteConfirmId(sess.id)}
                                    className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                                    title="Delete Attendance Session Record"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 3. SUBJECT-WISE STUDENT VIEW (Strictly isolated to authentic student accounts) */}
      {activeTab === 'studentView' && (
        <div className="space-y-4">
          {/* Missed Learning Catch-Up Alert Banner */}
          {missedClasses.length > 0 && (
            <div className="bg-amber-50/90 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-amber-900">
                    Missed Learning Catch-Up Alert ({missedClasses.length} Absence{missedClasses.length === 1 ? '' : 's'} Recorded)
                  </h4>
                  <p className="text-[11px] text-amber-700 mt-0.5">
                    Review lecture topics covered during your absent sessions and access study notes to stay on track.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('missedCatchUp')}
                className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer shadow-xs"
              >
                <span>Catch Up on Missed Topics</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Enrolled Subject Breakdown Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {displayedAttendance.length === 0 ? (
              <div className="col-span-2 bg-white rounded-2xl border border-[#D9E6DE] p-12 text-center text-slate-500">
                <CalendarCheck className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                <p className="font-semibold text-slate-700">
                  {isSimulatingRole && isStudentRole
                    ? 'Role Simulation Mode — No Personal Attendance'
                    : isRealStudent
                    ? 'No attendance records available'
                    : 'Administrator Academic View — Protected Student Records'}
                </p>
                <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto leading-relaxed">
                  {isSimulatingRole && isStudentRole
                    ? 'Administrator preview session does not attach any student\'s personal attendance records. To inspect institutional records, use Attendance History or Shortage Roll.'
                    : isRealStudent
                    ? 'There are no attendance records registered for your account yet.'
                    : 'Personal student attendance breakdowns are strictly isolated to authentic student accounts.'}
                </p>
              </div>
            ) : (
              displayedAttendance.map(item => {
                const isWarning = item.totalClasses > 0 && item.percentage < 75;
                const isZeroSession = item.totalClasses === 0;

                return (
                  <div
                    key={item.subjectId || item.subjectCode}
                    className="bg-white p-4 rounded-xl border border-[#D9E6DE] hover:border-[#1B8B67] hover:shadow-2xs transition-all"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-[#EBF3EE] border border-[#D9E6DE] text-[#14382C]">
                          {item.subjectCode}
                        </span>
                        <h3 className="text-xs font-bold text-slate-900 mt-1">{item.subjectName}</h3>
                        <p className="text-[11px] text-slate-500 mt-0.5">Faculty: {item.facultyName}</p>
                      </div>
                      <span
                        className={`text-lg font-bold font-mono ${
                          isZeroSession ? 'text-slate-400' : isWarning ? 'text-[#DC2626]' : 'text-emerald-700'
                        }`}
                      >
                        {isZeroSession ? '—' : `${item.percentage}%`}
                      </span>
                    </div>

                    <div className="mt-3">
                      <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isZeroSession ? 'bg-slate-200' : isWarning ? 'bg-[#DC2626]' : 'bg-[#10B981]'
                          }`}
                          style={{ width: `${isZeroSession ? 0 : Math.min(100, item.percentage)}%` }}
                        />
                      </div>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-600">
                      {isZeroSession ? (
                        <span className="text-slate-400 italic">No lecture sessions conducted yet</span>
                      ) : (
                        <span>
                          Conducted: <strong className="text-slate-900">{item.totalClasses}</strong> | Attended:{' '}
                          <strong className="text-slate-900">{item.attendedClasses}</strong>
                        </span>
                      )}

                      {isZeroSession ? (
                        <span className="text-slate-400 font-medium text-[10px]">Pending Records</span>
                      ) : isWarning ? (
                        <span className="text-red-700 font-bold bg-red-50 px-2 py-0.5 rounded border border-red-200 text-[10px]">
                          Shortage Alert
                        </span>
                      ) : (
                        <span className="text-emerald-700 font-semibold flex items-center gap-1 text-[10px]">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600" /> Compliant
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* 4. PERSONAL ATTENDANCE LOG (Strictly logged-in student's personal session records) */}
      {activeTab === 'myHistory' && (
        <div className="space-y-4">
          {/* Functional Personal Filter Bar */}
          <div className="bg-white p-4 rounded-xl border border-[#D9E6DE] space-y-3 shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search by topic, instructor, or course..."
                  value={historySearch}
                  onChange={e => setHistorySearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[#D9E6DE] text-xs bg-[#F9FCFA] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#1B8B67]"
                />
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={historySubjectFilter}
                  onChange={e => setHistorySubjectFilter(e.target.value)}
                  className="p-1.5 rounded-lg border border-[#D9E6DE] bg-white font-medium text-slate-800 text-xs"
                >
                  <option value="all">All Enrolled Courses ({myClassSubjects.length})</option>
                  {myClassSubjects.map(sub => (
                    <option key={sub.id} value={sub.code}>
                      {sub.code} - {sub.name}
                    </option>
                  ))}
                </select>

                <select
                  value={historyStatusFilter}
                  onChange={e => setHistoryStatusFilter(e.target.value as any)}
                  className="p-1.5 rounded-lg border border-[#D9E6DE] bg-white font-medium text-slate-800 text-xs"
                >
                  <option value="all">All Statuses</option>
                  <option value="present">Present Only</option>
                  <option value="absent">Absent Only</option>
                </select>
              </div>
            </div>
          </div>

          {/* Personal Lecture Log Table */}
          <div className="bg-white rounded-xl border border-[#D9E6DE] overflow-hidden shadow-2xs">
            {filteredPersonalHistory.length === 0 ? (
              <div className="p-12 text-center text-slate-500">
                <CalendarCheck className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                <p className="font-semibold text-slate-700">No attendance history records found</p>
                <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                  {personalHistory.length === 0
                    ? 'No lecture attendance records have been registered for your account yet.'
                    : 'No records match your selected filter criteria. Try resetting the filters.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-slate-600 font-bold uppercase text-[10px]">
                    <tr>
                      <th className="py-3 px-4">Date & Time</th>
                      <th className="py-3 px-4">Course</th>
                      <th className="py-3 px-4">Instructor</th>
                      <th className="py-3 px-4">Topic Covered</th>
                      <th className="py-3 px-4 text-right">Attendance Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {filteredPersonalHistory.map(rec => (
                      <tr key={rec.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-4">
                          <span className="font-bold text-slate-900 font-mono block">{rec.date}</span>
                          <span className="text-[10px] text-slate-500">{rec.slot}</span>
                        </td>
                        <td className="py-3 px-4">
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-[#EBF3EE] border border-[#D9E6DE] text-[#14382C]">
                            {rec.subjectCode}
                          </span>
                          <span className="font-semibold text-slate-900 ml-1.5">{rec.subjectName}</span>
                        </td>
                        <td className="py-3 px-4 text-slate-700">
                          {rec.facultyName}
                        </td>
                        <td className="py-3 px-4 text-slate-600 max-w-xs truncate" title={rec.topicCovered}>
                          {rec.topicCovered || <span className="italic text-slate-400">Regular lecture session</span>}
                        </td>
                        <td className="py-3 px-4 text-right">
                          {rec.status === 'present' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-bold text-[10px] bg-emerald-50 text-emerald-800 border border-emerald-200">
                              <CheckCircle2 className="w-3 h-3 text-emerald-600" /> Present
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-bold text-[10px] bg-red-50 text-red-800 border border-red-200">
                              <X className="w-3 h-3 text-red-600" /> Absent
                            </span>
                          )}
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

      {/* 5. PERSONAL SHORTAGE STATUS (Strictly logged-in student's shortage standing) */}
      {activeTab === 'myShortage' && (
        <div className="space-y-4">
          {personalShortageSubjects.length > 0 ? (
            <div className="space-y-4">
              <div className="bg-[#FEF2F2] border border-[#FCA5A5] rounded-xl p-5 text-[#991B1B] shadow-2xs">
                <div className="flex items-start gap-3">
                  <AlertOctagon className="w-6 h-6 text-[#DC2626] shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-sm font-bold text-[#991B1B]">
                      Statutory Attendance Shortage Warning ({personalShortageSubjects.length} Course{personalShortageSubjects.length === 1 ? '' : 's'} Below 75% Cutoff)
                    </h3>
                    <p className="text-xs text-[#B91C1C] mt-1 leading-relaxed">
                      University Academic Regulations require a minimum of 75% attendance in each individual course to remain eligible to appear for End-Semester examinations.
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {personalShortageSubjects.map(sub => {
                  const neededClasses = Math.max(1, Math.ceil((0.75 * sub.totalClasses - sub.attendedClasses) / 0.25));

                  return (
                    <div
                      key={sub.subjectId || sub.subjectCode}
                      className="bg-white rounded-xl border border-red-200 p-5 shadow-2xs space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-red-50 text-red-800 border border-red-200">
                            {sub.subjectCode}
                          </span>
                          <h4 className="font-bold text-slate-900 text-sm mt-1">{sub.subjectName}</h4>
                          <p className="text-xs text-slate-500 mt-0.5">Faculty: {sub.facultyName}</p>
                        </div>
                        <span className="text-xl font-black font-mono text-[#DC2626]">
                          {sub.percentage}%
                        </span>
                      </div>

                      <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#DC2626] rounded-full transition-all"
                          style={{ width: `${Math.min(100, sub.percentage)}%` }}
                        />
                      </div>

                      <div className="p-3 bg-red-50/60 rounded-lg border border-red-100 text-xs space-y-1">
                        <div className="flex items-center justify-between font-semibold text-slate-700">
                          <span>Attended:</span>
                          <span className="font-mono text-slate-900">{sub.attendedClasses} / {sub.totalClasses} classes</span>
                        </div>
                        <div className="flex items-center justify-between font-semibold text-red-800 pt-1 border-t border-red-100">
                          <span>Recovery Action:</span>
                          <span className="font-bold">Attend next {neededClasses} consecutive class{neededClasses > 1 ? 'es' : ''}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-[#D9E6DE] p-10 text-center shadow-2xs space-y-3">
              <div className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-7 h-7 text-emerald-600" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Full Academic Compliance — All Caught Up!
                </h3>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto leading-relaxed">
                  You meet the statutory 75% minimum attendance requirement in all enrolled courses.
                  {totalClasses > 0 && ` Your aggregate attendance is ${overallPercentage}% (${totalAttended}/${totalClasses} lectures attended).`}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 6. MISSED TOPICS & LEARNING CATCH-UP TAB (Requirement 4) */}
      {activeTab === 'missedCatchUp' && isStudentRole && (
        <div className="space-y-4">
          {/* Functional Catch-Up Filter Bar */}
          <div className="bg-white p-4 rounded-xl border border-[#D9E6DE] space-y-3 shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search missed topics by keyword, syllabus title, or course..."
                  value={missedSearch}
                  onChange={e => setMissedSearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[#D9E6DE] text-xs bg-[#F9FCFA] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#1B8B67]"
                />
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={missedSubjectFilter}
                  onChange={e => setMissedSubjectFilter(e.target.value)}
                  className="p-1.5 rounded-lg border border-[#D9E6DE] bg-white font-medium text-slate-800 text-xs"
                >
                  <option value="all">All Enrolled Courses ({myClassSubjects.length})</option>
                  {myClassSubjects.map(sub => (
                    <option key={sub.id} value={sub.code}>
                      {sub.code} - {sub.name}
                    </option>
                  ))}
                </select>

                <div className="px-2.5 py-1.5 rounded-lg bg-[#EBF3EE] border border-[#D9E6DE] text-[11px] font-bold text-[#14382C] shrink-0">
                  {filteredMissedClasses.length} Missed Class{filteredMissedClasses.length === 1 ? '' : 'es'}
                </div>
              </div>
            </div>
          </div>

          {/* Missed Classes Dossier */}
          {filteredMissedClasses.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#D9E6DE] p-12 text-center shadow-2xs space-y-3">
              <div className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-7 h-7 text-emerald-600" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {missedClasses.length === 0
                    ? '100% Lecture Attendance — No Missed Classes!'
                    : 'No Missed Sessions Match Your Filters'}
                </h3>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto leading-relaxed">
                  {missedClasses.length === 0
                    ? 'You have maintained presence in all conducted lecture and lab sessions. All topics and materials remain up to date.'
                    : 'Try clearing your search query or selecting "All Enrolled Courses" to inspect your recorded absences.'}
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredMissedClasses.map(rec => {
                const topic = rec.topicCovered;
                const isTopicRecorded = Boolean(
                  topic &&
                  topic.trim() !== '' &&
                  !topic.toLowerCase().includes('regular lecture')
                );
                const displayTopic = topic && isTopicRecorded
                  ? topic.trim()
                  : 'Topic details not yet available';

                const subject = subjects.find(
                  s =>
                    (rec.subjectId && s.id === rec.subjectId) ||
                    (rec.subjectCode && s.code.toUpperCase() === rec.subjectCode.toUpperCase())
                );

                // Link session to unit / chapter if recorded topic matches
                let linkedUnit: { unitNumber: number; title: string; id?: string } | null = null;
                if (topic && isTopicRecorded && subject?.units && subject.units.length > 0) {
                  const topicLower = topic.toLowerCase();
                  const foundUnit = subject.units.find(u => {
                    const uTitleLower = (u.title || '').toLowerCase();
                    if (uTitleLower && (topicLower.includes(uTitleLower) || uTitleLower.includes(topicLower))) {
                      return true;
                    }
                    return (u.topics || []).some(t => {
                      const tTitleLower = (t.title || '').toLowerCase();
                      return tTitleLower && (topicLower.includes(tTitleLower) || tTitleLower.includes(topicLower));
                    });
                  });
                  if (foundUnit) {
                    linkedUnit = {
                      unitNumber: foundUnit.unitNumber,
                      title: foundUnit.title,
                      id: foundUnit.id
                    };
                  }
                }

                // Match uploaded study notes from MasterNotes
                const matchingNotes = (notes || []).filter(n => {
                  const noteSubCode = (n.subjectCode || '').trim().toUpperCase();
                  const recSubCode = (rec.subjectCode || '').trim().toUpperCase();
                  const noteSubId = n.subjectId || '';
                  const recSubId = rec.subjectId || '';

                  const matchesSubject =
                    (noteSubCode && recSubCode && noteSubCode === recSubCode) ||
                    (noteSubId && recSubId && noteSubId === recSubId);

                  if (!matchesSubject) return false;

                  if (n.section && n.section !== 'All Sections' && rec.section && n.section !== rec.section) {
                    return false;
                  }

                  if (isTopicRecorded && topic) {
                    const topLower = topic.toLowerCase();
                    if (linkedUnit?.id && n.unitId === linkedUnit.id) return true;
                    if (n.unitOrTopic && (n.unitOrTopic.toLowerCase().includes(topLower) || topLower.includes(n.unitOrTopic.toLowerCase()))) return true;
                    if (n.title && (n.title.toLowerCase().includes(topLower) || topLower.includes(n.title.toLowerCase()))) return true;
                  }

                  if (linkedUnit?.id && n.unitId === linkedUnit.id) return true;

                  return false;
                });

                return (
                  <div
                    key={rec.id}
                    className="bg-white rounded-2xl border border-[#D9E6DE] hover:border-[#1B8B67] p-5 shadow-2xs transition-all space-y-4"
                  >
                    {/* Header: Date, Slot, Subject, and Status */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-[#EAF0EC]">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-[#EBF3EE] border border-[#D9E6DE] text-[#14382C]">
                          {rec.subjectCode}
                        </span>
                        <h4 className="text-sm font-bold text-slate-900">{rec.subjectName}</h4>
                        {rec.section && (
                          <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                            {rec.section}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-xs font-mono font-bold text-slate-700 bg-slate-50 px-2.5 py-1 rounded-md border border-slate-200">
                          {rec.date} • {rec.slot}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold text-[10px] bg-red-50 text-red-700 border border-red-200">
                          <X className="w-3 h-3 text-red-600" /> Recorded Absence
                        </span>
                      </div>
                    </div>

                    {/* Missed Topic & Syllabus Unit Linkage */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Topic Card */}
                      <div className="p-3.5 rounded-xl bg-[#F9FCFA] border border-[#D9E6DE] space-y-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                          Missed Topic Covered
                        </span>
                        <div className="flex items-start gap-2 pt-0.5">
                          <BookOpen className="w-4 h-4 text-[#1B8B67] shrink-0 mt-0.5" />
                          <div>
                            <p className={`text-xs font-bold ${isTopicRecorded ? 'text-slate-900' : 'text-slate-400 italic'}`}>
                              {displayTopic}
                            </p>
                            <p className="text-[10px] text-slate-500 mt-0.5">
                              Faculty Instructor: <strong>{rec.facultyName || 'Course Faculty'}</strong>
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Unit / Chapter Card */}
                      <div className="p-3.5 rounded-xl bg-[#F9FCFA] border border-[#D9E6DE] space-y-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                          Syllabus Unit / Module Linkage
                        </span>
                        <div className="flex items-start gap-2 pt-0.5">
                          <BookMarked className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                          <div>
                            {linkedUnit ? (
                              <>
                                <p className="text-xs font-bold text-slate-900">
                                  Unit {linkedUnit.unitNumber}: {linkedUnit.title}
                                </p>
                                <p className="text-[10px] text-emerald-700 font-semibold mt-0.5 flex items-center gap-1">
                                  <CheckCircle2 className="w-3 h-3 text-emerald-600" /> Mapped to official syllabus curriculum
                                </p>
                              </>
                            ) : isTopicRecorded ? (
                              <>
                                <p className="text-xs text-slate-600 font-medium">
                                  Independent Lecture Session Topic
                                </p>
                                <p className="text-[10px] text-slate-400 mt-0.5">
                                  Course curriculum alignment pending syllabus unit tag
                                </p>
                              </>
                            ) : (
                              <>
                                <p className="text-xs text-slate-400 italic">
                                  Unit details not yet linked
                                </p>
                                <p className="text-[10px] text-slate-400 mt-0.5">
                                  Requires lecture topic entry from faculty
                                </p>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Catch-Up Learning Resources / Study Notes */}
                    <div className="pt-2">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                          <FileText className="w-3.5 h-3.5 text-[#1B8B67]" />
                          <span>Catch-Up Learning Resources & Handouts</span>
                        </span>
                        <span className="text-[10px] font-semibold text-slate-500">
                          {matchingNotes.length > 0
                            ? `${matchingNotes.length} Resource${matchingNotes.length === 1 ? '' : 's'} Available`
                            : 'Pending Upload'}
                        </span>
                      </div>

                      {matchingNotes.length > 0 ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {matchingNotes.map(note => (
                            <div
                              key={note.id}
                              className="p-3 rounded-xl border border-[#D9E6DE] bg-white hover:border-[#1B8B67] hover:shadow-2xs transition-all flex items-center justify-between gap-3 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-[#EBF3EE] text-[#1B8B67] border border-[#D9E6DE]">
                                    {note.materialType || 'Lecture Notes'}
                                  </span>
                                  {note.fileSize && (
                                    <span className="text-[9px] text-slate-400 font-mono">
                                      {note.fileSize}
                                    </span>
                                  )}
                                </div>
                                <h5 className="font-bold text-slate-900 mt-1 truncate" title={note.title}>
                                  {note.title}
                                </h5>
                                <p className="text-[10px] text-slate-500 truncate mt-0.5">
                                  By {note.uploadedByName || 'Faculty'}
                                </p>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleViewNote(note)}
                                  className="px-2.5 py-1.5 rounded-lg border border-[#D9E6DE] bg-[#F9FCFA] hover:bg-white text-slate-700 font-bold text-[11px] flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
                                  title="Open note in new tab"
                                >
                                  <Eye className="w-3 h-3 text-[#1B8B67]" />
                                  <span>View</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDownloadNote(note)}
                                  className="p-1.5 rounded-lg bg-[#1B8B67] hover:bg-[#167557] text-white cursor-pointer transition-colors shadow-2xs"
                                  title="Download note file"
                                >
                                  <Download className="w-3 h-3 text-white" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="p-3.5 rounded-xl border border-dashed border-amber-300 bg-amber-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                          <div className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                            <span className="font-semibold text-amber-900">
                              Resource pending faculty upload
                            </span>
                            <span className="text-slate-500 text-[11px] hidden sm:inline">
                              — No handouts or study materials attached to this session yet.
                            </span>
                          </div>
                          <span className="text-[10px] font-semibold text-amber-800 bg-amber-100 px-2 py-0.5 rounded border border-amber-200 shrink-0">
                            Check with {rec.facultyName || 'Course Instructor'}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 4. SHORTAGE ROLL (Requirement 3: Subject-Wise Attendance Shortage <75% Cutoff) */}
      {activeTab === 'shortage' && isTeacherOrAdmin && !isRealStudent && (
        <div className="bg-white rounded-lg border border-[#E2E8F0] p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-xs font-bold text-[#0F172A] uppercase tracking-wider flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-[#DC2626]" />
                Official Subject Attendance Shortage Watchlist (&lt;75% Cutoff)
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Statutory attendance shortage calculated per enrolled subject using authentic lecture session records
              </p>
            </div>
            <button className="px-3 py-1.5 rounded-md text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 flex items-center gap-1.5 border border-[#E2E8F0] cursor-pointer shadow-2xs">
              <Download className="w-3.5 h-3.5 text-slate-500" />
              Download Advisory Circular
            </button>
          </div>

          {/* Shortage Filter Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                Filter by Assigned Course
              </label>
              <select
                value={shortageSubjectId}
                onChange={e => setShortageSubjectId(e.target.value)}
                className="w-full p-2 rounded-md border border-[#E2E8F0] bg-white font-medium text-slate-800 focus:ring-1 focus:ring-[#4F46E5]"
              >
                <option value="all">All Assigned Courses ({availableSubjects.length})</option>
                {availableSubjects.map(sub => (
                  <option key={sub.id} value={sub.id}>
                    {sub.code} - {sub.name} ({sub.section || 'All Sections'})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                Filter by Section
              </label>
              <select
                value={shortageSection}
                onChange={e => setShortageSection(e.target.value)}
                className="w-full p-2 rounded-md border border-[#E2E8F0] bg-white font-medium text-slate-800 focus:ring-1 focus:ring-[#4F46E5]"
              >
                <option value="all">All Class Sections</option>
                <option value="Section A">Section A</option>
                <option value="Section B">Section B</option>
              </select>
            </div>
          </div>

          {/* Summary Counter Bar */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 text-slate-700 font-semibold text-[11px]">
              Total Flagged Students: <strong className="text-slate-900">{shortageData.length}</strong>
            </span>
            <span className="px-2.5 py-1 rounded-md bg-red-50 border border-red-200 text-red-800 font-semibold text-[11px]">
              Critical (&lt;65%):{' '}
              <strong className="text-red-900">
                {shortageData.filter(s => s.percentage < 65).length}
              </strong>
            </span>
            <span className="px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-amber-800 font-semibold text-[11px]">
              Warning (65%–74.9%):{' '}
              <strong className="text-amber-900">
                {shortageData.filter(s => s.percentage >= 65 && s.percentage < 75).length}
              </strong>
            </span>
          </div>

          <div className="divide-y divide-slate-100 border border-[#E2E8F0] rounded-md overflow-hidden bg-white">
            {shortageData.length === 0 ? (
              <div className="p-8 text-center text-slate-500">
                <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-1.5" />
                <p className="font-semibold text-slate-800">No attendance shortages identified</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  All enrolled candidates maintain attendance &ge; 75% for the selected subject and section.
                </p>
              </div>
            ) : (
              shortageData.map(st => (
                <div
                  key={st.id}
                  className="p-3.5 hover:bg-slate-50/70 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-100 border border-slate-200 text-slate-800">
                        {st.usn}
                      </span>
                      <h3 className="font-bold text-slate-900 text-sm">{st.studentName}</h3>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          st.shortageStatus === 'critical'
                            ? 'bg-red-100 text-red-800 border border-red-300'
                            : 'bg-amber-100 text-amber-800 border border-amber-300'
                        }`}
                      >
                        {st.shortageStatus === 'critical'
                          ? 'Critical Shortage (<65%)'
                          : 'Shortage Alert (<75%)'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                      <span className="font-semibold text-slate-800">
                        {st.subjectCode} — {st.subjectName}
                      </span>
                      <span>•</span>
                      <span>{st.department}</span>
                      <span>•</span>
                      <span>Yr {st.year} ({st.section})</span>
                      <span>•</span>
                      <span>
                        Conducted: <strong className="text-slate-900">{st.totalClasses}</strong> | Attended:{' '}
                        <strong className="text-slate-900">{st.attendedClasses}</strong>
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 shrink-0">
                    <div className="text-right">
                      <span
                        className={`text-xl font-bold font-mono ${
                          st.shortageStatus === 'critical' ? 'text-red-600' : 'text-amber-600'
                        }`}
                      >
                        {st.percentage}%
                      </span>
                      <p className="text-[10px] text-slate-400">Cutoff: 75%</p>
                    </div>
                    <button
                      type="button"
                      className="px-3 py-1.5 rounded-md bg-red-600 hover:bg-red-700 text-white font-semibold text-xs cursor-pointer shadow-2xs transition-colors"
                    >
                      Issue Notice
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* DISPUTE VERIFICATION & COMPLETE SESSION DOSSIER MODAL (Requirement #12) */}
      {verifyingSession && isTeacherOrAdmin && !isRealStudent && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-[#E2E8F0] max-w-2xl w-full p-5 shadow-2xl animate-in fade-in zoom-in-95 max-h-[90vh] overflow-y-auto space-y-4">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[#E2E8F0]">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-indigo-600" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Official Attendance Record & Dispute Verification Dossier
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Transparent session audit trail backed by photographic evidence
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setVerifyingSession(null)}
                className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Session Metadata Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs">
              <div>
                <span className="text-[10px] font-bold text-slate-400 uppercase block">Session Date & Time</span>
                <span className="font-semibold text-slate-900 font-mono">
                  {verifyingSession.date} • {verifyingSession.time || verifyingSession.slot.split('-')[0].trim()}
                </span>
                <p className="text-[10px] text-slate-500">{verifyingSession.slot}</p>
              </div>

              <div>
                <span className="text-[10px] font-bold text-slate-400 uppercase block">Course Subject</span>
                <span className="font-semibold text-slate-900">
                  {verifyingSession.subjectCode} - {verifyingSession.subjectName}
                </span>
              </div>

              <div>
                <span className="text-[10px] font-bold text-slate-400 uppercase block">Academic Cohort</span>
                <span className="font-semibold text-slate-900">
                  {verifyingSession.year ? `${verifyingSession.year} Year` : `Sem ${verifyingSession.semester}`} • {verifyingSession.section}
                </span>
              </div>

              <div>
                <span className="text-[10px] font-bold text-slate-400 uppercase block">Faculty In-Charge</span>
                <span className="font-semibold text-slate-900">{verifyingSession.facultyName || 'Course Faculty'}</span>
              </div>

              <div>
                <span className="text-[10px] font-bold text-slate-400 uppercase block">Attendance Turnout</span>
                <span className="font-semibold text-slate-900">
                  <strong className="text-emerald-700">{verifyingSession.presentCount} Present</strong>,{' '}
                  <strong className="text-red-700">{verifyingSession.absentCount} Absent</strong>
                </span>
              </div>

              <div>
                <span className="text-[10px] font-bold text-slate-400 uppercase block">Session Topic</span>
                <span className="font-semibold text-slate-700 truncate block" title={verifyingSession.topicCovered}>
                  {verifyingSession.topicCovered}
                </span>
              </div>
            </div>

            {/* CLASS PHOTO EVIDENCE DISPLAY */}
            <div className="space-y-2">
              <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5 uppercase tracking-wider">
                <Camera className="w-4 h-4 text-indigo-600" />
                Classroom Photographic Proof
              </span>
              {verifyingSession.classPhotoUrl ? (
                <div className="relative rounded-lg overflow-hidden border border-indigo-200 bg-slate-950">
                  <img
                    src={verifyingSession.classPhotoUrl}
                    alt="Class photo proof"
                    loading="lazy"
                    decoding="async"
                    className="w-full max-h-72 object-cover"
                  />
                  <div className="absolute bottom-0 inset-x-0 bg-black/75 p-2 text-white text-xs flex items-center justify-between">
                    <span className="flex items-center gap-1 text-emerald-400 font-semibold text-[11px]">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      Class Photo Authenticated
                    </span>
                    <span className="font-mono text-[10px] text-slate-300">
                      Timestamp: {verifyingSession.classPhotoTimestamp || verifyingSession.submittedAt || verifyingSession.date}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-md border border-amber-200 bg-amber-50 text-amber-900 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>No photographic evidence file is attached for this legacy record.</span>
                </div>
              )}
            </div>

            {/* STUDENT BY STUDENT ROLL BREAKDOWN */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  Individual Candidate Verification Roll ({verifyingSession.records?.length || 0} Students)
                </span>
              </div>

              <div className="max-h-60 overflow-y-auto rounded-md border border-[#E2E8F0] divide-y divide-slate-100 text-xs">
                {verifyingSession.records && verifyingSession.records.length > 0 ? (
                  verifyingSession.records.map(rec => (
                    <div
                      key={rec.studentId}
                      className="p-2.5 flex items-center justify-between hover:bg-slate-50 transition-colors"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700">
                          {rec.usn}
                        </span>
                        <span className="font-semibold text-slate-900">{rec.studentName}</span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded font-bold text-[10px] uppercase ${
                          rec.status === 'present'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-red-50 text-red-800 border border-red-200'
                        }`}
                      >
                        {rec.status}
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="p-4 text-center text-slate-400">No individual student records available.</div>
                )}
              </div>
            </div>

            {/* Modal Actions */}
            <div className="pt-2 flex items-center justify-between border-t border-[#E2E8F0]">
              <p className="text-[10px] text-slate-500 max-w-sm">
                Student disputes regarding attendance entries should be reviewed against this classroom photo evidence and verified timetable slot.
              </p>
              <button
                type="button"
                onClick={() => setVerifyingSession(null)}
                className="px-4 py-2 rounded-md bg-[#0F172A] hover:bg-slate-800 text-white font-semibold text-xs cursor-pointer"
              >
                Close Verification Dossier
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmId && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-[#E2E8F0] p-6 max-w-md w-full shadow-xl animate-in fade-in zoom-in-95">
            <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto mb-4">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-center text-[#0F172A] mb-2">
              Delete Attendance Session
            </h3>
            <p className="text-xs text-slate-500 text-center mb-6">
              Are you sure you want to permanently delete this attendance session? This will remove the recorded attendance register and attached photographic proof from the database.
            </p>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setDeleteConfirmId(null)}
                className="px-4 py-2 rounded-md text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (deleteConfirmId) {
                    await deleteAttendanceSessionRecord(deleteConfirmId);
                    setDeleteConfirmId(null);
                    showNotification('success', 'Attendance session and records successfully deleted.');
                  }
                }}
                className="px-4 py-2 rounded-md text-xs font-semibold text-white bg-red-600 hover:bg-red-700 transition-colors cursor-pointer"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5. LIVE DEVICE CAMERA CAPTURE MODAL (Requirement 4) */}
      {isCameraModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E2E8F0] max-w-lg w-full overflow-hidden shadow-2xl animate-in fade-in zoom-in-95 flex flex-col max-h-[92vh]">
            {/* Modal Header */}
            <div className="p-4 border-b border-[#E2E8F0] flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shadow-xs">
                  <Camera className="w-4 h-4 text-white" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2">
                    <span>Live Classroom Camera</span>
                    {cameraStream && !capturedPhotoTemp && (
                      <span className="flex items-center gap-1 text-[10px] text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 font-semibold">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                        LIVE
                      </span>
                    )}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Capture authentic photographic proof of classroom attendance
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeCameraModal}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                title="Close Camera"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Video Viewport / Captured Preview */}
            <div className="relative bg-black flex-1 min-h-[320px] max-h-[55vh] flex items-center justify-center overflow-hidden">
              {cameraError ? (
                <div className="p-6 text-center text-white max-w-sm">
                  <div className="w-12 h-12 rounded-full bg-red-500/20 text-red-400 flex items-center justify-center mx-auto mb-3">
                    <VideoOff className="w-6 h-6" />
                  </div>
                  <h4 className="font-bold text-sm mb-1">Camera Access Issue</h4>
                  <p className="text-xs text-slate-300 mb-4 leading-relaxed">{cameraError}</p>
                  <div className="flex flex-col sm:flex-row items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={startLiveCamera}
                      className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry Camera</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        closeCameraModal();
                        fileInputRef.current?.click();
                      }}
                      className="px-3.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload Image File</span>
                    </button>
                  </div>
                </div>
              ) : capturedPhotoTemp ? (
                <div className="relative w-full h-full flex items-center justify-center">
                  <img
                    src={capturedPhotoTemp}
                    alt="Captured classroom frame"
                    className="max-h-[55vh] w-full object-contain"
                  />
                  <div className="absolute top-3 right-3 bg-black/75 backdrop-blur-xs text-white text-[10px] px-2.5 py-1 rounded-full font-mono flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3 text-emerald-400" />
                    Evidence Preview Ready
                  </div>
                </div>
              ) : (
                <div className="relative w-full h-full flex items-center justify-center">
                  {isCameraLoading && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/70 z-10 text-white">
                      <RefreshCw className="w-7 h-7 animate-spin mb-2 text-indigo-400" />
                      <span className="text-xs font-semibold">Initializing Device Camera...</span>
                    </div>
                  )}
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full max-h-[55vh] object-cover"
                  />
                  {/* Viewfinder Overlay with metadata */}
                  <div className="pointer-events-none absolute inset-4 border border-white/30 rounded-xl flex flex-col justify-between p-3">
                    <div className="flex justify-between text-[10px] text-white/80 font-mono">
                      <span>{currentSubject?.code || 'SESSION'}</span>
                      <span>{section}</span>
                    </div>
                    <div className="text-center text-[10px] text-white/60 tracking-wider uppercase font-semibold">
                      Frame the classroom lecture or laboratory session
                    </div>
                    <div className="flex justify-between text-[10px] text-white/80 font-mono">
                      <span>{date}</span>
                      <span>{slot.split('(')[0].trim() || 'SLOT'}</span>
                    </div>
                  </div>
                </div>
              )}
              {/* Canvas for rendering snapshot */}
              <canvas ref={canvasRef} className="hidden" />
            </div>

            {/* Modal Controls */}
            <div className="p-4 bg-slate-50 border-t border-[#E2E8F0] flex items-center justify-between gap-3">
              {capturedPhotoTemp ? (
                <>
                  <button
                    type="button"
                    onClick={retakePhoto}
                    className="px-4 py-2 rounded-xl border border-[#E2E8F0] bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs flex items-center gap-2 cursor-pointer shadow-xs transition-colors"
                  >
                    <RotateCcw className="w-4 h-4 text-slate-500" />
                    <span>Retake Photo</span>
                  </button>
                  <button
                    type="button"
                    onClick={useCapturedPhoto}
                    className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-2 cursor-pointer shadow-xs transition-colors"
                  >
                    <Check className="w-4 h-4 text-white" />
                    <span>Use Photo as Evidence</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={closeCameraModal}
                    className="px-4 py-2 rounded-xl border border-[#E2E8F0] bg-white hover:bg-slate-100 text-slate-700 font-semibold text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                  {!cameraError && (
                    <button
                      type="button"
                      disabled={isCameraLoading || !cameraStream}
                      onClick={capturePhotoFromVideo}
                      className="px-6 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-xs flex items-center gap-2 cursor-pointer shadow-xs transition-all"
                    >
                      <Camera className="w-4 h-4 text-white" />
                      <span>Capture Photo</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
