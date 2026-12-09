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
const PROJECT_ID = 'demo-academiccore-complaints-test';
const RULES_PATH = path.resolve(__dirname, '../../firestore.rules');

let testEnv;

function validComplaintPayload(studentUid, overrides = {}) {
  return {
    id: 'cmp_new',
    ticketCode: 'CMP-2026-4812',
    studentUid,
    studentName: 'Setu Pandey',
    usn: '525077',
    departmentCode: 'EEE',
    studentPhone: '9876543210',
    category: 'wifi_it',
    priority: 'high',
    title: 'Hostel Wi-Fi router down',
    description: 'No internet connectivity on the 2nd floor since morning.',
    location: 'H3 2nd Floor',
    isAnonymous: false,
    status: 'open',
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
    await setDoc(doc(db, 'users', 'uid_hod_cse'), { id: 'uid_hod_cse', role: 'hod', departmentCode: 'CSE' });
    await setDoc(doc(db, 'users', 'uid_caretaker'), { id: 'uid_caretaker', role: 'caretaker', departmentCode: 'HOSTEL' });
    await setDoc(doc(db, 'users', 'uid_fac_cse'), { id: 'uid_fac_cse', role: 'faculty', departmentCode: 'CSE' });
    await setDoc(doc(db, 'users', 'uid_lab_cse'), { id: 'uid_lab_cse', role: 'lab_assistant', departmentCode: 'CSE' });
    await setDoc(doc(db, 'users', 'uid_stu_1'), { id: 'uid_stu_1', role: 'student', departmentCode: 'EEE', regId: '525077' });
    await setDoc(doc(db, 'users', 'uid_stu_2'), { id: 'uid_stu_2', role: 'student', departmentCode: 'CSE', regId: '24CS002' });

    await setDoc(doc(db, 'campusComplaints', 'cmp_stu_1'), validComplaintPayload('uid_stu_1', { id: 'cmp_stu_1' }));
    await setDoc(doc(db, 'campusComplaints', 'cmp_stu_2'), validComplaintPayload('uid_stu_2', { id: 'cmp_stu_2', isAnonymous: true }));
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

test('1. Student Create: allowed only when studentUid == auth.uid, status == open, and no resolution fields', async () => {
  const stu1 = testEnv.authenticatedContext('uid_stu_1').firestore();

  await assertSucceeds(
    setDoc(doc(stu1, 'campusComplaints', 'cmp_valid'), validComplaintPayload('uid_stu_1', { id: 'cmp_valid' }))
  );

  // Student can read & query only their own complaint tickets
  await assertSucceeds(getDoc(doc(stu1, 'campusComplaints', 'cmp_stu_1')));
  await assertSucceeds(
    getDocs(query(collection(stu1, 'campusComplaints'), where('studentUid', '==', 'uid_stu_1')))
  );
});

test('2. Student Tampering Blocked: forged status/uid/resolution fields, cross-student reads, updates, and deletes denied', async () => {
  const stu1 = testEnv.authenticatedContext('uid_stu_1').firestore();

  await assertFails(
    setDoc(
      doc(stu1, 'campusComplaints', 'cmp_forged_status'),
      validComplaintPayload('uid_stu_1', { id: 'cmp_forged_status', status: 'resolved' })
    )
  );
  await assertFails(
    setDoc(
      doc(stu1, 'campusComplaints', 'cmp_other_uid'),
      validComplaintPayload('uid_stu_2', { id: 'cmp_other_uid' })
    )
  );
  await assertFails(
    setDoc(
      doc(stu1, 'campusComplaints', 'cmp_injected_handler'),
      validComplaintPayload('uid_stu_1', { id: 'cmp_injected_handler', handledByUid: 'uid_admin' })
    )
  );
  await assertFails(
    setDoc(
      doc(stu1, 'campusComplaints', 'cmp_injected_remarks'),
      validComplaintPayload('uid_stu_1', { id: 'cmp_injected_remarks', resolutionRemarks: 'Self-resolved' })
    )
  );
  await assertFails(
    setDoc(
      doc(stu1, 'campusComplaints', 'cmp_injected_resolved_at'),
      validComplaintPayload('uid_stu_1', { id: 'cmp_injected_resolved_at', resolvedAt: '2026-12-09T00:00:00Z' })
    )
  );

  // Cross-student read and unfiltered list denied
  await assertFails(getDoc(doc(stu1, 'campusComplaints', 'cmp_stu_2')));
  await assertFails(getDocs(collection(stu1, 'campusComplaints')));

  // Updating own complaint or deleting denied
  await assertFails(
    updateDoc(doc(stu1, 'campusComplaints', 'cmp_stu_1'), {
      status: 'resolved',
      resolutionRemarks: 'Tampered',
    })
  );
  await assertFails(deleteDoc(doc(stu1, 'campusComplaints', 'cmp_stu_1')));
});

test('3. Staff Triage Access (hod, caretaker, admin): can read all and update status/remarks; hod & caretaker cannot delete', async () => {
  const hod = testEnv.authenticatedContext('uid_hod_cse').firestore();
  const caretaker = testEnv.authenticatedContext('uid_caretaker').firestore();

  await assertSucceeds(getDocs(collection(hod, 'campusComplaints')));
  await assertSucceeds(getDocs(collection(caretaker, 'campusComplaints')));

  await assertSucceeds(
    updateDoc(doc(hod, 'campusComplaints', 'cmp_stu_1'), {
      status: 'in_progress',
      handledByUid: 'uid_hod_cse',
      handledByName: 'Dr. Anand',
      resolutionRemarks: 'Network engineering team dispatched.',
    })
  );

  await assertSucceeds(
    updateDoc(doc(caretaker, 'campusComplaints', 'cmp_stu_2'), {
      status: 'resolved',
      handledByUid: 'uid_caretaker',
      handledByName: 'Priya Reddy',
      resolutionRemarks: 'Router rebooted and verified.',
      resolvedAt: '2026-12-09T01:00:00.000Z',
    })
  );

  await assertFails(deleteDoc(doc(hod, 'campusComplaints', 'cmp_stu_1')));
  await assertFails(deleteDoc(doc(caretaker, 'campusComplaints', 'cmp_stu_2')));
});

test('4. Non-Authorized Staff Isolation: faculty and lab_assistant cannot read or update campus complaints', async () => {
  const fac = testEnv.authenticatedContext('uid_fac_cse').firestore();
  const lab = testEnv.authenticatedContext('uid_lab_cse').firestore();

  await assertFails(getDoc(doc(fac, 'campusComplaints', 'cmp_stu_1')));
  await assertFails(getDocs(collection(fac, 'campusComplaints')));
  await assertFails(updateDoc(doc(fac, 'campusComplaints', 'cmp_stu_1'), { status: 'resolved' }));

  await assertFails(getDoc(doc(lab, 'campusComplaints', 'cmp_stu_1')));
  await assertFails(getDocs(collection(lab, 'campusComplaints')));
  await assertFails(updateDoc(doc(lab, 'campusComplaints', 'cmp_stu_1'), { status: 'rejected' }));
});

test('5. Admin Delete: admin can read, update, and delete complaints', async () => {
  const admin = testEnv.authenticatedContext('uid_admin').firestore();

  await assertSucceeds(getDocs(collection(admin, 'campusComplaints')));
  await assertSucceeds(
    updateDoc(doc(admin, 'campusComplaints', 'cmp_stu_1'), {
      status: 'rejected',
      resolutionRemarks: 'Duplicate submission.',
    })
  );
  await assertSucceeds(deleteDoc(doc(admin, 'campusComplaints', 'cmp_stu_2')));
});

test('6. Student Satisfaction Rating: owner can submit 1-5 rating on resolved ticket, invalid ranges or unowned updates fail', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(
      doc(db, 'campusComplaints', 'cmp_stu_1_resolved'),
      validComplaintPayload('uid_stu_1', { id: 'cmp_stu_1_resolved', status: 'resolved' })
    );
  });

  const stu1 = testEnv.authenticatedContext('uid_stu_1').firestore();
  const stu2 = testEnv.authenticatedContext('uid_stu_2').firestore();

  // Rating out of bounds (0, 6) or on open ticket denied
  await assertFails(updateDoc(doc(stu1, 'campusComplaints', 'cmp_stu_1'), { studentRating: 5 }));
  await assertFails(updateDoc(doc(stu1, 'campusComplaints', 'cmp_stu_1_resolved'), { studentRating: 0 }));
  await assertFails(updateDoc(doc(stu1, 'campusComplaints', 'cmp_stu_1_resolved'), { studentRating: 6 }));

  // Another student cannot rate uid_stu_1's ticket
  await assertFails(updateDoc(doc(stu2, 'campusComplaints', 'cmp_stu_1_resolved'), { studentRating: 5 }));

  // Owning student cannot piggyback extra fields when rating
  await assertFails(
    updateDoc(doc(stu1, 'campusComplaints', 'cmp_stu_1_resolved'), {
      studentRating: 5,
      status: 'open',
    })
  );

  // Valid 1-5 rating + optional feedback succeeds
  await assertSucceeds(
    updateDoc(doc(stu1, 'campusComplaints', 'cmp_stu_1_resolved'), {
      studentRating: 4,
      studentFeedback: 'Resolved quickly by hostel maintenance.',
    })
  );
});

