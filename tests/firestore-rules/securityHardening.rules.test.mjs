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
  deleteDoc,
  doc,
  setDoc,
  updateDoc,
} from 'firebase/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ID = 'demo-academiccore-hardening-test';
const RULES_PATH = path.resolve(__dirname, '../../firestore.rules');

let testEnv;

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
    await setDoc(doc(db, 'users', 'uid_fac_cse'), { id: 'uid_fac_cse', role: 'faculty', departmentCode: 'CSE' });
    await setDoc(doc(db, 'users', 'uid_fac_eee'), { id: 'uid_fac_eee', role: 'faculty', departmentCode: 'EEE' });
    await setDoc(doc(db, 'users', 'uid_stu_cse'), { id: 'uid_stu_cse', role: 'student', departmentCode: 'CSE' });

    await setDoc(doc(db, 'marks', 'ass-1_stu-1'), {
      assessmentId: 'ass-1',
      studentId: 'stu-1',
      departmentCode: 'CSE',
      facultyId: 'uid_fac_cse',
      marksObtained: 18,
    });

    await setDoc(doc(db, 'timetables', 'sec-cse-a'), {
      sectionId: 'sec-cse-a',
      departmentCode: 'CSE',
      academicYear: '2026-27',
    });

    await setDoc(doc(db, 'problems', 'prob-1'), {
      id: 'prob-1',
      title: 'Smart Energy Meter',
      status: 'Submitted',
    });
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

test('marks/{markId} enforces department and faculty scoping on writes', async () => {
  const facCse = testEnv.authenticatedContext('uid_fac_cse').firestore();
  const facEee = testEnv.authenticatedContext('uid_fac_eee').firestore();
  const hodCse = testEnv.authenticatedContext('uid_hod_cse').firestore();
  const stuCse = testEnv.authenticatedContext('uid_stu_cse').firestore();

  // Cross-department faculty write denied
  await assertFails(
    setDoc(doc(facEee, 'marks', 'ass-2_stu-1'), {
      departmentCode: 'CSE',
      facultyId: 'uid_fac_eee',
      marksObtained: 20,
    })
  );

  // Student write denied
  await assertFails(
    updateDoc(doc(stuCse, 'marks', 'ass-1_stu-1'), { marksObtained: 20 })
  );

  // Same-dept owning faculty and HOD allowed
  await assertSucceeds(
    setDoc(doc(facCse, 'marks', 'ass-3_stu-1'), {
      departmentCode: 'CSE',
      facultyId: 'uid_fac_cse',
      marksObtained: 19,
    })
  );
  await assertSucceeds(
    updateDoc(doc(hodCse, 'marks', 'ass-1_stu-1'), { marksObtained: 19 })
  );
});

test('timetables/{sectionId} enforces per-department scoping', async () => {
  const facCse = testEnv.authenticatedContext('uid_fac_cse').firestore();
  const facEee = testEnv.authenticatedContext('uid_fac_eee').firestore();
  const hodCse = testEnv.authenticatedContext('uid_hod_cse').firestore();
  const stuCse = testEnv.authenticatedContext('uid_stu_cse').firestore();

  await assertFails(
    setDoc(doc(facEee, 'timetables', 'sec-cse-a'), {
      sectionId: 'sec-cse-a',
      departmentCode: 'CSE',
    })
  );
  await assertFails(
    deleteDoc(doc(facCse, 'timetables', 'sec-cse-a'))
  );
  await assertFails(
    setDoc(doc(stuCse, 'timetables', 'sec-cse-b'), {
      sectionId: 'sec-cse-b',
      departmentCode: 'CSE',
    })
  );

  await assertSucceeds(
    updateDoc(doc(facCse, 'timetables', 'sec-cse-a'), { academicYear: '2027-28' })
  );
  await assertSucceeds(
    deleteDoc(doc(hodCse, 'timetables', 'sec-cse-a'))
  );
});

test('problems/{problemId} update blocked for students and allowed for staff', async () => {
  const stuCse = testEnv.authenticatedContext('uid_stu_cse').firestore();
  const hodCse = testEnv.authenticatedContext('uid_hod_cse').firestore();

  await assertFails(updateDoc(doc(stuCse, 'problems', 'prob-1'), { status: 'Approved' }));
  await assertSucceeds(updateDoc(doc(hodCse, 'problems', 'prob-1'), { status: 'Approved' }));
});
