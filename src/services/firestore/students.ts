import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  Unsubscribe,
  serverTimestamp
} from 'firebase/firestore';
import { db, auth, sanitizeForFirestore } from '../../lib/firebase';
import { handleFirestoreError, OperationType } from '../../lib/errors';
import { UserProfile } from '../../types';
import { isAuthorizedDevAdminIdentity } from '../../lib/authHelpers';

export interface StudentRecord {
  id: string;
  userId: string;
  name: string;
  email: string;
  rollNumber: string;
  registrationNumber: string;
  departmentId: string;
  departmentName: string;
  year: number;
  section: string;
  semester: number;
  admissionYear: number;
  status: 'active' | 'inactive';
  createdAt?: any;
  updatedAt?: any;
}

const COLLECTION = 'students';

function normalizeStudentDoc(docId: string, rawData: Record<string, any> | null | undefined): StudentRecord {
  const raw = rawData && typeof rawData === 'object' ? rawData : {};
  const id = String(docId || raw.id || '').trim();
  const userId = String(raw.userId || id).trim();
  const roll = String(raw.rollNumber || raw.registrationNumber || '').trim();
  const reg = String(raw.registrationNumber || raw.rollNumber || '').trim();
  const email = typeof raw.email === 'string' ? raw.email.trim().toLowerCase() : '';
  const name =
    (typeof raw.name === 'string' && raw.name.trim()) ||
    (roll ? `Student (${roll})` : 'Enrolled Student');
  const sem = Number(raw.semester) || 0;
  const yr = Number(raw.year) || (sem > 0 ? Math.ceil(sem / 2) : 0);

  return {
    ...(raw as Record<string, any>),
    id,
    userId,
    name,
    email,
    rollNumber: roll,
    registrationNumber: reg,
    departmentId: typeof raw.departmentId === 'string' ? raw.departmentId.trim() : '',
    departmentName: typeof raw.departmentName === 'string' ? raw.departmentName.trim() : '',
    year: yr,
    section: typeof raw.section === 'string' ? raw.section.trim() : '',
    semester: sem,
    admissionYear: Number(raw.admissionYear) || new Date().getFullYear(),
    status: raw.status === 'inactive' ? 'inactive' : 'active'
  } as StudentRecord;
}

export function subscribeStudents(
  onData: (students: StudentRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const colRef = collection(db, COLLECTION);
  return onSnapshot(
    colRef,
    (snapshot) => {
      const records = snapshot.docs.map(doc =>
        normalizeStudentDoc(doc.id, doc.data() as Record<string, any>)
      );
      onData(records);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, COLLECTION);
      } catch (err: any) {
        if (onError) onError(err);
      }
    }
  );
}

export async function getStudentByExactEmail(email: string): Promise<StudentRecord | null> {
  const normEmail = (email || '').trim().toLowerCase();
  if (!normEmail) return null;
  try {
    const q = query(collection(db, COLLECTION), where('email', '==', normEmail));
    const snap = await getDocs(q);
    if (!snap.empty) {
      const d = snap.docs[0];
      return normalizeStudentDoc(d.id, d.data() as Record<string, any>);
    }
    // Also check case-insensitive match
    const all = await getStudents();
    const found = all.find(s => (s.email || '').trim().toLowerCase() === normEmail);
    return found || null;
  } catch (error) {
    console.warn(`[getStudentByExactEmail] Notice for ${normEmail}:`, error);
    return null;
  }
}

export async function getStudentByExactEmailStrict(
  email: string,
  uid?: string
): Promise<StudentRecord | null> {
  const normEmail = (email || '').trim().toLowerCase();
  const cleanUid = (uid || '').trim();
  const runLookup = async (): Promise<StudentRecord | null> => {
    if (cleanUid) {
      const byId = await getDoc(doc(db, COLLECTION, cleanUid));
      if (byId.exists()) {
        return normalizeStudentDoc(byId.id, byId.data() as Record<string, any>);
      }
      const qUid = query(collection(db, COLLECTION), where('userId', '==', cleanUid));
      const uidSnap = await getDocs(qUid);
      if (!uidSnap.empty) {
        const d = uidSnap.docs[0];
        return normalizeStudentDoc(d.id, d.data() as Record<string, any>);
      }
    }
    if (!normEmail) return null;
    const q = query(collection(db, COLLECTION), where('email', '==', normEmail));
    const snap = await getDocs(q);
    if (!snap.empty) {
      const d = snap.docs[0];
      return normalizeStudentDoc(d.id, d.data() as Record<string, any>);
    }
    return null;
  };

  try {
    return await runLookup();
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 250));
    return await runLookup();
  }
}

export async function getStudents(): Promise<StudentRecord[]> {
  try {
    const snapshot = await getDocs(collection(db, COLLECTION));
    return snapshot.docs.map(doc =>
      normalizeStudentDoc(doc.id, doc.data() as Record<string, any>)
    );
  } catch (error) {
    console.warn('[getStudents] fallback to empty:', error);
    return [];
  }
}

