import { AttendanceSession, StudentSubjectAttendance, Subject, PersonalAttendanceRecord } from '../types';

export interface AttendanceAggregate {
  totalClasses: number;
  attendedClasses: number;
  absentClasses: number;
  percentage: number;
  isEligible: boolean;
  subjects: StudentSubjectAttendance[];
}

/**
 * Resolves a student's authoritative subject-wise attendance by merging:
 * 1. Personal individual lecture records (from 'attendance' collection)
 * 2. Live attendanceSessions (covers newly marked sessions)
 * 3. Firestore studentAttendance summaries (provides persistent database records)
 *
 * Guarantees:
 * - 100% deduplication by subject code (prevents duplicate subject rows and doubled numbers)
 * - Strict real user isolation (matches by either studentId or registration USN)
 * - Subject-Wise Enrolled Course Scoping: When enrolledSubjects is provided, strictly filters
 *   to enrolled courses. Any enrolled subject with no sessions conducted returns 0 metrics
 *   with an empty state rather than dummy numbers.
 * - Accurate recalculation of total, attended, absent, percentage, and regulatory standing
 */
export function resolveStudentAttendance(
  targetStudentId?: string,
  targetRegId?: string,
  attendanceSessions: AttendanceSession[] = [],
  studentAttendanceSummaries: StudentSubjectAttendance[] = [],
  enrolledSubjects?: Subject[],
  personalAttendanceRecords: PersonalAttendanceRecord[] = []
): StudentSubjectAttendance[] {
  const tid = (targetStudentId || '').trim().toLowerCase();
  const treg = (targetRegId || '').trim().toLowerCase();

  if (!tid && !treg) return [];

  // 1. Filter persistent summaries belonging to this student
  const matchedSummaries = studentAttendanceSummaries.filter(a => {
    if (!a.studentId && !a.usn) return false;
    const sid = (a.studentId || '').trim().toLowerCase();
    const susn = (a.usn || '').trim().toLowerCase();
    return (
      (tid && (sid === tid || susn === tid)) ||
      (treg && (sid === treg || susn === treg))
    );
  });

  // Map summaries by uppercase subject code
  const summaryBySub = new Map<string, StudentSubjectAttendance>();
  for (const s of matchedSummaries) {
    const key = (s.subjectCode || s.subjectId).trim().toUpperCase();
    if (!key) continue;
    const existing = summaryBySub.get(key);
    // Keep the record with higher totalClasses if duplicates exist
    if (!existing || s.totalClasses > existing.totalClasses) {
      summaryBySub.set(key, s);
    }
  }

  // 2. Derive attendance dynamically from personal attendance records (individual lecture docs)
  const personalBySub = new Map<string, PersonalAttendanceRecord[]>();
  for (const rec of personalAttendanceRecords) {
    const key = (rec.subjectCode || rec.subjectId || '').trim().toUpperCase();
    if (!key) continue;
    const list = personalBySub.get(key) || [];
    list.push(rec);
    personalBySub.set(key, list);
  }

  const personalDerivedBySub = new Map<string, StudentSubjectAttendance>();
  personalBySub.forEach((records, subKey) => {
    const first = records[0];
    const total = records.length;
    const attended = records.filter(r => r.status === 'present').length;
    const absent = Math.max(0, total - attended);
    const percentage = total > 0 ? Number(((attended / total) * 100).toFixed(1)) : 0;
    const status: 'safe' | 'warning' | 'critical' =
      percentage >= 75 ? 'safe' : percentage >= 65 ? 'warning' : 'critical';

    const presentDates = records
      .filter(r => r.status === 'present' && r.date)
      .map(r => r.date);
    presentDates.sort().reverse();
    const lastAttended = presentDates[0] || '';

    personalDerivedBySub.set(subKey, {
      id: `${targetStudentId || targetRegId}_${first.subjectCode}`,
      studentId: targetStudentId || '',
      usn: targetRegId || '',
      studentName: '',
      subjectId: first.subjectId || '',
      subjectCode: first.subjectCode,
      subjectName: first.subjectName,
      facultyName: first.facultyName || 'Course Faculty',
      totalClasses: total,
      attendedClasses: attended,
      absentClasses: absent,
      percentage,
      lastAttended,
      status
    });
  });

  // 3. Derive attendance dynamically from live/optimistic attendanceSessions
  const sessionsForStudent = attendanceSessions.filter(sess =>
    sess.records?.some(r => {
      const rid = (r.studentId || '').trim().toLowerCase();
      const rusn = (r.usn || '').trim().toLowerCase();
      return (tid && (rid === tid || rusn === tid)) || (treg && (rid === treg || rusn === treg));
    })
  );

  const sessionsBySub = new Map<string, AttendanceSession[]>();
  for (const sess of sessionsForStudent) {
    const key = (sess.subjectCode || sess.subjectId).trim().toUpperCase();
    if (!key) continue;
    const list = sessionsBySub.get(key) || [];
    list.push(sess);
    sessionsBySub.set(key, list);
  }

  const sessionsDerivedBySub = new Map<string, StudentSubjectAttendance>();
  sessionsBySub.forEach((sessions, subKey) => {
    const first = sessions[0];
    const total = sessions.length;
    let attended = 0;
    const presentDates: string[] = [];

    for (const sess of sessions) {
      const rec = sess.records?.find(r => {
        const rid = (r.studentId || '').trim().toLowerCase();
        const rusn = (r.usn || '').trim().toLowerCase();
        return (tid && (rid === tid || rusn === tid)) || (treg && (rid === treg || rusn === treg));
      });
      if (rec?.status === 'present') {
        attended++;
        if (sess.date) presentDates.push(sess.date);
      }
    }

    const absent = Math.max(0, total - attended);
    const percentage = total > 0 ? Number(((attended / total) * 100).toFixed(1)) : 0;
    const status: 'safe' | 'warning' | 'critical' =
      percentage >= 75 ? 'safe' : percentage >= 65 ? 'warning' : 'critical';

    presentDates.sort().reverse();
    const lastAttended = presentDates[0] || '';

    const studentRecord = first.records?.find(r => {
      const rid = (r.studentId || '').trim().toLowerCase();
      const rusn = (r.usn || '').trim().toLowerCase();
      return (tid && (rid === tid || rusn === tid)) || (treg && (rid === treg || rusn === treg));
    });

    sessionsDerivedBySub.set(subKey, {
      id: `${targetStudentId || targetRegId}_${first.subjectCode}`,
      studentId: targetStudentId || '',
      usn: targetRegId || '',
      studentName: studentRecord?.studentName || '',
      subjectId: first.subjectId,
      subjectCode: first.subjectCode,
      subjectName: first.subjectName,
      facultyName: first.facultyName || 'Course Faculty',
      totalClasses: total,
      attendedClasses: attended,
      absentClasses: absent,
      percentage,
      lastAttended,
      status
    });
  });

  // 4. Merge all sources per subject code
  const allSubKeys = new Set([
    ...summaryBySub.keys(),
    ...personalDerivedBySub.keys(),
    ...sessionsDerivedBySub.keys()
  ]);

  const mergedBySub = new Map<string, StudentSubjectAttendance>();

  allSubKeys.forEach(subKey => {
    const summary = summaryBySub.get(subKey);
    const personal = personalDerivedBySub.get(subKey);
    const session = sessionsDerivedBySub.get(subKey);

    // Pick highest fidelity data: session/personal records reflect fresh sessions
    const candidates = [personal, session, summary].filter(Boolean) as StudentSubjectAttendance[];
    if (candidates.length === 0) return;

    // Pick the candidate with the highest totalClasses, preferring detailed personal/session over summary
    let best = candidates[0];
    for (const c of candidates) {
      if (c.totalClasses > best.totalClasses) {
        best = c;
      }
    }

    // Merge names if missing in best
    mergedBySub.set(subKey, {
      ...best,
      facultyName: best.facultyName || summary?.facultyName || session?.facultyName || 'Course Faculty',
      subjectName: best.subjectName || summary?.subjectName || session?.subjectName || subKey
    });
  });

  // 5. Subject-Wise Enrolled Courses Scoping (Requirement 2)
  if (enrolledSubjects !== undefined) {
    const finalAttendance: StudentSubjectAttendance[] = [];

    enrolledSubjects.forEach(sub => {
      const subKey = (sub.code || sub.id).trim().toUpperCase();
      const existing = mergedBySub.get(subKey);

      if (existing && existing.totalClasses > 0) {
        finalAttendance.push({
          ...existing,
          subjectId: sub.id,
          subjectCode: sub.code,
          subjectName: sub.name,
          facultyName: existing.facultyName || sub.facultyName || 'Course Faculty'
        });
      } else {
        // Enrolled subject with no attendance records yet: clean zero empty state
        finalAttendance.push({
          id: `${targetStudentId || targetRegId}_${sub.code}`,
          studentId: targetStudentId || '',
          usn: targetRegId || '',
          studentName: '',
          subjectId: sub.id,
          subjectCode: sub.code,
          subjectName: sub.name,
          facultyName: sub.facultyName || 'Course Faculty',
          totalClasses: 0,
          attendedClasses: 0,
          absentClasses: 0,
          percentage: 0,
          lastAttended: '',
          status: 'safe'
        });
      }
    });

    finalAttendance.sort((a, b) => a.subjectCode.localeCompare(b.subjectCode));
    return finalAttendance;
  }

  // Fallback if enrolledSubjects not provided (e.g. general callers)
  const finalAttendance = Array.from(mergedBySub.values());
  finalAttendance.sort((a, b) => a.subjectCode.localeCompare(b.subjectCode));
  return finalAttendance;
}

