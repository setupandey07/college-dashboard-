import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  where
} from 'firebase/firestore';
import { compareDatesDesc } from '../../lib/dateUtils';
import { handleFirestoreError, OperationType } from '../../lib/errors';
import { db, sanitizeForFirestore } from '../../lib/firebase';
import {
  CampusComplaint,
  ComplaintCategory,
  ComplaintPriority,
  ComplaintStatus
} from '../../types';

const COLLECTION = 'campusComplaints';

const VALID_CATEGORIES = new Set<ComplaintCategory>([
  'hostel',
  'mess',
  'wifi_it',
  'classroom_lab',
  'sanitation',
  'ragging_safety',
  'other'
]);

const VALID_PRIORITIES = new Set<ComplaintPriority>(['low', 'medium', 'high', 'urgent']);
const VALID_STATUSES = new Set<ComplaintStatus>(['open', 'in_progress', 'resolved', 'rejected']);

function toIsoTimestamp(val: unknown, fallback = ''): string {
  if (!val) return fallback;
  if (typeof val === 'string') return val;

  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as any).toDate === 'function') {
    try {
      return (val as any).toDate().toISOString();
    } catch {
      return fallback;
    }
  }

  if (typeof val === 'object' && val !== null && 'seconds' in val && typeof (val as any).seconds === 'number') {
    try {
      return new Date((val as any).seconds * 1000).toISOString();
    } catch {
      return fallback;
    }
  }

  if (val instanceof Date) {
    return isNaN(val.getTime()) ? fallback : val.toISOString();
  }

  return fallback;
}

function parseComplaintDoc(docSnap: any): CampusComplaint {
  const data = docSnap.data() || {};
  const rawCategory = String(data.category || 'other') as ComplaintCategory;
  const rawPriority = String(data.priority || 'medium') as ComplaintPriority;
  const rawStatus = String(data.status || 'open') as ComplaintStatus;

  return {
    id: docSnap.id,
    ticketCode: String(data.ticketCode || ''),
    studentUid: String(data.studentUid || ''),
    studentName: String(data.studentName || ''),
    usn: String(data.usn || ''),
    departmentCode: String(data.departmentCode || ''),
    studentPhone: String(data.studentPhone || ''),
    category: VALID_CATEGORIES.has(rawCategory) ? rawCategory : 'other',
    priority: VALID_PRIORITIES.has(rawPriority) ? rawPriority : 'medium',
    title: String(data.title || ''),
    description: String(data.description || ''),
    location: String(data.location || ''),
    isAnonymous: Boolean(data.isAnonymous),
    ...(data.evidenceUrl ? { evidenceUrl: String(data.evidenceUrl) } : {}),
    status: VALID_STATUSES.has(rawStatus) ? rawStatus : 'open',
    ...(data.assignedToRole ? { assignedToRole: String(data.assignedToRole) } : {}),
    ...(data.handledByUid ? { handledByUid: String(data.handledByUid) } : {}),
    ...(data.handledByName ? { handledByName: String(data.handledByName) } : {}),
    ...(data.resolutionRemarks !== undefined
      ? { resolutionRemarks: String(data.resolutionRemarks) }
      : {}),
    ...(data.resolvedAt ? { resolvedAt: toIsoTimestamp(data.resolvedAt) } : {}),
    ...(typeof data.studentRating === 'number' ? { studentRating: data.studentRating } : {}),
    ...(data.studentFeedback ? { studentFeedback: String(data.studentFeedback) } : {}),
    ...(typeof data.reopenCount === 'number' ? { reopenCount: data.reopenCount } : {}),
    ...(data.reopenReason ? { reopenReason: String(data.reopenReason) } : {}),
    createdAt: toIsoTimestamp(data.createdAt, new Date().toISOString()),
    updatedAt: toIsoTimestamp(data.updatedAt)
  };
}

export function generateComplaintTicketCode(date: Date = new Date()): string {
  const year = date.getFullYear();
  const suffix = String(Math.floor(1000 + Math.random() * 9000));
  return `CMP-${year}-${suffix}`;
}

export type CreateCampusComplaintInput = Omit<
  CampusComplaint,
  | 'id'
  | 'ticketCode'
  | 'status'
  | 'assignedToRole'
  | 'handledByUid'
  | 'handledByName'
  | 'resolutionRemarks'
  | 'resolvedAt'
  | 'createdAt'
  | 'updatedAt'
> & { id?: string };

export interface UpdateComplaintStatusPayload {
  status: ComplaintStatus;
  handledByUid: string;
  handledByName: string;
  assignedToRole?: string;
  resolutionRemarks?: string;
}

