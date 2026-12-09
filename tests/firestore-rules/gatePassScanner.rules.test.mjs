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
  setDoc,
  updateDoc,
} from 'firebase/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ID = 'demo-academiccore-gate-test';
const RULES_PATH = path.resolve(__dirname, '../../firestore.rules');

let testEnv;

function baseOuting(id, studentUid, overrides = {}) {
  return {
    id,
    studentUid,
    studentName: 'Rohan Sharma',
    usn: 'NITAP24CS1234',
    departmentCode: 'CSE',
    semester: 5,
    studentEmail: 'rohan@student.nitandhra.ac.in',
    studentPhone: '9876543210',
    hostelBlock: 'H3',
    roomNumber: '214',
    outingType: 'non-local',
    destinationCity: 'Hyderabad',
    destinationAddress: 'Charminar, Hyderabad',
    reason: 'Family Visit',
    modeOfTransport: 'Bus',
    departureDateTime: '2026-12-20T09:00',
    expectedReturnDateTime: '2026-12-22T20:00',
    parentName: 'Suresh Sharma',
    parentPhone: '9876543211',
    parentInformedConfirmed: true,
    status: 'approved',
    passCode: 'NCG-2026-4782',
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
    await setDoc(doc(db, 'users', 'uid_hod'), { id: 'uid_hod', role: 'hod', departmentCode: 'CSE' });
    await setDoc(doc(db, 'users', 'uid_caretaker'), { id: 'uid_caretaker', role: 'caretaker', departmentCode: 'HOSTEL' });
    await setDoc(doc(db, 'users', 'uid_guard'), { id: 'uid_guard', role: 'security_guard', departmentCode: 'SECURITY' });
    await setDoc(doc(db, 'users', 'uid_fac'), { id: 'uid_fac', role: 'faculty', departmentCode: 'CSE' });
    await setDoc(doc(db, 'users', 'uid_stu_1'), { id: 'uid_stu_1', role: 'student', departmentCode: 'CSE' });

    await setDoc(doc(db, 'outingRequests', 'req_approved'), baseOuting('req_approved', 'uid_stu_1'));
    await setDoc(
      doc(db, 'outingRequests', 'req_pending'),
      baseOuting('req_pending', 'uid_stu_1', { status: 'pending', passCode: 'NCG-2026-9999' })
    );
    await setDoc(doc(db, 'gateScanLogs', 'glog_1'), {
      id: 'glog_1',
      outingId: 'req_approved',
      gatePassCode: 'NCG-2026-4782',
      studentUid: 'uid_stu_1',
      studentName: 'Rohan Sharma',
      usn: 'NITAP24CS1234',
      hostelBlock: 'H3',
      action: 'check_out',
      guardUid: 'uid_guard',
      guardName: 'Officer Ramesh',
      scannedAt: '2026-12-20T09:05:00.000Z',
    });
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

test('1. Security Guard can read approved/pending outings and check-out then check-in approved passes monotonically', async () => {
  const guard = testEnv.authenticatedContext('uid_guard').firestore();

  await assertSucceeds(getDoc(doc(guard, 'outingRequests', 'req_approved')));

  // Cannot check out unapproved pass
  await assertFails(
    updateDoc(doc(guard, 'outingRequests', 'req_pending'), {
      gateStatus: 'checked_out',
      checkedOutAt: '2026-12-20T09:05:00.000Z',
      checkedOutByUid: 'uid_guard',
      checkedOutByName: 'Officer Ramesh',
    })
  );

  // Check out approved pass succeeds
  await assertSucceeds(
    updateDoc(doc(guard, 'outingRequests', 'req_approved'), {
      gateStatus: 'checked_out',
      checkedOutAt: '2026-12-20T09:05:00.000Z',
      checkedOutByUid: 'uid_guard',
      checkedOutByName: 'Officer Ramesh',
      gateRemarks: 'ID card checked',
    })
  );

  // Check in after check out succeeds
  await assertSucceeds(
    updateDoc(doc(guard, 'outingRequests', 'req_approved'), {
      gateStatus: 'checked_in',
      checkedInAt: '2026-12-22T19:30:00.000Z',
      checkedInByUid: 'uid_guard',
      checkedInByName: 'Officer Ramesh',
    })
  );

  // Cannot revert checked_in back to checked_out
  await assertFails(
    updateDoc(doc(guard, 'outingRequests', 'req_approved'), {
      gateStatus: 'checked_out',
      checkedOutAt: '2026-12-23T09:00:00.000Z',
      checkedOutByUid: 'uid_guard',
    })
  );
});

test('2. Security Guard cannot alter protected outing fields or delete; Student cannot self-toggle gateStatus', async () => {
  const guard = testEnv.authenticatedContext('uid_guard').firestore();
  const stu = testEnv.authenticatedContext('uid_stu_1').firestore();

  await assertFails(
    updateDoc(doc(guard, 'outingRequests', 'req_approved'), {
      gateStatus: 'checked_out',
      checkedOutByUid: 'uid_guard',
      destinationCity: 'Mumbai',
    })
  );
  await assertFails(
    updateDoc(doc(guard, 'outingRequests', 'req_approved'), {
      gateStatus: 'checked_out',
      checkedOutByUid: 'uid_guard',
      passCode: 'NCG-2026-0000',
    })
  );
  await assertFails(deleteDoc(doc(guard, 'outingRequests', 'req_approved')));

  await assertFails(
    updateDoc(doc(stu, 'outingRequests', 'req_approved'), {
      gateStatus: 'checked_out',
    })
  );
});

test('3. gateScanLogs: Guard/Admin create with own uid; Guard/Caretaker/HOD/Admin read; Faculty/Student blocked; immutable updates/deletes', async () => {
  const guard = testEnv.authenticatedContext('uid_guard').firestore();
  const caretaker = testEnv.authenticatedContext('uid_caretaker').firestore();
  const hod = testEnv.authenticatedContext('uid_hod').firestore();
  const admin = testEnv.authenticatedContext('uid_admin').firestore();
  const fac = testEnv.authenticatedContext('uid_fac').firestore();
  const stu = testEnv.authenticatedContext('uid_stu_1').firestore();

  await assertSucceeds(
    setDoc(doc(guard, 'gateScanLogs', 'glog_new'), {
      id: 'glog_new',
      outingId: 'req_approved',
      gatePassCode: 'NCG-2026-4782',
      studentUid: 'uid_stu_1',
      studentName: 'Rohan Sharma',
      usn: 'NITAP24CS1234',
      hostelBlock: 'H3',
      action: 'check_out',
      guardUid: 'uid_guard',
      guardName: 'Officer Ramesh',
      scannedAt: '2026-12-20T09:05:00.000Z',
    })
  );

  // Spoofed guardUid fails
  await assertFails(
    setDoc(doc(guard, 'gateScanLogs', 'glog_spoof'), {
      id: 'glog_spoof',
      outingId: 'req_approved',
      gatePassCode: 'NCG-2026-4782',
      action: 'check_out',
      guardUid: 'uid_other',
    })
  );

  // Reads
  await assertSucceeds(getDocs(collection(guard, 'gateScanLogs')));
  await assertSucceeds(getDocs(collection(caretaker, 'gateScanLogs')));
  await assertSucceeds(getDocs(collection(hod, 'gateScanLogs')));
  await assertSucceeds(getDocs(collection(admin, 'gateScanLogs')));

  await assertFails(getDocs(collection(fac, 'gateScanLogs')));
  await assertFails(getDocs(collection(stu, 'gateScanLogs')));
  await assertFails(
    setDoc(doc(stu, 'gateScanLogs', 'glog_stu'), {
      id: 'glog_stu',
      action: 'check_out',
      guardUid: 'uid_stu_1',
    })
  );

  // Immutable: even admin cannot update or delete gateScanLogs
  await assertFails(updateDoc(doc(admin, 'gateScanLogs', 'glog_1'), { remarks: 'Edited' }));
  await assertFails(deleteDoc(doc(admin, 'gateScanLogs', 'glog_1')));
  await assertFails(deleteDoc(doc(guard, 'gateScanLogs', 'glog_1')));
});