test('7. Student Reopen: owner can reopen resolved/rejected up to 2 times with reason, >2 reopens or tampered edits denied', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(
      doc(db, 'campusComplaints', 'cmp_reopen_ok'),
      validComplaintPayload('uid_stu_1', { id: 'cmp_reopen_ok', status: 'resolved', reopenCount: 1 })
    );
    await setDoc(
      doc(db, 'campusComplaints', 'cmp_reopen_maxed'),
      validComplaintPayload('uid_stu_1', { id: 'cmp_reopen_maxed', status: 'rejected', reopenCount: 2 })
    );
  });

  const stu1 = testEnv.authenticatedContext('uid_stu_1').firestore();
  const stu2 = testEnv.authenticatedContext('uid_stu_2').firestore();

  // Blank reason or non-incrementing reopenCount denied
  await assertFails(
    updateDoc(doc(stu1, 'campusComplaints', 'cmp_reopen_ok'), {
      status: 'open',
      reopenCount: 2,
      reopenReason: '   ',
    })
  );
  await assertFails(
    updateDoc(doc(stu1, 'campusComplaints', 'cmp_reopen_ok'), {
      status: 'open',
      reopenCount: 1,
      reopenReason: 'Issue came back',
    })
  );

  // Cannot reopen beyond max limit of 2
  await assertFails(
    updateDoc(doc(stu1, 'campusComplaints', 'cmp_reopen_maxed'), {
      status: 'open',
      reopenCount: 3,
      reopenReason: 'Trying third reopen',
    })
  );

  // Another student cannot reopen uid_stu_1's ticket
  await assertFails(
    updateDoc(doc(stu2, 'campusComplaints', 'cmp_reopen_ok'), {
      status: 'open',
      reopenCount: 2,
      reopenReason: 'Cross-student attempt',
    })
  );

  // Cannot mutate extra fields (like title) while reopening
  await assertFails(
    updateDoc(doc(stu1, 'campusComplaints', 'cmp_reopen_ok'), {
      status: 'open',
      reopenCount: 2,
      reopenReason: 'Valid reason',
      title: 'Hijacked title',
    })
  );

  // Valid 2nd reopen succeeds
  await assertSucceeds(
    updateDoc(doc(stu1, 'campusComplaints', 'cmp_reopen_ok'), {
      status: 'open',
      reopenCount: 2,
      reopenReason: 'Wi-Fi dropped again after maintenance left.',
    })
  );
});