export async function createCampusComplaint(
  input: CreateCampusComplaintInput
): Promise<CampusComplaint> {
  const id =
    input.id && input.id.trim()
      ? input.id.trim()
      : `cmp-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const ticketCode = generateComplaintTicketCode();
  const path = `${COLLECTION}/${id}`;
  const nowIso = new Date().toISOString();

  try {
    const docRef = doc(db, COLLECTION, id);
    const firestorePayload = sanitizeForFirestore({
      id,
      ticketCode,
      studentUid: input.studentUid,
      studentName: input.studentName,
      usn: input.usn,
      departmentCode: input.departmentCode,
      studentPhone: input.studentPhone,
      category: input.category,
      priority: input.priority,
      title: input.title,
      description: input.description,
      location: input.location,
      isAnonymous: Boolean(input.isAnonymous),
      ...(input.evidenceUrl ? { evidenceUrl: input.evidenceUrl } : {}),
      status: 'open' as const,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    await setDoc(docRef, firestorePayload);

    return {
      ...input,
      id,
      ticketCode,
      isAnonymous: Boolean(input.isAnonymous),
      status: 'open',
      createdAt: nowIso,
      updatedAt: nowIso
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

export function subscribeStudentComplaints(
  studentUid: string,
  onData: (complaints: CampusComplaint[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!studentUid) {
    onData([]);
    return () => {};
  }

  try {
    const q = query(collection(db, COLLECTION), where('studentUid', '==', studentUid), limit(100));
    return onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map(parseComplaintDoc);
        list.sort((a, b) => compareDatesDesc(a.createdAt, b.createdAt));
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
  } catch (err: any) {
    if (onError) onError(err);
    return () => {};
  }
}

export function subscribeAllComplaints(
  onData: (complaints: CampusComplaint[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  try {
    const q = query(collection(db, COLLECTION), limit(200));
    return onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map(parseComplaintDoc);
        list.sort((a, b) => compareDatesDesc(a.createdAt, b.createdAt));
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
  } catch (err: any) {
    if (onError) onError(err);
    return () => {};
  }
}

export async function updateComplaintStatus(
  complaintId: string,
  payload: UpdateComplaintStatusPayload
): Promise<void> {
  if (!complaintId || !payload.status || !payload.handledByUid || !payload.handledByName) {
    throw new Error('Complaint ID, status, handledByUid, and handledByName are required.');
  }

  const path = `${COLLECTION}/${complaintId}`;
  const isTerminalState = payload.status === 'resolved' || payload.status === 'rejected';

  try {
    const docRef = doc(db, COLLECTION, complaintId);
    await updateDoc(
      docRef,
      sanitizeForFirestore({
        status: payload.status,
        handledByUid: payload.handledByUid,
        handledByName: payload.handledByName,
        ...(payload.assignedToRole ? { assignedToRole: payload.assignedToRole } : {}),
        ...(payload.resolutionRemarks !== undefined
          ? { resolutionRemarks: payload.resolutionRemarks.trim() }
          : {}),
        ...(isTerminalState ? { resolvedAt: new Date().toISOString() } : {}),
        updatedAt: serverTimestamp()
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}

export interface SubmitComplaintFeedbackPayload {
  studentRating: number;
  studentFeedback?: string;
}

export async function submitComplaintFeedback(
  complaintId: string,
  payload: SubmitComplaintFeedbackPayload
): Promise<void> {
  if (!complaintId) {
    throw new Error('Complaint ID is required.');
  }
  if (!Number.isInteger(payload.studentRating) || payload.studentRating < 1 || payload.studentRating > 5) {
    throw new Error('Student satisfaction rating must be an integer between 1 and 5.');
  }

  const path = `${COLLECTION}/${complaintId}`;
  try {
    const docRef = doc(db, COLLECTION, complaintId);
    await updateDoc(
      docRef,
      sanitizeForFirestore({
        studentRating: payload.studentRating,
        ...(payload.studentFeedback !== undefined
          ? { studentFeedback: payload.studentFeedback.trim() }
          : {}),
        updatedAt: serverTimestamp()
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}

export interface ReopenCampusComplaintPayload {
  reopenReason: string;
  currentReopenCount?: number;
}

export async function reopenCampusComplaint(
  complaintId: string,
  payload: ReopenCampusComplaintPayload
): Promise<void> {
  if (!complaintId) {
    throw new Error('Complaint ID is required.');
  }
  if (!payload.reopenReason || !payload.reopenReason.trim()) {
    throw new Error('Please explain why this complaint is being reopened.');
  }

  const nextReopenCount = (Number(payload.currentReopenCount) || 0) + 1;
  if (nextReopenCount > 2) {
    throw new Error('Maximum reopen limit (2) reached for this complaint ticket.');
  }

  const path = `${COLLECTION}/${complaintId}`;
  try {
    const docRef = doc(db, COLLECTION, complaintId);
    await updateDoc(
      docRef,
      sanitizeForFirestore({
        status: 'open',
        reopenCount: nextReopenCount,
        reopenReason: payload.reopenReason.trim(),
        updatedAt: serverTimestamp()
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}
