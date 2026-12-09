import { after, before, beforeEach, test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, getDocs, collection, query, where, setDoc, updateDoc } from 'firebase/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ID = 'demo-academiccore-welfare-rules-test';
const RULES_PATH = path.resolve(__dirname, '../../firestore.rules');

let testEnv;

function validProposalData(overrides = {}) {
  return {
    id: 'wel-test-1',
    proposalCode: 'WEL-2026-4812',
    submittedByUid: 'uid_stu_1',
    submittedByName: 'Ananya Verma',
    usn: '23CS1042',
    departmentCode: 'CSE',
    clubOrCouncilName: 'ACM Student Chapter',
    contactPhone: '9876543210',
    eventTitle: 'National Hackathon 2026',
    category: 'technical_fest',
    description: '24-hour inter-collegiate coding event.',
    expectedParticipants: 180,
    venue: 'main_auditorium',
    eventDate: '2026-12-28',
    startTime: '09:00',
    endTime: '18:00',
    requestedBudgetInr: 45000,
    status: 'submitted',
    createdAt: '2026-12-09T10:00:00.000Z',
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

    await setDoc(doc(db, 'users', 'uid_admin'), { id: 'uid_admin', role: 'admin', departmentCode: 'ADMIN', status: 'active' });
    await setDoc(doc(db, 'users', 'uid_dean'), { id: 'uid_dean', role: 'associate_dean', departmentCode: 'WELFARE', status: 'active' });
    await setDoc(doc(db, 'users', 'uid_hod_cse'), { id: 'uid_hod_cse', role: 'hod', departmentCode: 'CSE', status: 'active' });
    await setDoc(doc(db, 'users', 'uid_fac_cse'), { id: 'uid_fac_cse', role: 'faculty', departmentCode: 'CSE', status: 'active' });
    await setDoc(doc(db, 'users', 'uid_lab_cse'), { id: 'uid_lab_cse', role: 'lab_assistant', departmentCode: 'CSE', status: 'active' });
    await setDoc(doc(db, 'users', 'uid_stu_1'), { id: 'uid_stu_1', role: 'student', departmentCode: 'CSE', status: 'active' });
    await setDoc(doc(db, 'users', 'uid_stu_2'), { id: 'uid_stu_2', role: 'student', departmentCode: 'ECE', status: 'active' });

    await setDoc(doc(db, 'welfareProposals', 'wel-seeded-1'), validProposalData({ id: 'wel-seeded-1' }));
  });
});

after(async () => {
  await testEnv.cleanup();
});

test('1. Student Create: allows valid submitted proposal and blocks forged status/budget/review fields', async () => {
  const stu1Db = testEnv.authenticatedContext('uid_stu_1').firestore();

  await assertSucceeds(
    setDoc(doc(stu1Db, 'welfareProposals', 'wel-new-ok'), validProposalData({ id: 'wel-new-ok' }))
  );

  // Cannot create on behalf of another student
  await assertFails(
    setDoc(
      doc(stu1Db, 'welfareProposals', 'wel-forged-uid'),
      validProposalData({ id: 'wel-forged-uid', submittedByUid: 'uid_stu_2' })
    )
  );

  // Cannot create directly as approved
  await assertFails(
    setDoc(
      doc(stu1Db, 'welfareProposals', 'wel-forged-status'),
      validProposalData({ id: 'wel-forged-status', status: 'approved' })
    )
  );

  // Cannot inject review/approved budget fields on create
  await assertFails(
    setDoc(
      doc(stu1Db, 'welfareProposals', 'wel-forged-review'),
      validProposalData({
        id: 'wel-forged-review',
        approvedBudgetInr: 45000,
        reviewedByUid: 'uid_dean',
      })
    )
  );

  // Cannot submit negative budget or 0 participants
  await assertFails(
    setDoc(
      doc(stu1Db, 'welfareProposals', 'wel-bad-budget'),
      validProposalData({ id: 'wel-bad-budget', requestedBudgetInr: -100 })
    )
  );
  await assertFails(
    setDoc(
      doc(stu1Db, 'welfareProposals', 'wel-bad-participants'),
      validProposalData({ id: 'wel-bad-participants', expectedParticipants: 0 })
    )
  );
});

test('2. Student Isolation: student can read own proposal only, cannot update or delete', async () => {
  const stu1Db = testEnv.authenticatedContext('uid_stu_1').firestore();
  const stu2Db = testEnv.authenticatedContext('uid_stu_2').firestore();

  await assertSucceeds(getDoc(doc(stu1Db, 'welfareProposals', 'wel-seeded-1')));
  await assertFails(getDoc(doc(stu2Db, 'welfareProposals', 'wel-seeded-1')));
  await assertSucceeds(
    getDocs(query(collection(stu2Db, 'welfareProposals'), where('status', 'in', ['approved', 'under_review'])))
  );
  await assertFails(updateDoc(doc(stu1Db, 'welfareProposals', 'wel-seeded-1'), { status: 'approved', approvedBudgetInr: 45000 }));
  await assertFails(deleteDoc(doc(stu1Db, 'welfareProposals', 'wel-seeded-1')));
});

test('3. Associate Dean & HOD Access: Associate Dean can read and review/approve, HOD can read only', async () => {
  const deanDb = testEnv.authenticatedContext('uid_dean').firestore();
  const hodDb = testEnv.authenticatedContext('uid_hod_cse').firestore();

  await assertSucceeds(getDocs(collection(deanDb, 'welfareProposals')));
  await assertSucceeds(
    updateDoc(doc(deanDb, 'welfareProposals', 'wel-seeded-1'), {
      status: 'approved',
      approvedBudgetInr: 35000,
      reviewedByUid: 'uid_dean',
      reviewedByName: 'Dr. Ramesh Rao',
      reviewerRole: 'associate_dean',
      reviewRemarks: 'Approved with revised catering cap.',
      reviewedAt: '2026-12-09T11:30:00.000Z',
    })
  );
  await assertFails(deleteDoc(doc(deanDb, 'welfareProposals', 'wel-seeded-1')));

  // HOD can read, cannot update or delete
  await assertSucceeds(getDocs(collection(hodDb, 'welfareProposals')));
  await assertFails(updateDoc(doc(hodDb, 'welfareProposals', 'wel-seeded-1'), { status: 'rejected' }));
  await assertFails(deleteDoc(doc(hodDb, 'welfareProposals', 'wel-seeded-1')));
});

test('4. Non-Authorized Staff Isolation & Admin Delete', async () => {
  const facDb = testEnv.authenticatedContext('uid_fac_cse').firestore();
  const labDb = testEnv.authenticatedContext('uid_lab_cse').firestore();
  const adminDb = testEnv.authenticatedContext('uid_admin').firestore();

  await assertFails(getDoc(doc(facDb, 'welfareProposals', 'wel-seeded-1')));
  await assertFails(updateDoc(doc(facDb, 'welfareProposals', 'wel-seeded-1'), { status: 'approved' }));
  await assertFails(getDoc(doc(labDb, 'welfareProposals', 'wel-seeded-1')));
  await assertFails(updateDoc(doc(labDb, 'welfareProposals', 'wel-seeded-1'), { status: 'approved' }));

  await assertSucceeds(getDocs(collection(adminDb, 'welfareProposals')));
  await assertSucceeds(
    updateDoc(doc(adminDb, 'welfareProposals', 'wel-seeded-1'), { status: 'under_review' })
  );
  await assertSucceeds(deleteDoc(doc(adminDb, 'welfareProposals', 'wel-seeded-1')));
});
