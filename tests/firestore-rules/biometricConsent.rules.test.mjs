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
const PROJECT_ID = 'demo-academiccore-rules-test';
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

    await setDoc(doc(db, 'users', 'uid_admin'), {
      id: 'uid_admin',
      role: 'admin',
      departmentCode: 'ADMIN',
      status: 'active',
    });
    await setDoc(doc(db, 'users', 'uid_hod_cse'), {
      id: 'uid_hod_cse',
      role: 'hod',
      departmentCode: 'CSE',
      status: 'active',
    });
    await setDoc(doc(db, 'users', 'uid_fac_cse'), {
      id: 'uid_fac_cse',
      role: 'faculty',
      departmentCode: 'CSE',
      assignedSubjectIds: ['sub_cs301'],
      status: 'active',
    });
    await setDoc(doc(db, 'users', 'uid_stu_cse_a'), {
      id: 'uid_stu_cse_a',
      role: 'student',
      departmentCode: 'CSE',
      section: 'A',
      regId: '22CS101',
      status: 'active',
    });
    await setDoc(doc(db, 'users', 'uid_stu_cse_b'), {
      id: 'uid_stu_cse_b',
      role: 'student',
      departmentCode: 'CSE',
      section: 'B',
      regId: '22CS102',
      status: 'active',
    });

    await setDoc(doc(db, 'biometricConsent', 'uid_stu_cse_a'), {
      studentUid: 'uid_stu_cse_a',
      studentDocumentId: 'st_doc_a',
      departmentCode: 'CSE',
      section: 'A',
      consentStatus: 'GRANTED',
      consentPolicyVersion: 'v1.0-academiccore-biometric',
      enrollmentStatus: 'ACTIVE',
      deletionStatus: 'NOT_DELETED',
      templateVersion: 'sface_2021dec_5pt112_v1',
      sampleCount: 3,
      deletedAt: null,
    });
    await setDoc(doc(db, 'biometricConsent', 'uid_stu_ece_a'), {
      studentUid: 'uid_stu_ece_a',
      studentDocumentId: 'st_doc_ece',
      departmentCode: 'ECE',
      section: 'A',
      consentStatus: 'GRANTED',
      consentPolicyVersion: 'v1.0-academiccore-biometric',
      enrollmentStatus: 'ACTIVE',
      deletionStatus: 'NOT_DELETED',
      templateVersion: 'sface_2021dec_5pt112_v1',
      sampleCount: 3,
      deletedAt: null,
    });

    await setDoc(doc(db, 'students', 'st_doc_a'), {
      id: 'st_doc_a',
      userId: 'uid_stu_cse_a',
      departmentId: 'CSE',
      section: 'A',
      semester: 5,
      year: 3,
      rollNumber: '22CS101',
      status: 'active',
    });
    await setDoc(doc(db, 'attendanceSessions', 'att-sess-1'), {
      id: 'att-sess-1',
      facultyId: 'uid_fac_cse',
      departmentCode: 'CSE',
      subjectId: 'sub_cs301',
      section: 'Section A',
      records: [],
    });
    await setDoc(doc(db, 'auditLogs', 'log-1'), {
      id: 'log-1',
      actorName: 'System',
      actorRole: 'admin',
      action: 'init',
      entityType: 'user',
      entityId: 'uid_admin',
    });
  });
});

after(async () => {
  await testEnv?.cleanup();
});

test('1. Unauthenticated user cannot read biometricConsent', async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(unauthDb, 'biometricConsent', 'uid_stu_cse_a')));
  await assertFails(getDocs(collection(unauthDb, 'biometricConsent')));
});

test('2. Student can read their own consent document', async () => {
  const stuDb = testEnv.authenticatedContext('uid_stu_cse_a').firestore();
  await assertSucceeds(getDoc(doc(stuDb, 'biometricConsent', 'uid_stu_cse_a')));
});

test('3. Student cannot read another student consent document', async () => {
  const stuDb = testEnv.authenticatedContext('uid_stu_cse_b').firestore();
  await assertFails(getDoc(doc(stuDb, 'biometricConsent', 'uid_stu_cse_a')));
});

test('4. Student cannot list biometricConsent documents', async () => {
  const stuDb = testEnv.authenticatedContext('uid_stu_cse_a').firestore();
  await assertFails(getDocs(collection(stuDb, 'biometricConsent')));
  await assertFails(
    getDocs(query(collection(stuDb, 'biometricConsent'), where('studentUid', '==', 'uid_stu_cse_a')))
  );
});

test('5. Student cannot create consent metadata directly', async () => {
  const stuDb = testEnv.authenticatedContext('uid_stu_cse_b').firestore();
  await assertFails(
    setDoc(doc(stuDb, 'biometricConsent', 'uid_stu_cse_b'), {
      studentUid: 'uid_stu_cse_b',
      departmentCode: 'CSE',
      section: 'B',
      consentStatus: 'GRANTED',
      enrollmentStatus: 'ACTIVE',
    })
  );
});

test('6. Student cannot update consent metadata (or forge enrollmentStatus)', async () => {
  const stuDb = testEnv.authenticatedContext('uid_stu_cse_a').firestore();
  await assertFails(
    updateDoc(doc(stuDb, 'biometricConsent', 'uid_stu_cse_a'), {
      enrollmentStatus: 'ACTIVE',
      consentStatus: 'GRANTED',
    })
  );
});

