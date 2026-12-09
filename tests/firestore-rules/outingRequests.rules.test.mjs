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
const PROJECT_ID = 'demo-academiccore-outing-test';
const RULES_PATH = path.resolve(__dirname, '../../firestore.rules');

let testEnv;

function validOutingPayload(studentUid, overrides = {}) {
  return {
    id: 'req_new',
    studentUid,
    studentName: 'Rohan Sharma',
    usn: 'NITAP24CS1234',
    departmentCode: 'CSE',
    semester: 5,
    studentEmail: 'rohan.sharma@student.nitandhra.ac.in',
    studentPhone: '9876543210',
    hostelBlock: 'H3',
    roomNumber: '214',
    outingType: 'non-local',
    destinationCity: 'Hyderabad',
    destinationAddress: 'Charminar, Hyderabad, Telangana',
    reason: 'Family Visit',
    modeOfTransport: 'Bus',
    departureDateTime: '2026-12-20T09:00',
    expectedReturnDateTime: '2026-12-22T20:00',
    parentName: 'Suresh Sharma',
    parentPhone: '9876543211',
    parentInformedConfirmed: true,
    status: 'pending',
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
    await setDoc(doc(db, 'users', 'uid_caretaker'), { id: 'uid_caretaker', role: 'caretaker', departmentCode: 'HOSTEL' });
    await setDoc(doc(db, 'users', 'uid_fac_cse'), { id: 'uid_fac_cse', role: 'faculty', departmentCode: 'CSE' });
    await setDoc(doc(db, 'users', 'uid_lab_cse'), { id: 'uid_lab_cse', role: 'lab_assistant', departmentCode: 'CSE' });
    await setDoc(doc(db, 'users', 'uid_stu_1'), { id: 'uid_stu_1', role: 'student', departmentCode: 'CSE', regId: '24CS001' });
    await setDoc(doc(db, 'users', 'uid_stu_2'), { id: 'uid_stu_2', role: 'student', departmentCode: 'EEE', regId: '24EE002' });

    await setDoc(doc(db, 'outingRequests', 'req_stu_1'), validOutingPayload('uid_stu_1', { id: 'req_stu_1' }));
    await setDoc(doc(db, 'outingRequests', 'req_stu_2'), validOutingPayload('uid_stu_2', { id: 'req_stu_2', studentName: 'Ananya Rao' }));
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

test('1. Student Create: allowed only when studentUid == auth.uid, status == pending, outingType == non-local, and no approval fields', async () => {
  const stu1 = testEnv.authenticatedContext('uid_stu_1').firestore();

  await assertSucceeds(
    setDoc(doc(stu1, 'outingRequests', 'req_valid'), validOutingPayload('uid_stu_1', { id: 'req_valid' }))
  );

  // Own student reads & filtered query succeed
  await assertSucceeds(getDoc(doc(stu1, 'outingRequests', 'req_stu_1')));
  await assertSucceeds(getDocs(query(collection(stu1, 'outingRequests'), where('studentUid', '==', 'uid_stu_1'))));
});

test('2. Student Tampering Blocked: forged status/type/passCode, cross-student access, self-approval, and delete denied', async () => {
  const stu1 = testEnv.authenticatedContext('uid_stu_1').firestore();

  // Cannot create with status == approved
  await assertFails(
    setDoc(
      doc(stu1, 'outingRequests', 'req_forged_status'),
      validOutingPayload('uid_stu_1', { id: 'req_forged_status', status: 'approved' })
    )
  );

  // Cannot create for another studentUid
  await assertFails(
    setDoc(
      doc(stu1, 'outingRequests', 'req_other_uid'),
      validOutingPayload('uid_stu_2', { id: 'req_other_uid' })
    )
  );

  // Cannot create with non-local constraint violated or injected passCode/signature
  await assertFails(
    setDoc(
      doc(stu1, 'outingRequests', 'req_bad_type'),
      validOutingPayload('uid_stu_1', { id: 'req_bad_type', outingType: 'local' })
    )
  );
  await assertFails(
    setDoc(
      doc(stu1, 'outingRequests', 'req_injected_pass'),
      validOutingPayload('uid_stu_1', { id: 'req_injected_pass', passCode: 'NCG-2026-9999' })
    )
  );
  await assertFails(
    setDoc(
      doc(stu1, 'outingRequests', 'req_injected_sig'),
      validOutingPayload('uid_stu_1', { id: 'req_injected_sig', caretakerSignatureDataUrl: 'data:image/png;base64,AAA' })
    )
  );

  // Cannot read another student's request or list entire collection
  await assertFails(getDoc(doc(stu1, 'outingRequests', 'req_stu_2')));
  await assertFails(getDocs(collection(stu1, 'outingRequests')));

  // Cannot update/approve own request or delete it
  await assertFails(
    updateDoc(doc(stu1, 'outingRequests', 'req_stu_1'), {
      status: 'approved',
      passCode: 'NCG-2026-0001',
    })
  );
  await assertFails(deleteDoc(doc(stu1, 'outingRequests', 'req_stu_1')));
});

test('3. Caretaker Access: can read all requests and approve/reject with signature, cannot delete', async () => {
  const caretaker = testEnv.authenticatedContext('uid_caretaker').firestore();

  await assertSucceeds(getDocs(collection(caretaker, 'outingRequests')));
  await assertSucceeds(getDoc(doc(caretaker, 'outingRequests', 'req_stu_2')));

  await assertSucceeds(
    updateDoc(doc(caretaker, 'outingRequests', 'req_stu_1'), {
      status: 'approved',
      passCode: 'NCG-2026-4782',
      caretakerUid: 'uid_caretaker',
      caretakerName: 'Dr. Priya Reddy',
      caretakerSignatureDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      parentVerifiedByCaretaker: true,
      verifiedAt: '2026-12-08T18:00:00.000Z',
    })
  );

  await assertSucceeds(
    updateDoc(doc(caretaker, 'outingRequests', 'req_stu_2'), {
      status: 'rejected',
      caretakerUid: 'uid_caretaker',
      caretakerName: 'Dr. Priya Reddy',
      caretakerRemarks: 'Parent phone unreachable for confirmation.',
      verifiedAt: '2026-12-08T18:05:00.000Z',
    })
  );

  await assertFails(deleteDoc(doc(caretaker, 'outingRequests', 'req_stu_1')));
});

test('4. Non-Caretaker Staff Isolation: faculty and lab_assistant cannot read or update outing requests', async () => {
  const fac = testEnv.authenticatedContext('uid_fac_cse').firestore();
  const lab = testEnv.authenticatedContext('uid_lab_cse').firestore();

  await assertFails(getDoc(doc(fac, 'outingRequests', 'req_stu_1')));
  await assertFails(getDocs(collection(fac, 'outingRequests')));
  await assertFails(updateDoc(doc(fac, 'outingRequests', 'req_stu_1'), { status: 'approved' }));

  await assertFails(getDoc(doc(lab, 'outingRequests', 'req_stu_1')));
  await assertFails(getDocs(collection(lab, 'outingRequests')));
  await assertFails(updateDoc(doc(lab, 'outingRequests', 'req_stu_1'), { status: 'rejected' }));
});

test('5. Admin Access: can read, update, and delete outing requests', async () => {
  const admin = testEnv.authenticatedContext('uid_admin').firestore();

  await assertSucceeds(getDocs(collection(admin, 'outingRequests')));
  await assertSucceeds(
    updateDoc(doc(admin, 'outingRequests', 'req_stu_1'), {
      status: 'approved',
      passCode: 'NCG-2026-1111',
    })
  );
  await assertSucceeds(deleteDoc(doc(admin, 'outingRequests', 'req_stu_2')));
});
