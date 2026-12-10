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
  LeaveCategory,
  LeaveRequestStatus,
  StudentLeaveRequest
} from '../../types';

const COLLECTION = 'studentLeaveRequests';

const VALID_CATEGORIES = new Set<LeaveCategory>([
  'medical',
  'on_duty_hackathon',
  'on_duty_sports',
  'on_duty_conference',
  'on_duty_nss_ncc',
  'other_official'
]);

const VALID_STATUSES = new Set<LeaveRequestStatus>([
  'submitted',
  'faculty_recommended',
  'approved',
  'rejected'
]);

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

function parseIsoDateOnlyUtc(dateStr?: string): number | null {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const match = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  return utcMs;
}

export function generateLeaveCode(date: Date = new Date()): string {
  const year = date.getFullYear();
  const suffix = String(Math.floor(1000 + Math.random() * 9000));
  return `LVE-${year}-${suffix}`;
}

/**
 * Computes inclusive leave duration in calendar days for YYYY-MM-DD dates.
 * Returns >= 1 when valid, or 0 if dates are invalid or toDate precedes fromDate.
 */
export function calculateInclusiveLeaveDays(fromDate: string, toDate: string): number {
  const fromUtc = parseIsoDateOnlyUtc(fromDate);
  const toUtc = parseIsoDateOnlyUtc(toDate);
  if (fromUtc === null || toUtc === null || toUtc < fromUtc) {
    return 0;
  }
  return Math.round((toUtc - fromUtc) / 86_400_000) + 1;
}

function parseLeaveDoc(docSnap: any): StudentLeaveRequest {
  const data = docSnap.data() || {};
  const rawCategory = String(data.category || 'medical') as LeaveCategory;
  const rawStatus = String(data.status || 'submitted') as LeaveRequestStatus;

  return {
    id: docSnap.id,
    leaveCode: String(data.leaveCode || ''),
    studentUid: String(data.studentUid || ''),
    studentName: String(data.studentName || ''),
    usn: String(data.usn || ''),
    departmentCode: String(data.departmentCode || ''),
    semester: Number(data.semester) || 1,
    section: String(data.section || ''),
    studentPhone: String(data.studentPhone || ''),
    category: VALID_CATEGORIES.has(rawCategory) ? rawCategory : 'medical',
    title: String(data.title || ''),
    reason: String(data.reason || ''),
    issuerOrOrganizer: String(data.issuerOrOrganizer || ''),
    fromDate: String(data.fromDate || ''),
    toDate: String(data.toDate || ''),
    totalDays: Number(data.totalDays) || 0,
    affectedCourseCodes: Array.isArray(data.affectedCourseCodes)
      ? data.affectedCourseCodes.map((c: any) => String(c).trim()).filter(Boolean)
      : [],
    documentUrl: String(data.documentUrl || ''),
    status: VALID_STATUSES.has(rawStatus) ? rawStatus : 'submitted',
    ...(data.facultyReviewerUid ? { facultyReviewerUid: String(data.facultyReviewerUid) } : {}),
    ...(data.facultyReviewerName ? { facultyReviewerName: String(data.facultyReviewerName) } : {}),
    ...(data.facultyRemarks !== undefined ? { facultyRemarks: String(data.facultyRemarks) } : {}),
    ...(data.approvedByUid ? { approvedByUid: String(data.approvedByUid) } : {}),
    ...(data.approvedByName ? { approvedByName: String(data.approvedByName) } : {}),
    ...(data.approverRole ? { approverRole: String(data.approverRole) } : {}),
    ...(data.finalRemarks !== undefined ? { finalRemarks: String(data.finalRemarks) } : {}),
    ...(data.reviewedAt ? { reviewedAt: toIsoTimestamp(data.reviewedAt) } : {}),
    ...(typeof data.attendanceSynced === 'boolean'
      ? { attendanceSynced: data.attendanceSynced }
      : {}),
    createdAt: toIsoTimestamp(data.createdAt, new Date().toISOString()),
    updatedAt: toIsoTimestamp(data.updatedAt)
  };
}

export type CreateStudentLeaveInput = Omit<
  StudentLeaveRequest,
  | 'id'
  | 'leaveCode'
  | 'totalDays'
  | 'status'
  | 'facultyReviewerUid'
  | 'facultyReviewerName'
  | 'facultyRemarks'
  | 'approvedByUid'
  | 'approvedByName'
  | 'approverRole'
  | 'finalRemarks'
  | 'reviewedAt'
  | 'attendanceSynced'
  | 'createdAt'
  | 'updatedAt'
> & { id?: string; totalDays?: number };

