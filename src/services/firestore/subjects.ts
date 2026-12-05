import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  Unsubscribe,
  serverTimestamp
} from 'firebase/firestore';
import { db, sanitizeForFirestore } from '../../lib/firebase';
import { Subject, SyllabusUnit, SyllabusMetadata, UserProfile } from '../../types';
import { handleFirestoreError, OperationType } from '../../lib/errors';
import { logAuditEvent } from './auditLogs';
import { isSubjectOperationAuthorized } from '../../lib/subjectSecurity';

const COLLECTION = 'subjects';

export function subscribeSubjects(
  onData: (subjects: Subject[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const colRef = collection(db, COLLECTION);
  return onSnapshot(
    colRef,
    (snapshot) => {
      const subs = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as Subject[];
      onData(subs);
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

export async function getSubjects(): Promise<Subject[]> {
  try {
    const snapshot = await getDocs(collection(db, COLLECTION));
    return snapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    })) as Subject[];
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, COLLECTION);
  }
}

export async function saveSubject(subject: Subject): Promise<void> {
  const path = `${COLLECTION}/${subject.id}`;
  try {
    const docRef = doc(db, COLLECTION, subject.id);
    const payload = sanitizeForFirestore({
      ...subject,
      updatedAt: serverTimestamp()
    });
    await setDoc(docRef, payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function createSubject(subject: Subject): Promise<Subject> {
  const path = `${COLLECTION}/${subject.id}`;
  try {
    const docRef = doc(db, COLLECTION, subject.id);
    const payload = sanitizeForFirestore({
      ...subject,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    await setDoc(docRef, payload);

    await logAuditEvent({
      actorName: 'Faculty / Admin',
      actorRole: 'admin',
      action: 'createSubject',
      entityType: 'syllabus',
      entityId: subject.id,
      metadata: { code: subject.code, name: subject.name }
    });

    return subject;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
    throw error;
  }
}

export async function updateSubject(
  subjectId: string,
  data: Partial<Subject>
): Promise<void> {
  const path = `${COLLECTION}/${subjectId}`;
  try {
    const docRef = doc(db, COLLECTION, subjectId);
    const payload = sanitizeForFirestore({
      ...data,
      updatedAt: serverTimestamp()
    });
    await updateDoc(docRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSubject(subjectId: string): Promise<void> {
  const path = `${COLLECTION}/${subjectId}`;
  try {
    const docRef = doc(db, COLLECTION, subjectId);
    await deleteDoc(docRef);

    await logAuditEvent({
      actorName: 'Faculty / Admin',
      actorRole: 'admin',
      action: 'deleteSubject',
      entityType: 'syllabus',
      entityId: subjectId,
      metadata: { deleted: true }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchAllocatedSubjectsForTeacher(
  user: UserProfile
): Promise<Subject[]> {
  try {
    if (!user?.id) return [];

    // 1. Refresh authoritative user allocation record from Firestore if available
    let effectiveUser = user;
    try {
      const userSnap = await getDoc(doc(db, 'users', user.id));
      if (userSnap.exists()) {
        effectiveUser = { id: userSnap.id, ...(userSnap.data() as any) } as UserProfile;
      }
    } catch (_) {
      // Fallback to provided session profile if user doc read is unavailable
    }

    const allocatedMap = new Map<string, Subject>();

    // 2. Query subjects explicitly owned by this facultyId
    const directQuery = query(collection(db, COLLECTION), where('facultyId', '==', effectiveUser.id));
    const directSnap = await getDocs(directQuery);
    directSnap.docs.forEach(d => {
      allocatedMap.set(d.id, { id: d.id, ...d.data() } as Subject);
    });

    // 3. Fetch any additional subjects referenced in assignedSubjectIds, assignedSubjectId, teachingAssignments, or sectionFaculty
    const allSnap = await getDocs(collection(db, COLLECTION));
    const allSubjects = allSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Subject[];

    allSubjects.forEach(sub => {
      if (isSubjectOperationAuthorized(effectiveUser, 'faculty', sub.id, allSubjects).authorized) {
        allocatedMap.set(sub.id, sub);
      }
    });

    return Array.from(allocatedMap.values());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, COLLECTION);
    return [];
  }
}

export async function updateSubjectSyllabus(
  subjectId: string,
  units: SyllabusUnit[],
  hoursConducted: number,
  status: Subject['status'],
  actorName = 'Course Faculty',
  options?: {
    totalHoursPlanned?: number;
    syllabusMetadata?: SyllabusMetadata;
  }
): Promise<void> {
  const path = `${COLLECTION}/${subjectId}`;
  try {
    const docRef = doc(db, COLLECTION, subjectId);
    const updateData: Record<string, any> = {
      units,
      hoursConducted,
      status,
      updatedAt: serverTimestamp()
    };
    if (options?.totalHoursPlanned !== undefined) {
      updateData.totalHoursPlanned = options.totalHoursPlanned;
    }
    if (options?.syllabusMetadata !== undefined) {
      updateData.syllabusMetadata = options.syllabusMetadata;
    }

    const payload = sanitizeForFirestore(updateData);
    await updateDoc(docRef, payload);

    await logAuditEvent({
      actorName,
      actorRole: 'faculty',
      action: 'updateSubjectSyllabus',
      entityType: 'syllabus',
      entityId: subjectId,
      metadata: {
        hoursConducted,
        status,
        unitCount: units.length,
        hasMetadata: Boolean(options?.syllabusMetadata)
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