export async function saveStudent(student: StudentRecord): Promise<void> {
  const currentAuth = auth?.currentUser;
  // Security Guard: HODs and non-admins cannot register or overwrite another student's record
  if (currentAuth && currentAuth.uid && currentAuth.uid !== student.userId && currentAuth.uid !== student.id) {
    const isCallerAdmin = isAuthorizedDevAdminIdentity(currentAuth.email || '', currentAuth.uid);
    if (!isCallerAdmin) {
      throw new Error('Access Denied: Only institutional Administrators can register or overwrite student records.');
    }
  }

  const path = `${COLLECTION}/${student.id}`;
  try {
    const docRef = doc(db, COLLECTION, student.id);
    const payload = sanitizeForFirestore({
      ...student,
      updatedAt: serverTimestamp()
    });
    await setDoc(docRef, payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function createOrUpdateStudentProfile(
  uid: string,
  email: string,
  displayName?: string,
  photoURL?: string,
  isProfileComplete = false
): Promise<{ user: UserProfile; student: StudentRecord }> {
  const normEmail = (email || '').trim().toLowerCase();
  const emailPrefix = normEmail.split('@')[0] || 'student';
  const rollNumber = emailPrefix.toUpperCase();

  const studentName = displayName && displayName.trim() !== ''
    ? displayName.trim()
    : `Student ${rollNumber}`;

  // Explicitly initialize academic placement as Unassigned for new users
  // User must select Department, Academic Year, Semester, and Section during setup
  const deptName = 'Unassigned Department';
  const deptCode = 'UNASSIGNED';
  const deptId = 'unassigned';

  const studentRecord: StudentRecord = {
    id: uid || `stu-${emailPrefix}`,
    userId: uid || `stu-${emailPrefix}`,
    name: studentName,
    email: normEmail,
    rollNumber,
    registrationNumber: rollNumber,
    departmentId: deptId,
    departmentName: deptName,
    year: 0,
    section: '',
    semester: 0,
    admissionYear: new Date().getFullYear(),
    status: 'active'
  };

  const userProfile: UserProfile = {
    id: uid || `stu-${emailPrefix}`,
    name: studentName,
    email: normEmail,
    role: 'student',
    department: deptName,
    departmentCode: deptCode,
    phone: '',
    regId: rollNumber,
    designation: 'Undergraduate Student (Unassigned)',
    semester: 0,
    section: '',
    joiningYear: String(new Date().getFullYear()),
    status: 'active',
    isProfileComplete: false,
    avatar:
      photoURL ||
      'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=150&auto=format&fit=crop&q=80'
  };

  let resolvedUser: UserProfile = userProfile;
  let resolvedStudent: StudentRecord = studentRecord;

  try {
    const studentDocRef = doc(db, COLLECTION, studentRecord.id);
    const existingStudentSnap = await getDoc(studentDocRef);
    if (existingStudentSnap.exists()) {
      resolvedStudent = { id: existingStudentSnap.id, ...existingStudentSnap.data() } as StudentRecord;
    } else {
      await setDoc(studentDocRef, sanitizeForFirestore({
        ...studentRecord,
        updatedAt: serverTimestamp()
      }), { merge: true });
    }

    const userDocRef = doc(db, 'users', userProfile.id);
    const existingUserSnap = await getDoc(userDocRef);
    if (existingUserSnap.exists()) {
      resolvedUser = { id: existingUserSnap.id, ...existingUserSnap.data() } as UserProfile;
    } else {
      await setDoc(userDocRef, sanitizeForFirestore({
        ...userProfile,
        profileCompleted: false,
        updatedAt: serverTimestamp()
      }), { merge: true });
    }
  } catch (err) {
    console.warn('[createOrUpdateStudentProfile] Firestore sync notice:', err);
  }

  return { user: resolvedUser, student: resolvedStudent };
}

export async function deleteStudent(studentId: string): Promise<void> {
  const currentAuth = auth?.currentUser;
  // Security Guard: Only Administrator can delete student accounts
  if (currentAuth) {
    const isCallerAdmin = isAuthorizedDevAdminIdentity(currentAuth.email || '', currentAuth.uid);
    if (!isCallerAdmin) {
      throw new Error('Access Denied: Only institutional Administrators are authorized to delete student records.');
    }
  }

  const path = `${COLLECTION}/${studentId}`;
  try {
    const docRef = doc(db, COLLECTION, studentId);
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function updateStudentProfile(studentId: string, partial: Partial<StudentRecord> & Record<string, any>): Promise<void> {
  const currentAuth = auth?.currentUser;
  // Security Guard: HODs and non-admins cannot modify another student's account
  if (currentAuth && currentAuth.uid && currentAuth.uid !== studentId) {
    const isCallerAdmin = isAuthorizedDevAdminIdentity(currentAuth.email || '', currentAuth.uid);
    if (!isCallerAdmin) {
      throw new Error('Access Denied: You are not authorized to modify another student\'s account.');
    }
  }

  const path = `${COLLECTION}/${studentId}`;
  try {
    const docRef = doc(db, COLLECTION, studentId);
    const payload = sanitizeForFirestore({
      ...partial,
      updatedAt: serverTimestamp()
    });
    await setDoc(docRef, payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

