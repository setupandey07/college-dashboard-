import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergePersonalRecordMaps,
  mergePersonalSummaryMaps,
} from '../services/firestore/attendance';
import {
  computeAttendanceAggregate,
  getStudentPersonalAttendanceHistory,
  resolveStudentAttendance,
} from './attendanceCalculations';
import { PersonalAttendanceRecord, StudentSubjectAttendance, Subject } from '../types';

const ENROLLED_SUBJECT: Subject = {
  id: 'sub_cs501',
  code: 'CS501',
  name: 'Distributed Systems',
  department: 'Computer Science and Engineering',
  departmentCode: 'CSE',
  semester: 5,
  credits: 4,
  type: 'theory',
  facultyId: 'fac_1',
  facultyName: 'Dr. Meera Rao',
  totalHoursPlanned: 40,
  hoursConducted: 2,
  units: [],
  status: 'on_track',
};

test('student with auth UID != pre-seeded student doc ID receives attendance via regId/usn without duplicates', () => {
  const teacherMarkedStudentDocId = 'student_doc_123';
  const studentAuthUid = 'auth_uid_999';
  const studentRegId = '24CS042';

  // 1. studentId == auth_uid_999 listener returns nothing (teacher wrote student_doc_123)
  const uidSummaryMap = new Map<string, StudentSubjectAttendance & { _updatedAtMs?: number }>();

  // 2. usn == 24CS042 and studentRoll == 24CS042 listeners return summaries, including an older duplicate doc
  const usnSummaryMap = new Map<string, StudentSubjectAttendance & { _updatedAtMs?: number }>([
    [
      `${teacherMarkedStudentDocId}_CS501`,
      {
        id: `${teacherMarkedStudentDocId}_CS501`,
        studentId: teacherMarkedStudentDocId,
        usn: studentRegId,
        studentName: 'Aarav Sharma',
        subjectId: 'sub_cs501',
        subjectCode: 'CS501',
        subjectName: 'Distributed Systems',
        totalClasses: 2,
        attendedClasses: 2,
        absentClasses: 0,
        percentage: 100,
        facultyName: 'Dr. Meera Rao',
        lastAttended: '2026-12-05',
        status: 'safe',
        _updatedAtMs: 2000,
      },
    ],
    [
      `${studentRegId}_CS501`,
      {
        id: `${studentRegId}_CS501`,
        studentId: teacherMarkedStudentDocId,
        usn: studentRegId,
        studentName: 'Aarav Sharma',
        subjectId: 'sub_cs501',
        subjectCode: 'CS501',
        subjectName: 'Distributed Systems',
        totalClasses: 1,
        attendedClasses: 1,
        absentClasses: 0,
        percentage: 100,
        facultyName: 'Dr. Meera Rao',
        lastAttended: '2026-12-04',
        status: 'safe',
        _updatedAtMs: 1000,
      },
    ],
  ]);

  const rollSummaryMap = new Map<string, StudentSubjectAttendance & { _updatedAtMs?: number }>([
    [
      `${teacherMarkedStudentDocId}_CS501`,
      usnSummaryMap.get(`${teacherMarkedStudentDocId}_CS501`)!,
    ],
  ]);

  const mergedSummaries = mergePersonalSummaryMaps([uidSummaryMap, usnSummaryMap, rollSummaryMap]);
  assert.equal(mergedSummaries.length, 1);
  assert.equal(mergedSummaries[0].id, `${teacherMarkedStudentDocId}_CS501`);
  assert.equal(mergedSummaries[0].totalClasses, 2);

  // 3. Personal lecture records from usn and studentRoll listeners deduplicate by doc.id
  const uidRecordMap = new Map<string, PersonalAttendanceRecord>();
  const rec1: PersonalAttendanceRecord = {
    id: `sess_1_${teacherMarkedStudentDocId}`,
    sessionId: 'sess_1',
    date: '2026-12-04',
    slot: '09:00 AM',
    subjectId: 'sub_cs501',
    subjectCode: 'CS501',
    subjectName: 'Distributed Systems',
    facultyName: 'Dr. Meera Rao',
    status: 'present',
  };
  const rec2: PersonalAttendanceRecord = {
    id: `sess_2_${teacherMarkedStudentDocId}`,
    sessionId: 'sess_2',
    date: '2026-12-05',
    slot: '10:00 AM',
    subjectId: 'sub_cs501',
    subjectCode: 'CS501',
    subjectName: 'Distributed Systems',
    facultyName: 'Dr. Meera Rao',
    status: 'absent',
  };

  const usnRecordMap = new Map<string, PersonalAttendanceRecord>([
    [rec1.id, rec1],
    [rec2.id, rec2],
  ]);
  const rollRecordMap = new Map<string, PersonalAttendanceRecord>([
    [rec1.id, rec1],
    [rec2.id, rec2],
  ]);

  const mergedRecords = mergePersonalRecordMaps([uidRecordMap, usnRecordMap, rollRecordMap]);
  assert.equal(mergedRecords.length, 2);
  assert.equal(mergedRecords[0].date, '2026-12-05');

  // 4. ProfileModule / StudentDashboard resolution with auth UID != student_doc_123
  const resolved = resolveStudentAttendance(
    studentAuthUid,
    studentRegId,
    [], // students do not subscribe to attendanceSessions
    mergedSummaries,
    [ENROLLED_SUBJECT],
    mergedRecords
  );

  assert.equal(resolved.length, 1);
  assert.equal(resolved[0].subjectCode, 'CS501');
  assert.equal(resolved[0].totalClasses, 2);
  assert.equal(resolved[0].attendedClasses, 1);
  assert.equal(resolved[0].absentClasses, 1);
  assert.equal(resolved[0].percentage, 50);

  const aggregate = computeAttendanceAggregate(resolved);
  assert.equal(aggregate.totalClasses, 2);
  assert.equal(aggregate.attendedClasses, 1);
  assert.equal(aggregate.percentage, 50);
  assert.equal(aggregate.isEligible, false);

  const history = getStudentPersonalAttendanceHistory(
    studentAuthUid,
    studentRegId,
    mergedRecords,
    [],
    [ENROLLED_SUBJECT]
  );
  assert.equal(history.length, 2);
});