test('7. Student cannot delete consent metadata', async () => {
  const stuDb = testEnv.authenticatedContext('uid_stu_cse_a').firestore();
  await assertFails(deleteDoc(doc(stuDb, 'biometricConsent', 'uid_stu_cse_a')));
});

test('8. Faculty cannot read or modify biometricConsent metadata directly', async () => {
  const facDb = testEnv.authenticatedContext('uid_fac_cse').firestore();
  await assertFails(getDoc(doc(facDb, 'biometricConsent', 'uid_stu_cse_a')));
  await assertFails(getDocs(collection(facDb, 'biometricConsent')));
  await assertFails(
    updateDoc(doc(facDb, 'biometricConsent', 'uid_stu_cse_a'), { enrollmentStatus: 'DELETED' })
  );
});

test('9. HOD can access only authorized department biometricConsent documents', async () => {
  const hodDb = testEnv.authenticatedContext('uid_hod_cse').firestore();
  await assertSucceeds(getDoc(doc(hodDb, 'biometricConsent', 'uid_stu_cse_a')));
  await assertSucceeds(
    getDocs(query(collection(hodDb, 'biometricConsent'), where('departmentCode', '==', 'CSE')))
  );
});

test('10. HOD cannot access another department biometricConsent documents', async () => {
  const hodDb = testEnv.authenticatedContext('uid_hod_cse').firestore();
  await assertFails(getDoc(doc(hodDb, 'biometricConsent', 'uid_stu_ece_a')));
  await assertFails(getDocs(collection(hodDb, 'biometricConsent')));
  await assertFails(
    getDocs(query(collection(hodDb, 'biometricConsent'), where('departmentCode', '==', 'ECE')))
  );
});

test('11. Admin access follows existing isAdmin logic and blocks client writes on biometricConsent', async () => {
  const adminDb = testEnv.authenticatedContext('uid_admin').firestore();
  await assertSucceeds(getDoc(doc(adminDb, 'biometricConsent', 'uid_stu_cse_a')));
  await assertSucceeds(getDocs(collection(adminDb, 'biometricConsent')));
  await assertFails(
    setDoc(doc(adminDb, 'biometricConsent', 'uid_stu_cse_b'), { enrollmentStatus: 'ACTIVE' })
  );

  // Also verify custom claim admin context per existing isAdmin() rule
  const claimAdminDb = testEnv
    .authenticatedContext('uid_claim_admin', { role: 'admin' })
    .firestore();
  await assertSucceeds(getDoc(doc(claimAdminDb, 'biometricConsent', 'uid_stu_ece_a')));

  // Non-admin custom claim without Firestore users doc must NOT grant HOD/staff access
  const spoofedHodDb = testEnv
    .authenticatedContext('uid_spoofed_hod', { role: 'hod', departmentCode: 'CSE' })
    .firestore();
  await assertFails(getDoc(doc(spoofedHodDb, 'biometricConsent', 'uid_stu_cse_a')));
});

test('12. Missing documents do not grant unexpected permissions', async () => {
  const otherStuDb = testEnv.authenticatedContext('uid_stu_cse_b').firestore();
  await assertFails(getDoc(doc(otherStuDb, 'biometricConsent', 'uid_nonexistent')));

  const hodDb = testEnv.authenticatedContext('uid_hod_cse').firestore();
  await assertFails(getDoc(doc(hodDb, 'biometricConsent', 'uid_nonexistent')));

  const unknownUserDb = testEnv.authenticatedContext('uid_without_profile').firestore();
  await assertFails(getDoc(doc(unknownUserDb, 'biometricConsent', 'uid_stu_cse_a')));
});

test('13. Existing default-deny behavior remains intact for unmapped collections', async () => {
  const adminDb = testEnv.authenticatedContext('uid_admin').firestore();
  await assertFails(getDoc(doc(adminDb, 'unmappedPrivateVault', 'doc1')));
  await assertFails(setDoc(doc(adminDb, 'unmappedPrivateVault', 'doc1'), { x: 1 }));
});

test('14. Existing non-biometric rules remain intact and unweakened', async () => {
  const stuDb = testEnv.authenticatedContext('uid_stu_cse_a').firestore();
  await assertSucceeds(getDoc(doc(stuDb, 'users', 'uid_stu_cse_a')));
  await assertSucceeds(getDoc(doc(stuDb, 'students', 'st_doc_a')));
  await assertFails(getDoc(doc(stuDb, 'attendanceSessions', 'att-sess-1')));
  await assertFails(updateDoc(doc(stuDb, 'users', 'uid_stu_cse_a'), { role: 'admin' }));
  await assertFails(updateDoc(doc(stuDb, 'students', 'st_doc_a'), { rollNumber: '99CS999' }));

  const facDb = testEnv.authenticatedContext('uid_fac_cse').firestore();
  await assertSucceeds(getDoc(doc(facDb, 'attendanceSessions', 'att-sess-1')));

  const adminDb = testEnv.authenticatedContext('uid_admin').firestore();
  await assertSucceeds(getDoc(doc(adminDb, 'auditLogs', 'log-1')));
  await assertFails(updateDoc(doc(adminDb, 'auditLogs', 'log-1'), { action: 'tampered' }));
  await assertFails(deleteDoc(doc(adminDb, 'auditLogs', 'log-1')));
});
