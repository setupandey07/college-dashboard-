import React, { useState, useEffect, useMemo } from 'react';
import {
  BookOpen,
  BookOpenCheck,
  CalendarCheck,
  Award,
  Clock,
  Users,
  GraduationCap,
  Search,
  ChevronRight,
  ArrowLeft,
  DoorOpen,
  Layers,
  CheckCircle2,
  Plus,
  Calendar,
  MapPin
} from 'lucide-react';
import { useAcademicData } from '../../context/AcademicDataContext';
import { useAuth } from '../../context/AuthContext';
import { NavTab } from '../layout/Sidebar';
import { Subject } from '../../types';
import { getAllocatedSubjectsForTeacher } from '../../lib/subjectSecurity';
import { fetchAllocatedSubjectsForTeacher, TIMETABLE_DAYS, normalizeTimetableSlots } from '../../services/firestore';
import { getUnifiedStudents, getClassroomStudentCount } from '../../lib/studentCalculations';
import { normalizeSectionCode } from '../../lib/subjectSync';
import {
  ACADEMIC_SECTIONS,
  formatAcademicSectionLabel,
  normalizeValidAcademicSection,
  toAcademicSectionLabelIfValid
} from '../../lib/academicConstants';
import { FacultySubjectSelectionModal } from '../dashboard/FacultySubjectSelectionModal';

interface AllocatedCoursesModuleProps {
  initialSubjectId?: string;
  onNavigate: (tab: NavTab, options?: { subjectId?: string }) => void;
}

