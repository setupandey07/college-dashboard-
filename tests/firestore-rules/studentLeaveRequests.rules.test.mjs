import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ID = 'demo-academiccore-leave-test';
const RULES_PATH = path.resolve(__dirname, '../../firestore.rules');

let testEnv;

function validLeavePayload(studentUid, overrides = {}) {
  return {
    id: 'lve_new',
    leaveCode: 'LVE-2026-5210',
    studentUid,
    studentName: 'Setu Pandey',
    usn: '525077',
    departmentCode: 'EEE',
    semester: 3,
    section: 'B',
    studentPhone: '9876543210',
    category: 'medical',
    title: 'Viral Fever Rest Leave',
    reason: 'Advised 3 days bed rest by campus medical officer.',
    issuerOrOrganizer: 'NIT Andhra Medical Center',
    fromDate: '2026-12-10',
    toDate: '2026-12-12',
    totalDays: 3,
    affectedCourseCodes: ['EE2031', 'EE2032'],
    documentUrl: 'https://firebasestorage.googleapis.com/v0/b/demo/o/leave.pdf',
    status: 'submitted',
    ...overrides,
  };
}

before(async () => {
  const rules = fs.readFileSync(RULES_PATH, 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: '127.0.0.1',
      port: 8080,
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();

    await setDoc(doc(db, 'users', 'uid_admin'), { id: 'uid_admin', role: 'admin', departmentCode: 'ADMIN' });
    await setDoc(doc(db, 'users', 'uid_hod_eee'), { id: 'uid_hod_eee', role: 'hod', departmentCode: 'EEE' });
    await setDoc(doc(db, 'users', 'uid_fac_eee'), { id: 'uid_fac_eee', role: 'faculty', departmentCode: 'EEE' });
    await setDoc(doc(db, 'users', 'uid_lab_eee'), { id: 'uid_lab_eee', role: 'lab_assistant', departmentCode: 'EEE' });
    await setDoc(doc(db, 'users', 'uid_stu_1'), { id: 'uid_stu_1', role: 'student', departmentCode: 'EEE', regId: '525077' });
    await setDoc(doc(db, 'users', 'uid_stu_2'), { id: 'uid_stu_2', role: 'student', departmentCode: 'CSE', regId: '24CS002' });

    await setDoc(doc(db, 'studentLeaveRequests', 'lve_stu_1'), validLeavePayload('uid_stu_1', { id: 'lve_stu_1' }));
    await setDoc(doc(db, 'studentLeaveRequests', 'lve_stu_2'), validLeavePayload('uid_stu_2', { id: 'lve_stu_2', departmentCode: 'CSE' }));
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

test('1. Student Create: allowed only with own studentUid, status submitted, totalDays >= 1, non-empty documentUrl, and no review fields', async () => {
  const stu1 = testEnv.authenticatedContext('uid_stu_1').firestore();

  await assertSucceeds(
    setDoc(doc(stu1, 'studentLeaveRequests', 'lve_valid'), validLeavePayload('uid_stu_1', { id: 'lve_valid' }))
  );

  await assertSucceeds(getDoc(doc(stu1, 'studentLeaveRequests', 'lve_stu_1')));
  await assertSucceeds(
    getDocs(query(collection(stu1, 'studentLeaveRequests'), where('studentUid', '==', 'uid_stu_1')))
  );
});

test('2. Student Tampering Blocked: forged status, zero days, empty documentUrl, cross-student access, self-update, and delete denied', async () => {
  const stu1 = testEnv.authenticatedContext('uid_stu_1').firestore();

  await assertFails(
    setDoc(
      doc(stu1, 'studentLeaveRequests', 'lve_forged_status'),
      validLeavePayload('uid_stu_1', { id: 'lve_forged_status', status: 'approved' })
    )
  );
  await assertFails(
    setDoc(
      doc(stu1, 'studentLeaveRequests', 'lve_other_uid'),
      validLeavePayload('uid_stu_2', { id: 'lve_other_uid' })
    )
  );
  await assertFails(
    setDoc(
      doc(stu1, 'studentLeaveRequests', 'lve_zero_days'),
      validLeavePayload('uid_stu_1', { id: 'lve_zero_days', totalDays: 0 })
    )
  );
  await assertFails(
    setDoc(
      doc(stu1, 'studentLeaveRequests', 'lve_empty_doc'),
      validLeavePayload('uid_stu_1', { id: 'lve_empty_doc', documentUrl: '   ' })
    )
  );
  await assertFails(
    setDoc(
      doc(stu1, 'studentLeaveRequests', 'lve_injected_review'),
      validLeavePayload('uid_stu_1', { id: 'lve_injected_review', approvedByUid: 'uid_hod_eee', attendanceSynced: true })
    )
  );

  // Cross-student read & unfiltered list denied
  await assertFails(getDoc(doc(stu1, 'studentLeaveRequests', 'lve_stu_2')));
  await assertFails(getDocs(collection(stu1, 'studentLeaveRequests')));

  // Cannot update or delete own leave request
  await assertFails(
    updateDoc(doc(stu1, 'studentLeaveRequests', 'lve_stu_1'), { status: 'approved' })
  );
  await assertFails(deleteDoc(doc(stu1, 'studentLeaveRequests', 'lve_stu_1')));
});

test('3. Faculty Separation: faculty can read and recommend/reject, but CANNOT approve or alter final approval/sync fields', async () => {
  const fac = testEnv.authenticatedContext('uid_fac_eee').firestore();

  await assertSucceeds(getDocs(collection(fac, 'studentLeaveRequests')));

  await assertSucceeds(
    updateDoc(doc(fac, 'studentLeaveRequests', 'lve_stu_1'), {
      status: 'faculty_recommended',
      facultyReviewerUid: 'uid_fac_eee',
      facultyReviewerName: 'Dr. Hansh',
      facultyRemarks: 'Medical certificate verified.',
      reviewedAt: '2026-12-09T10:00:00.000Z',
    })
  );

  await assertSucceeds(
    updateDoc(doc(fac, 'studentLeaveRequests', 'lve_stu_2'), {
      status: 'rejected',
      facultyReviewerUid: 'uid_fac_eee',
      facultyReviewerName: 'Dr. Hansh',
      facultyRemarks: 'Illegible medical document.',
      reviewedAt: '2026-12-09T10:05:00.000Z',
    })
  );

  // Faculty cannot set status to approved or tamper with attendanceSynced/approvedByUid
  await assertFails(
    updateDoc(doc(fac, 'studentLeaveRequests', 'lve_stu_1'), {
      status: 'approved',
      approvedByUid: 'uid_fac_eee',
    })
  );
  await assertFails(
    updateDoc(doc(fac, 'studentLeaveRequests', 'lve_stu_1'), {
      status: 'faculty_recommended',
      attendanceSynced: true,
    })
  );

  await assertFails(deleteDoc(doc(fac, 'studentLeaveRequests', 'lve_stu_1')));
});

test('4. HOD & Admin Approval and Delete Isolation: HOD can approve/reject but not delete; Admin can delete', async () => {
  const hod = testEnv.authenticatedContext('uid_hod_eee').firestore();
  const admin = testEnv.authenticatedContext('uid_admin').firestore();

  await assertSucceeds(
    updateDoc(doc(hod, 'studentLeaveRequests', 'lve_stu_1'), {
      status: 'approved',
      approvedByUid: 'uid_hod_eee',
      approvedByName: 'Prof. HOD EEE',
      approverRole: 'hod',
      finalRemarks: 'Approved for medical leave.',
      attendanceSynced: true,
      reviewedAt: '2026-12-09T11:00:00.000Z',
    })
  );

  await assertFails(deleteDoc(doc(hod, 'studentLeaveRequests', 'lve_stu_1')));

  await assertSucceeds(getDocs(collection(admin, 'studentLeaveRequests')));
  await assertSucceeds(
    updateDoc(doc(admin, 'studentLeaveRequests', 'lve_stu_2'), {
      status: 'approved',
      approvedByUid: 'uid_admin',
      approvedByName: 'Dean Academics',
      approverRole: 'admin',
      attendanceSynced: true,
      reviewedAt: '2026-12-09T11:30:00.000Z',
    })
  );
  await assertSucceeds(deleteDoc(doc(admin, 'studentLeaveRequests', 'lve_stu_2')));
});

test('5. Lab Assistant Isolation: lab_assistant cannot read, create, or update leave requests', async () => {
  const lab = testEnv.authenticatedContext('uid_lab_eee').firestore();

  await assertFails(getDoc(doc(lab, 'studentLeaveRequests', 'lve_stu_1')));
  await assertFails(getDocs(collection(lab, 'studentLeaveRequests')));
  await assertFails(
    updateDoc(doc(lab, 'studentLeaveRequests', 'lve_stu_1'), { status: 'faculty_recommended' })
  );
  await assertFails(
    setDoc(doc(lab, 'studentLeaveRequests', 'lve_lab_attempt'), validLeavePayload('uid_lab_eee', { id: 'lve_lab_attempt' }))
  );
});