/**
 * Extracts and formats the student's personal attendance history logs.
 * Guarantees that only their own lecture records are returned, with zero classmate info.
 */
export function getStudentPersonalAttendanceHistory(
  targetStudentId?: string,
  targetRegId?: string,
  personalAttendanceRecords: PersonalAttendanceRecord[] = [],
  attendanceSessions: AttendanceSession[] = [],
  enrolledSubjects?: Subject[]
): PersonalAttendanceRecord[] {
  const tid = (targetStudentId || '').trim().toLowerCase();
  const treg = (targetRegId || '').trim().toLowerCase();

  if (!tid && !treg) return [];

  const historyMap = new Map<string, PersonalAttendanceRecord>();

  // 1. Ingest from personal lecture records
  for (const rec of personalAttendanceRecords) {
    if (rec.id) {
      historyMap.set(rec.id, rec);
    }
  }

  // 2. Also derive from attendanceSessions (for local/optimistic sessions)
  for (const sess of attendanceSessions) {
    const matched = sess.records?.find(r => {
      const rid = (r.studentId || '').trim().toLowerCase();
      const rusn = (r.usn || '').trim().toLowerCase();
      return (tid && (rid === tid || rusn === tid)) || (treg && (rid === treg || rusn === treg));
    });

    if (matched) {
      const recId = `${sess.id}_${matched.studentId || tid}`;
      if (!historyMap.has(recId)) {
        historyMap.set(recId, {
          id: recId,
          sessionId: sess.id,
          date: sess.date,
          slot: sess.slot || '',
          subjectId: sess.subjectId,
          subjectCode: sess.subjectCode,
          subjectName: sess.subjectName,
          facultyName: sess.facultyName || 'Course Faculty',
          status: matched.status || 'present',
          section: sess.section,
          semester: sess.semester,
          topicCovered: sess.topicCovered || ''
        });
      }
    }
  }

  let list = Array.from(historyMap.values());

  // 3. Filter by enrolledSubjects if provided
  if (enrolledSubjects && enrolledSubjects.length > 0) {
    const validCodes = new Set(enrolledSubjects.map(s => (s.code || s.id).trim().toUpperCase()));
    list = list.filter(r => validCodes.has((r.subjectCode || r.subjectId || '').trim().toUpperCase()));
  }

  // 4. Sort by date descending
  list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  return list;
}

/**
 * Computes aggregate attendance metrics across all subjects
 */
export function computeAttendanceAggregate(
  subjects: StudentSubjectAttendance[]
): AttendanceAggregate {
  const totalClasses = subjects.reduce((sum, s) => sum + s.totalClasses, 0);
  const attendedClasses = subjects.reduce((sum, s) => sum + s.attendedClasses, 0);
  const absentClasses = Math.max(0, totalClasses - attendedClasses);
  const percentage = totalClasses > 0
    ? Number(((attendedClasses / totalClasses) * 100).toFixed(1))
    : 0;

  return {
    totalClasses,
    attendedClasses,
    absentClasses,
    percentage,
    isEligible: totalClasses === 0 || percentage >= 75,
    subjects
  };
}
