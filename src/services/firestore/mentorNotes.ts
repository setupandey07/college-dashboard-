import {
  collection,
  doc,
  getDocs,
  setDoc,
  deleteDoc,
  updateDoc,
  onSnapshot,
  Unsubscribe,
  serverTimestamp,
  query,
  where
} from 'firebase/firestore';
import { db, sanitizeForFirestore } from '../../lib/firebase';
import { MentorNote, MentorFollowUpStatus, UserRole, StudentMentorshipProfile } from '../../types';
import { handleFirestoreError, OperationType } from '../../lib/errors';
import { logAuditEvent } from './auditLogs';
import { compareDatesDesc } from '../../lib/dateUtils';

const COLLECTION = 'mentorNotes';

export interface SubscribeMentorNotesFilter {
  role: UserRole;
  userId: string;
  departmentCode?: string;
  mentorId?: string;
  studentId?: string;
}

/**
 * Subscribes to mentor notes with strict role-based access filtering:
 * - Student: Never receives mentor notes (0 notes exposed to preserve privacy).
 * - Faculty: Only notes authored by or assigned to this faculty mentor.
 * - HOD: Department-specific notes only.
 * - Admin: All authorized institutional mentor notes.
 */
export function subscribeMentorNotes(
  filter: SubscribeMentorNotesFilter,
  onData: (notes: MentorNote[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  // 1. Strict Student Guard: Students NEVER have access to private faculty mentor notes
  if (filter.role === 'student') {
    onData([]);
    return () => {};
  }

  const colRef = collection(db, COLLECTION);

  return onSnapshot(
    colRef,
    (snapshot) => {
      let list = snapshot.docs.map(d => ({
        id: d.id,
        ...d.data()
      })) as MentorNote[];

      // Sort by creation date descending
      list.sort((a, b) => compareDatesDesc(a.createdAt, b.createdAt));

      // 2. Strict Role Authorization Filtering in memory
      if (filter.role === 'faculty') {
        // Faculty can only view notes they wrote or are assigned as mentor
        list = list.filter(n => n.mentorId === filter.userId);
      } else if (filter.role === 'hod') {
        // HOD can only view notes from their own department
        const hodDept = (filter.departmentCode || '').toUpperCase().trim();
        list = list.filter(n => (n.departmentCode || '').toUpperCase().trim() === hodDept);
      } else if (filter.role === 'admin') {
        // Admin sees all institutional mentor notes
      } else {
        list = [];
      }

      onData(list);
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

/**
 * Save or update a private mentor note
 */
export async function saveMentorNote(
  note: MentorNote,
  actorName = 'Faculty Mentor',
  actorRole: UserRole = 'faculty'
): Promise<void> {
  const docRef = doc(db, COLLECTION, note.id);
  const payload = sanitizeForFirestore({
    ...note,
    updatedAt: serverTimestamp()
  });

  await setDoc(docRef, payload, { merge: true });

  await logAuditEvent({
    actorName,
    actorRole,
    action: 'saveNote',
    entityType: 'department',
    entityId: note.id,
    metadata: {
      studentId: note.studentId,
      studentName: note.studentName,
      status: note.status,
      concernType: note.concernType
    }
  });
}

/**
 * Delete a private mentor note
 */
export async function deleteMentorNote(
  noteId: string,
  actorName = 'Faculty Mentor',
  actorRole: UserRole = 'faculty'
): Promise<void> {
  const docRef = doc(db, COLLECTION, noteId);
  await deleteDoc(docRef);

  await logAuditEvent({
    actorName,
    actorRole,
    action: 'deleteNote',
    entityType: 'department',
    entityId: noteId
  });
}

/**
 * Update follow-up status on an existing note
 */
export async function updateMentorFollowUpStatus(
  noteId: string,
  status: MentorFollowUpStatus,
  actorName = 'Faculty Mentor',
  actorRole: UserRole = 'faculty'
): Promise<void> {
  const docRef = doc(db, COLLECTION, noteId);
  await updateDoc(docRef, {
    status,
    updatedAt: serverTimestamp()
  });

  await logAuditEvent({
    actorName,
    actorRole,
    action: 'updateNote',
    entityType: 'department',
    entityId: noteId,
    metadata: { newStatus: status }
  });
}

/**
 * Assign or update a student's faculty mentor
 */
export async function assignStudentMentor(
  studentId: string,
  mentor: {
    id: string;
    name: string;
    email?: string;
    department?: string;
  },
  actorName = 'Academic Administrator',
  actorRole: UserRole = 'admin'
): Promise<void> {
  const userRef = doc(db, 'users', studentId);
  const payload = {
    mentorId: mentor.id,
    mentorName: mentor.name,
    mentorEmail: mentor.email || '',
    mentorDepartment: mentor.department || '',
    mentorAssignedAt: new Date().toISOString(),
    updatedAt: serverTimestamp()
  };

  await updateDoc(userRef, payload);

  // Also update students collection if present
  try {
    const studentRef = doc(db, 'students', studentId);
    await updateDoc(studentRef, payload);
  } catch (_) {
    // optional doc
  }

  await logAuditEvent({
    actorName,
    actorRole,
    action: 'updateUser',
    entityType: 'user',
    entityId: studentId,
    metadata: {
      assignedMentorId: mentor.id,
      assignedMentorName: mentor.name
    }
  });
}

/**
 * Save or update a student's personal mentorship onboarding profile
 */
export async function saveStudentMentorshipProfile(
  studentId: string,
  profile: StudentMentorshipProfile,
  actorName = 'Student'
): Promise<void> {
  const userRef = doc(db, 'users', studentId);
  const cleanProfile = sanitizeForFirestore({
    ...profile,
    studentId,
    isOnboardingComplete: true,
    updatedAt: new Date().toISOString()
  });

  await updateDoc(userRef, {
    mentorshipProfile: cleanProfile,
    updatedAt: serverTimestamp()
  });

  // Also write to collection studentMentorshipProfiles
  try {
    const profRef = doc(db, 'studentMentorshipProfiles', studentId);
    await setDoc(profRef, cleanProfile, { merge: true });
  } catch (err) {
    console.warn('[saveStudentMentorshipProfile] Collection write notice:', err);
  }

  await logAuditEvent({
    actorName,
    actorRole: 'student',
    action: 'updateUserProfile',
    entityType: 'user',
    entityId: studentId,
    metadata: { isOnboardingComplete: true }
  });
}