export interface ReviewLeaveRequestPayload {
  status: 'faculty_recommended' | 'approved' | 'rejected';
  reviewerUid: string;
  reviewerName: string;
  reviewerRole: string;
  remarks?: string;
  attendanceSynced?: boolean;
}

export async function createStudentLeaveRequest(
  input: CreateStudentLeaveInput
): Promise<StudentLeaveRequest> {
  const totalDays = calculateInclusiveLeaveDays(input.fromDate, input.toDate);
  if (totalDays < 1) {
    throw new Error('Leave date range is invalid or end date precedes start date.');
  }
  if (!input.documentUrl || !input.documentUrl.trim()) {
    throw new Error('Supporting medical certificate or OD authorization letter is required.');
  }

  const id =
    input.id && input.id.trim()
      ? input.id.trim()
      : `lve-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const leaveCode = generateLeaveCode();
  const path = `${COLLECTION}/${id}`;
  const nowIso = new Date().toISOString();
  const cleanCourseCodes = Array.isArray(input.affectedCourseCodes)
    ? input.affectedCourseCodes.map(c => c.trim()).filter(Boolean)
    : [];

  try {
    const docRef = doc(db, COLLECTION, id);
    const firestorePayload = sanitizeForFirestore({
      id,
      leaveCode,
      studentUid: input.studentUid,
      studentName: input.studentName,
      usn: input.usn,
      departmentCode: input.departmentCode,
      semester: Number(input.semester) || 1,
      section: input.section,
      studentPhone: input.studentPhone,
      category: input.category,
      title: input.title,
      reason: input.reason,
      issuerOrOrganizer: input.issuerOrOrganizer,
      fromDate: input.fromDate,
      toDate: input.toDate,
      totalDays,
      affectedCourseCodes: cleanCourseCodes,
      documentUrl: input.documentUrl.trim(),
      status: 'submitted' as const,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    await setDoc(docRef, firestorePayload);

    return {
      ...input,
      id,
      leaveCode,
      semester: Number(input.semester) || 1,
      totalDays,
      affectedCourseCodes: cleanCourseCodes,
      documentUrl: input.documentUrl.trim(),
      status: 'submitted',
      createdAt: nowIso,
      updatedAt: nowIso
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

export function subscribeStudentLeaveRequests(
  studentUid: string,
  onData: (leaves: StudentLeaveRequest[]) => void,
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
        const list = snapshot.docs.map(parseLeaveDoc);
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

export function subscribeDepartmentLeaveRequests(
  departmentCode: string,
  onData: (leaves: StudentLeaveRequest[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const normalizedDept = (departmentCode || '').trim().toUpperCase();
  if (!normalizedDept) {
    onData([]);
    return () => {};
  }

  try {
    const q = query(collection(db, COLLECTION), where('departmentCode', '==', normalizedDept), limit(150));
    return onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map(parseLeaveDoc);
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

export function subscribeAllLeaveRequests(
  onData: (leaves: StudentLeaveRequest[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  try {
    const q = query(collection(db, COLLECTION), limit(200));
    return onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map(parseLeaveDoc);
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

export async function reviewStudentLeaveRequest(
  leaveId: string,
  payload: ReviewLeaveRequestPayload
): Promise<void> {
  if (!leaveId || !payload.status || !payload.reviewerUid || !payload.reviewerName) {
    throw new Error('Leave ID, status, reviewerUid, and reviewerName are required.');
  }

  const trimmedRemarks = payload.remarks?.trim() || '';
  const path = `${COLLECTION}/${leaveId}`;
  const isFacultyRecommendation =
    payload.status === 'faculty_recommended' ||
    (payload.status === 'rejected' && payload.reviewerRole === 'faculty');

  const reviewUpdates: Record<string, any> = isFacultyRecommendation
    ? {
        status: payload.status,
        facultyReviewerUid: payload.reviewerUid,
        facultyReviewerName: payload.reviewerName,
        ...(payload.remarks !== undefined ? { facultyRemarks: trimmedRemarks } : {}),
        reviewedAt: new Date().toISOString(),
        updatedAt: serverTimestamp()
      }
    : {
        status: payload.status,
        approvedByUid: payload.reviewerUid,
        approvedByName: payload.reviewerName,
        approverRole: payload.reviewerRole,
        ...(payload.remarks !== undefined ? { finalRemarks: trimmedRemarks } : {}),
        ...(payload.status === 'approved'
          ? { attendanceSynced: true }
          : typeof payload.attendanceSynced === 'boolean'
          ? { attendanceSynced: payload.attendanceSynced }
          : {}),
        reviewedAt: new Date().toISOString(),
        updatedAt: serverTimestamp()
      };

  try {
    const docRef = doc(db, COLLECTION, leaveId);
    await updateDoc(docRef, sanitizeForFirestore(reviewUpdates));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}