export const AllocatedCoursesModule: React.FC<AllocatedCoursesModuleProps> = ({
  initialSubjectId,
  onNavigate
}) => {
  const { currentUser } = useAuth();
  const {
    subjects,
    departments,
    students,
    users,
    timetables,
    attendanceSessions,
    loadingState
  } = useAcademicData();

  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(initialSubjectId || null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterSem, setFilterSem] = useState<string>('all');
  const [isSubjectSelectionOpen, setIsSubjectSelectionOpen] = useState(false);
  const [dbAllocatedIds, setDbAllocatedIds] = useState<Set<string> | null>(null);

  // Sync with initialSubjectId when opened for a specific course
  useEffect(() => {
    setSelectedSubjectId(initialSubjectId || null);
  }, [initialSubjectId]);

  // Verify teacher's allocated courses directly from Firestore allocation records
  useEffect(() => {
    let active = true;
    if (!currentUser?.id) return;
    fetchAllocatedSubjectsForTeacher(currentUser)
      .then(fetched => {
        if (!active) return;
        setDbAllocatedIds(new Set(fetched.map(s => s.id)));
      })
      .catch(() => {
        // Fallback smoothly to live AcademicDataContext subjects subscription
      });
    return () => {
      active = false;
    };
  }, [currentUser?.id, currentUser?.assignedSubjectIds, currentUser?.teachingAssignments]);

  const allocatedCourses = useMemo(() => {
    const contextAllocated = getAllocatedSubjectsForTeacher(currentUser, subjects, departments);
    if (!dbAllocatedIds || dbAllocatedIds.size === 0) {
      return contextAllocated;
    }
    const mergedMap = new Map<string, Subject>();
    contextAllocated.forEach(s => mergedMap.set(s.id, s));
    subjects.forEach(s => {
      if (dbAllocatedIds.has(s.id)) {
        mergedMap.set(s.id, s);
      }
    });
    return Array.from(mergedMap.values());
  }, [currentUser, subjects, departments, dbAllocatedIds]);

  const unifiedStudents = useMemo(
    () => getUnifiedStudents(students, users, departments),
    [students, users, departments]
  );

  // Resolve sections taught for a given subject (restricted strictly to Section A & B)
  const getSectionsForSubject = (sub: Subject): string[] => {
    const secSet = new Set<string>();
    if (Array.isArray(currentUser?.teachingAssignments)) {
      currentUser.teachingAssignments.forEach(ta => {
        if (ta.subjectId === sub.id || ta.subjectCode === sub.code) {
          const valid = toAcademicSectionLabelIfValid(ta.section);
          if (valid) secSet.add(valid);
        }
      });
    }
    if (sub.sectionFaculty) {
      Object.entries(sub.sectionFaculty).forEach(([secKey, assignment]) => {
        if (assignment?.facultyId === currentUser?.id) {
          const valid = normalizeValidAcademicSection(secKey);
          if (valid) {
            secSet.add(formatAcademicSectionLabel(valid));
          }
        }
      });
    }
    if (secSet.size === 0) {
      const subValid = normalizeValidAcademicSection(sub.section);
      if (subValid) {
        secSet.add(formatAcademicSectionLabel(subValid));
      } else if (currentUser?.assignedSection) {
        const userValid = normalizeValidAcademicSection(currentUser.assignedSection);
        secSet.add(formatAcademicSectionLabel(userValid || ACADEMIC_SECTIONS[0]));
      } else {
        secSet.add(formatAcademicSectionLabel(ACADEMIC_SECTIONS[0]));
      }
    }
    return Array.from(secSet).sort();
  };

  const getCourseMetrics = (sub: Subject) => {
    const units = sub.units || [];
    let totalTopics = 0;
    let completedTopics = 0;
    let inProgressTopics = 0;
    units.forEach(u => {
      (u.topics || []).forEach(t => {
        totalTopics += 1;
        if (t.completed || t.status === 'completed') completedTopics += 1;
        else if (t.status === 'in_progress') inProgressTopics += 1;
      });
    });

    const pct = totalTopics > 0
      ? Math.round((completedTopics / totalTopics) * 100)
      : sub.totalHoursPlanned > 0
      ? Math.min(100, Math.round(((sub.hoursConducted || 0) / sub.totalHoursPlanned) * 100))
      : 0;

    const assignedSections = getSectionsForSubject(sub);
    const yrNum = sub.year || Math.ceil((sub.semester || 1) / 2);
    const deptCode = sub.departmentCode || currentUser?.departmentCode || '';
    const enrolledCount = assignedSections.reduce(
      (sum, sec) => sum + getClassroomStudentCount(unifiedStudents, deptCode, yrNum, sub.semester || 1, sec),
      0
    );

    const courseSessions = attendanceSessions.filter(
      sess => sess.subjectId === sub.id || sess.subjectCode === sub.code
    );

    return {
      totalUnits: units.length,
      totalTopics,
      completedTopics,
      inProgressTopics,
      pct,
      assignedSections,
      enrolledCount,
      sessionsCount: courseSessions.length,
      weeklyHours: sub.type === 'lab' ? 3 : Math.max(3, sub.credits || 3)
    };
  };

  const filteredCourses = useMemo(() => {
    return allocatedCourses.filter(sub => {
      const matchSem = filterSem === 'all' || String(sub.semester) === filterSem;
      const q = searchQuery.trim().toLowerCase();
      const matchSearch =
        !q ||
        sub.code.toLowerCase().includes(q) ||
        sub.name.toLowerCase().includes(q) ||
        (sub.departmentCode || '').toLowerCase().includes(q);
      return matchSem && matchSearch;
    });
  }, [allocatedCourses, filterSem, searchQuery]);

  const selectedCourse = useMemo(
    () => allocatedCourses.find(s => s.id === selectedSubjectId) || null,
    [allocatedCourses, selectedSubjectId]
  );

  // Weekly timetable slots for selected course
  const selectedCourseTimetableSlots = useMemo(() => {
    if (!selectedCourse) return [];
    const results: { day: string; timeRange: string; room: string; section: string }[] = [];
    timetables.forEach(tt => {
      const normalizedSlots = normalizeTimetableSlots(tt.slotsConfig);
      TIMETABLE_DAYS.forEach(day => {
        const daySchedule = tt.schedule?.[day];
        if (!daySchedule) return;
        Object.entries(daySchedule).forEach(([slotId, cell]) => {
          if (!cell) return;
          if (cell.subjectId === selectedCourse.id || cell.subjectCode === selectedCourse.code) {
            const slotMeta = normalizedSlots.find(s => s.id === slotId);
            results.push({
              day,
              timeRange: cell.timeRange || slotMeta?.timeRange || slotId,
              room: cell.roomNumber || cell.room || 'Lecture Hall',
              section: `${tt.departmentCode} Yr ${tt.academicYear} • ${tt.sectionName}`
            });
          }
        });
      });
    });
    return results;
  }, [selectedCourse, timetables]);

  const totalWeeklyHours = allocatedCourses.reduce(
    (sum, s) => sum + (s.type === 'lab' ? 3 : Math.max(3, s.credits || 3)),
    0
  );

  if (loadingState?.subjects) {
    return (
      <div className="bg-white rounded-2xl border border-[#D9E6DE] p-12 text-center shadow-xs">
        <div className="w-8 h-8 border-2 border-[#1B8B67] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
        <p className="text-sm font-bold text-[#14382C]">Loading Your Allocated Courses...</p>
        <p className="text-xs text-[#527568] mt-1">Verifying your course allocations from the database</p>
      </div>
    );
  }

  // Course Details Sub-View
  if (selectedCourse) {
    const metrics = getCourseMetrics(selectedCourse);
    const courseSessions = attendanceSessions
      .filter(sess => sess.subjectId === selectedCourse.id || sess.subjectCode === selectedCourse.code)
      .slice(0, 5);

    return (
      <div className="space-y-5">
        {/* Back Bar */}
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setSelectedSubjectId(null)}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-[#D9E6DE] hover:border-[#1B8B67] text-xs font-bold text-[#14382C] transition-all cursor-pointer shadow-2xs"
          >
            <ArrowLeft className="w-4 h-4 text-[#1B8B67]" />
            Back to Allocated Courses
          </button>

          <button
            type="button"
            onClick={() => onNavigate('syllabus', { subjectId: selectedCourse.id })}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1B8B67] hover:bg-[#167557] text-white text-xs font-bold transition-all cursor-pointer shadow-xs"
          >
            <BookOpenCheck className="w-4 h-4" />
            Open Syllabus Coverage
          </button>
        </div>

        {/* Course Overview Hero Card */}
        <div className="bg-white rounded-2xl border border-[#D9E6DE] p-5 sm:p-6 shadow-xs space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-bold text-xs text-[#14382C] bg-[#EBF3EE] px-2.5 py-1 rounded-lg border border-[#D9E6DE]">
                  {selectedCourse.code}
                </span>
                <span className="text-[11px] font-bold text-[#1B8B67] bg-[#E0F3E8] px-2.5 py-0.5 rounded-full border border-[#C6E4D2] capitalize">
                  {selectedCourse.type} Course
                </span>
                <span className="text-xs font-semibold text-[#527568]">
                  {selectedCourse.department} • Semester {selectedCourse.semester} • {selectedCourse.credits} Credits
                </span>
              </div>

              <h1 className="text-xl sm:text-2xl font-extrabold text-[#14382C] tracking-tight">
                {selectedCourse.name}
              </h1>

              {selectedCourse.description && (
                <p className="text-xs text-[#4D6D61] max-w-3xl leading-relaxed">
                  {selectedCourse.description}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {metrics.assignedSections.map(sec => (
                  <span
                    key={sec}
                    className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-[#F4F8F6] text-[#14382C] border border-[#D9E6DE]"
                  >
                    <GraduationCap className="w-3.5 h-3.5 text-[#1B8B67]" />
                    {sec}
                  </span>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 shrink-0">
              <div className="p-3.5 rounded-xl bg-[#F4F8F6] border border-[#D9E6DE] text-center">
                <div className="text-xl font-black text-[#1B8B67] font-mono">{metrics.pct}%</div>
                <div className="text-[10px] font-bold uppercase text-[#527568] mt-0.5">Syllabus Covered</div>
              </div>
              <div className="p-3.5 rounded-xl bg-[#F4F8F6] border border-[#D9E6DE] text-center">
                <div className="text-xl font-black text-[#14382C] font-mono">{metrics.enrolledCount}</div>
                <div className="text-[10px] font-bold uppercase text-[#527568] mt-0.5">Students</div>
              </div>
              <div className="p-3.5 rounded-xl bg-[#F4F8F6] border border-[#D9E6DE] text-center col-span-2 sm:col-span-1">
                <div className="text-xl font-black text-[#0284C7] font-mono">{metrics.weeklyHours}h</div>
                <div className="text-[10px] font-bold uppercase text-[#527568] mt-0.5">Weekly Load</div>
              </div>
            </div>
          </div>

          {/* Quick Course Actions */}
          <div className="pt-4 border-t border-[#EAF0EC] grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('syllabus', { subjectId: selectedCourse.id })}
              className="py-2.5 px-3 rounded-xl bg-[#1B8B67] hover:bg-[#167557] text-white font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <BookOpenCheck className="w-4 h-4" />
              <span>Syllabus Coverage</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('attendance')}
              className="py-2.5 px-3 rounded-xl bg-[#EBF3EE] hover:bg-[#DEECE2] text-[#14382C] font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <CalendarCheck className="w-4 h-4 text-[#1B8B67]" />
              <span>Mark Attendance</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('marks')}
              className="py-2.5 px-3 rounded-xl bg-[#E0F2FE] hover:bg-[#BAE6FD] text-[#0369A1] font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Award className="w-4 h-4 text-[#0284C7]" />
              <span>Enter CIA Marks</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('classrooms')}
              className="py-2.5 px-3 rounded-xl border border-[#D9E6DE] hover:bg-[#F4F8F6] text-[#14382C] font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <DoorOpen className="w-4 h-4 text-[#1B8B67]" />
              <span>Classrooms</span>
            </button>
          </div>
        </div>

        {/* Lower Details Grid: Syllabus Units & Timetable/Sessions */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Syllabus Units Summary */}
          <div className="lg:col-span-2 bg-white rounded-2xl border border-[#D9E6DE] p-5 shadow-xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#EAF0EC]">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#1B8B67]" />
                <h2 className="text-sm font-bold text-[#14382C]">
                  Course Syllabus Units ({metrics.totalUnits})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('syllabus', { subjectId: selectedCourse.id })}
                className="text-xs font-bold text-[#1B8B67] hover:underline cursor-pointer"
              >
                Manage Units & Upload Syllabus →
              </button>
            </div>

            {(!selectedCourse.units || selectedCourse.units.length === 0) ? (
              <div className="p-8 text-center rounded-xl border border-dashed border-[#D9E6DE] bg-[#F9FCFA]">
                <Layers className="w-8 h-8 text-[#8AA79A] mx-auto mb-2" />
                <p className="text-xs font-bold text-[#14382C]">No Syllabus Units Configured Yet</p>
                <p className="text-[11px] text-[#527568] mt-1 max-w-md mx-auto">
                  Open Syllabus Coverage for this course to add units manually or upload a syllabus image for automatic extraction.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('syllabus', { subjectId: selectedCourse.id })}
                  className="mt-3 px-3.5 py-1.5 rounded-xl bg-[#1B8B67] hover:bg-[#167557] text-white text-xs font-bold cursor-pointer"
                >
                  Open Syllabus Coverage
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                {selectedCourse.units.map(unit => {
                  const totalT = unit.topics?.length || 0;
                  const doneT = (unit.topics || []).filter(t => t.completed || t.status === 'completed').length;
                  const unitPct = totalT > 0 ? Math.round((doneT / totalT) * 100) : 0;
                  return (
                    <div
                      key={unit.id}
                      onClick={() => onNavigate('syllabus', { subjectId: selectedCourse.id })}
                      className="p-3.5 rounded-xl border border-[#D9E6DE] bg-[#F9FCFA] hover:border-[#1B8B67] transition-all cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="text-xs font-bold text-[#14382C]">
                          Unit {unit.unitNumber}: {unit.title}
                        </span>
                        <span className="text-[11px] font-mono font-bold text-[#1B8B67]">
                          {doneT}/{totalT} topics ({unitPct}%)
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-[#E2ECE6] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#1B8B67] rounded-full transition-all"
                          style={{ width: `${unitPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Schedule & Recent Sessions */}
          <div className="space-y-5">
            <div className="bg-white rounded-2xl border border-[#D9E6DE] p-5 shadow-xs space-y-3">
              <div className="flex items-center gap-2 pb-2.5 border-b border-[#EAF0EC]">
                <Calendar className="w-4 h-4 text-[#1B8B67]" />
                <h2 className="text-sm font-bold text-[#14382C]">Weekly Timetable</h2>
              </div>

              {selectedCourseTimetableSlots.length === 0 ? (
                <p className="text-xs text-[#527568] italic py-3 text-center">
                  No timetable slots mapped for this course yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {selectedCourseTimetableSlots.map((slot, idx) => (
                    <div key={idx} className="p-2.5 rounded-xl bg-[#F9FCFA] border border-[#D9E6DE] text-xs">
                      <div className="font-bold text-[#14382C] flex items-center justify-between">
                        <span>{slot.day}</span>
                        <span className="font-mono text-[11px] text-[#1B8B67]">{slot.timeRange}</span>
                      </div>
                      <div className="text-[11px] text-[#527568] mt-0.5 flex items-center gap-1.5">
                        <MapPin className="w-3 h-3" />
                        <span>{slot.room} • {slot.section}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-[#D9E6DE] p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between pb-2.5 border-b border-[#EAF0EC]">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#1B8B67]" />
                  <h2 className="text-sm font-bold text-[#14382C]">Recent Sessions</h2>
                </div>
                <span className="text-[11px] font-mono font-bold text-[#527568]">
                  {metrics.sessionsCount} total
                </span>
              </div>

              {courseSessions.length === 0 ? (
                <p className="text-xs text-[#527568] italic py-3 text-center">
                  No attendance sessions recorded yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {courseSessions.map(sess => (
                    <div key={sess.id} className="p-2.5 rounded-xl bg-[#F9FCFA] border border-[#D9E6DE] text-xs">
                      <div className="flex items-center justify-between font-bold text-[#14382C]">
                        <span>{sess.date} • {sess.section}</span>
                        <span className="text-[#1B8B67] font-mono">
                          {sess.presentCount}/{sess.totalStudents}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#527568] truncate mt-0.5">
                        {sess.topicCovered || 'Lecture session'}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Main Allocated Courses Directory View
  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl border border-[#D9E6DE] p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-[#E0F3E8] text-[#1B8B67] border border-[#C6E4D2] flex items-center justify-center shrink-0">
            <BookOpen className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg font-extrabold text-[#14382C] tracking-tight">
                My Allocated Courses
              </h1>
              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#E0F3E8] text-[#1B8B67] border border-[#C6E4D2]">
                {allocatedCourses.length} Course{allocatedCourses.length === 1 ? '' : 's'} • {totalWeeklyHours} hrs/week
              </span>
            </div>
            <p className="text-xs text-[#527568] mt-0.5">
              Courses officially allocated to {currentUser?.name} ({currentUser?.departmentCode || currentUser?.department || 'Faculty'}). Select a course to view details or open Syllabus Coverage.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setIsSubjectSelectionOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1B8B67] hover:bg-[#167557] text-white text-xs font-bold shadow-xs transition-all cursor-pointer shrink-0 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Manage My Subjects</span>
        </button>
      </div>

      {/* Search & Semester Filter */}
      {allocatedCourses.length > 0 && (
        <div className="bg-white rounded-2xl border border-[#D9E6DE] p-4 shadow-xs flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#6F8B7F] absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search your allocated courses by code or title..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full text-xs pl-9 pr-3 py-2 rounded-xl border border-[#D9E6DE] bg-[#F9FCFA] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#1B8B67] text-[#14382C]"
            />
          </div>
          <select
            value={filterSem}
            onChange={e => setFilterSem(e.target.value)}
            className="text-xs px-3 py-2 rounded-xl border border-[#D9E6DE] bg-[#F9FCFA] font-semibold text-[#14382C] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#1B8B67]"
          >
            <option value="all">All Semesters</option>
            {Array.from(new Set(allocatedCourses.map(s => s.semester))).sort((a, b) => a - b).map(sem => (
              <option key={sem} value={String(sem)}>
                Semester {sem}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Course Cards Grid */}
      {allocatedCourses.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#D9E6DE] p-10 text-center shadow-xs">
          <BookOpen className="w-10 h-10 text-[#8AA79A] mx-auto mb-3" />
          <h2 className="text-sm font-bold text-[#14382C]">No Courses Allocated Yet</h2>
          <p className="text-xs text-[#527568] mt-1 max-w-md mx-auto leading-relaxed">
            You do not have any allocated courses in your teaching profile yet. Select your teaching subjects or contact your Head of Department for allocation.
          </p>
          <button
            type="button"
            onClick={() => setIsSubjectSelectionOpen(true)}
            className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1B8B67] hover:bg-[#167557] text-white text-xs font-bold cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Select My Subjects
          </button>
        </div>
      ) : filteredCourses.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#D9E6DE] p-8 text-center shadow-xs">
          <p className="text-sm font-bold text-[#14382C]">No Matching Allocated Courses</p>
          <p className="text-xs text-[#527568] mt-1">Try adjusting your search query or semester filter.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredCourses.map(course => {
            const metrics = getCourseMetrics(course);

            return (
              <div
                key={course.id}
                onClick={() => setSelectedSubjectId(course.id)}
                className="bg-white rounded-2xl border border-[#D9E6DE] hover:border-[#1B8B67] hover:shadow-md transition-all p-5 flex flex-col justify-between gap-4 cursor-pointer group"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-mono font-bold text-xs text-[#14382C] bg-[#EBF3EE] px-2.5 py-0.5 rounded-lg border border-[#D9E6DE]">
                      {course.code}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#E0F3E8] text-[#1B8B67] border border-[#C6E4D2] capitalize">
                        {course.type}
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                        Sem {course.semester} • {course.credits} Cr
                      </span>
                    </div>
                  </div>

                  <div>
                    <h3 className="text-sm font-bold text-[#14382C] group-hover:text-[#1B8B67] transition-colors line-clamp-2">
                      {course.name}
                    </h3>
                    <p className="text-[11px] text-[#527568] mt-1">
                      {course.departmentCode || course.department} • {metrics.assignedSections.join(', ')}
                    </p>
                  </div>

                  {/* Metrics Row */}
                  <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                    <div className="p-2 rounded-xl bg-[#F9FCFA] border border-[#E8F0EB]">
                      <div className="text-xs font-extrabold text-[#14382C] font-mono">{metrics.enrolledCount}</div>
                      <div className="text-[10px] text-[#527568]">Students</div>
                    </div>
                    <div className="p-2 rounded-xl bg-[#F9FCFA] border border-[#E8F0EB]">
                      <div className="text-xs font-extrabold text-[#1B8B67] font-mono">{metrics.totalUnits}</div>
                      <div className="text-[10px] text-[#527568]">Units</div>
                    </div>
                    <div className="p-2 rounded-xl bg-[#F9FCFA] border border-[#E8F0EB]">
                      <div className="text-xs font-extrabold text-[#0284C7] font-mono">{metrics.weeklyHours}h</div>
                      <div className="text-[10px] text-[#527568]">Hrs/Wk</div>
                    </div>
                  </div>

                  {/* Syllabus Progress Bar */}
                  <div>
                    <div className="flex items-center justify-between text-[11px] font-semibold mb-1">
                      <span className="text-[#527568]">Syllabus Coverage</span>
                      <span className="font-mono font-bold text-[#1B8B67]">{metrics.pct}%</span>
                    </div>
                    <div className="w-full h-1.5 bg-[#E2ECE6] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#1B8B67] rounded-full transition-all"
                        style={{ width: `${metrics.pct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Footer Actions */}
                <div className="pt-3 border-t border-[#EAF0EC] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      onNavigate('syllabus', { subjectId: course.id });
                    }}
                    className="px-3 py-1.5 rounded-xl bg-[#EBF3EE] hover:bg-[#DEECE2] text-[#14382C] text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <BookOpenCheck className="w-3.5 h-3.5 text-[#1B8B67]" />
                    Syllabus Coverage
                  </button>

                  <span className="inline-flex items-center gap-1 text-xs font-bold text-[#1B8B67] group-hover:translate-x-0.5 transition-transform">
                    Course Details
                    <ChevronRight className="w-4 h-4" />
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <FacultySubjectSelectionModal
        isOpen={isSubjectSelectionOpen}
        onClose={() => setIsSubjectSelectionOpen(false)}
      />
    </div>
  );
};
