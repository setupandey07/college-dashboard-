import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  where,
  writeBatch
} from 'firebase/firestore';
import { compareDatesDesc } from '../../lib/dateUtils';
import { handleFirestoreError, OperationType } from '../../lib/errors';
import { db, sanitizeForFirestore } from '../../lib/firebase';
import { extractGatePassCodeFromQrPayload } from '../../lib/gatePassVerification';
import { GateMovementStatus, GateScanLog, OutingRequest } from '../../types';

const COLLECTION = 'outingRequests';
const GATE_LOGS_COLLECTION = 'gateScanLogs';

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

function parseOutingDoc(docSnap: any): OutingRequest {
  const data = docSnap.data() || {};
  return {
    id: docSnap.id,
    studentUid: String(data.studentUid || ''),
    studentName: String(data.studentName || ''),
    ...(data.studentPhotoUrl ? { studentPhotoUrl: String(data.studentPhotoUrl) } : {}),
    usn: String(data.usn || ''),
    departmentCode: String(data.departmentCode || ''),
    semester: Number(data.semester) || 1,
    studentEmail: String(data.studentEmail || ''),
    studentPhone: String(data.studentPhone || ''),
    hostelBlock: String(data.hostelBlock || ''),
    roomNumber: String(data.roomNumber || ''),
    outingType: 'non-local',
    destinationCity: String(data.destinationCity || ''),
    destinationAddress: String(data.destinationAddress || ''),
    reason: String(data.reason || ''),
    modeOfTransport: String(data.modeOfTransport || ''),
    departureDateTime: String(data.departureDateTime || ''),
    expectedReturnDateTime: String(data.expectedReturnDateTime || ''),
    parentName: String(data.parentName || ''),
    parentPhone: String(data.parentPhone || ''),
    parentInformedConfirmed: Boolean(data.parentInformedConfirmed),
    status: data.status === 'approved' || data.status === 'rejected' ? data.status : 'pending',
    ...(data.passCode ? { passCode: String(data.passCode) } : {}),
    ...(data.caretakerUid ? { caretakerUid: String(data.caretakerUid) } : {}),
    ...(data.caretakerName ? { caretakerName: String(data.caretakerName) } : {}),
    ...(data.caretakerSignatureDataUrl
      ? { caretakerSignatureDataUrl: String(data.caretakerSignatureDataUrl) }
      : {}),
    ...(data.caretakerRemarks !== undefined ? { caretakerRemarks: String(data.caretakerRemarks) } : {}),
    ...(typeof data.parentVerifiedByCaretaker === 'boolean'
      ? { parentVerifiedByCaretaker: data.parentVerifiedByCaretaker }
      : {}),
    ...(data.verifiedAt ? { verifiedAt: toIsoTimestamp(data.verifiedAt) } : {}),
    ...(data.gateStatus ? { gateStatus: data.gateStatus as GateMovementStatus } : {}),
    ...(data.checkedOutAt ? { checkedOutAt: toIsoTimestamp(data.checkedOutAt) } : {}),
    ...(data.checkedOutByUid ? { checkedOutByUid: String(data.checkedOutByUid) } : {}),
    ...(data.checkedOutByName ? { checkedOutByName: String(data.checkedOutByName) } : {}),
    ...(data.checkedInAt ? { checkedInAt: toIsoTimestamp(data.checkedInAt) } : {}),
    ...(data.checkedInByUid ? { checkedInByUid: String(data.checkedInByUid) } : {}),
    ...(data.checkedInByName ? { checkedInByName: String(data.checkedInByName) } : {}),
    ...(data.gateRemarks !== undefined ? { gateRemarks: String(data.gateRemarks) } : {}),
    createdAt: toIsoTimestamp(data.createdAt, new Date().toISOString()),
    updatedAt: toIsoTimestamp(data.updatedAt)
  };
}

export type CreateOutingRequestInput = Omit<
  OutingRequest,
  | 'id'
  | 'outingType'
  | 'status'
  | 'passCode'
  | 'caretakerUid'
  | 'caretakerName'
  | 'caretakerSignatureDataUrl'
  | 'caretakerRemarks'
  | 'parentVerifiedByCaretaker'
  | 'verifiedAt'
  | 'gateStatus'
  | 'checkedOutAt'
  | 'checkedOutByUid'
  | 'checkedOutByName'
  | 'checkedInAt'
  | 'checkedInByUid'
  | 'checkedInByName'
  | 'gateRemarks'
  | 'createdAt'
  | 'updatedAt'
> & { id?: string };

export interface ApproveOutingRequestPayload {
  passCode?: string;
  caretakerUid: string;
  caretakerName: string;
  caretakerSignatureDataUrl: string;
  caretakerRemarks?: string;
  parentVerifiedByCaretaker: boolean;
  verifiedAt?: string;
}

export function generateOutingPassCode(date: Date = new Date()): string {
  const year = date.getFullYear();
  const suffix = String(Math.floor(1000 + Math.random() * 9000));
  return `NCG-${year}-${suffix}`;
}

export interface RejectOutingRequestPayload {
  caretakerUid: string;
  caretakerName: string;
  caretakerRemarks: string;
  parentVerifiedByCaretaker?: boolean;
}

export async function createOutingRequest(
  input: CreateOutingRequestInput
): Promise<OutingRequest> {
  const id =
    input.id && input.id.trim()
      ? input.id.trim()
      : `outing-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const path = `${COLLECTION}/${id}`;
  const nowIso = new Date().toISOString();

  try {
    const docRef = doc(db, COLLECTION, id);
    const firestorePayload = sanitizeForFirestore({
      id,
      studentUid: input.studentUid,
      studentName: input.studentName,
      ...(input.studentPhotoUrl ? { studentPhotoUrl: input.studentPhotoUrl } : {}),
      usn: input.usn,
      departmentCode: input.departmentCode,
      semester: Number(input.semester) || 1,
      studentEmail: input.studentEmail,
      studentPhone: input.studentPhone,
      hostelBlock: input.hostelBlock,
      roomNumber: input.roomNumber,
      outingType: 'non-local' as const,
      destinationCity: input.destinationCity,
      destinationAddress: input.destinationAddress,
      reason: input.reason,
      modeOfTransport: input.modeOfTransport,
      departureDateTime: input.departureDateTime,
      expectedReturnDateTime: input.expectedReturnDateTime,
      parentName: input.parentName,
      parentPhone: input.parentPhone,
      parentInformedConfirmed: Boolean(input.parentInformedConfirmed),
      status: 'pending' as const,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    await setDoc(docRef, firestorePayload);

    return {
      ...input,
      id,
      semester: Number(input.semester) || 1,
      parentInformedConfirmed: Boolean(input.parentInformedConfirmed),
      outingType: 'non-local',
      status: 'pending',
      createdAt: nowIso,
      updatedAt: nowIso
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

export function subscribeStudentOutings(
  studentUid: string,
  onData: (outings: OutingRequest[]) => void,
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
        const list = snapshot.docs.map(parseOutingDoc);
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

export function subscribeAllOutings(
  onData: (outings: OutingRequest[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  try {
    const q = query(collection(db, COLLECTION), limit(200));
    return onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map(parseOutingDoc);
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

export async function approveOutingRequest(
  requestId: string,
  payload: ApproveOutingRequestPayload
): Promise<string> {
  if (!requestId || !payload.caretakerUid || !payload.caretakerSignatureDataUrl) {
    throw new Error('Request ID, caretakerUid, and signature are required for gate pass approval.');
  }

  const finalPassCode =
    payload.passCode && payload.passCode.trim()
      ? payload.passCode.trim().toUpperCase()
      : generateOutingPassCode();

  if (!/^NCG-\d{4}-\d{4}$/.test(finalPassCode)) {
    throw new Error('Pass code must follow NCG-YYYY-XXXX format.');
  }

  const path = `${COLLECTION}/${requestId}`;
  try {
    const docRef = doc(db, COLLECTION, requestId);
    await updateDoc(
      docRef,
      sanitizeForFirestore({
        status: 'approved',
        passCode: finalPassCode,
        caretakerUid: payload.caretakerUid,
        caretakerName: payload.caretakerName,
        caretakerSignatureDataUrl: payload.caretakerSignatureDataUrl,
        caretakerRemarks: payload.caretakerRemarks?.trim() || '',
        parentVerifiedByCaretaker: Boolean(payload.parentVerifiedByCaretaker),
        verifiedAt: payload.verifiedAt || new Date().toISOString(),
        updatedAt: serverTimestamp()
      })
    );
    return finalPassCode;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}

export async function rejectOutingRequest(
  requestId: string,
  payload: RejectOutingRequestPayload
): Promise<void> {
  if (!requestId || !payload.caretakerUid || !payload.caretakerName) {
    throw new Error('Request ID, caretakerUid, and caretakerName are required to reject an outing request.');
  }

  const path = `${COLLECTION}/${requestId}`;
  try {
    const docRef = doc(db, COLLECTION, requestId);
    await updateDoc(
      docRef,
      sanitizeForFirestore({
        status: 'rejected',
        caretakerUid: payload.caretakerUid,
        caretakerName: payload.caretakerName,
        caretakerRemarks: payload.caretakerRemarks.trim(),
        ...(typeof payload.parentVerifiedByCaretaker === 'boolean'
          ? { parentVerifiedByCaretaker: payload.parentVerifiedByCaretaker }
          : {}),
        verifiedAt: new Date().toISOString(),
        updatedAt: serverTimestamp()
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

function parseGateScanLogDoc(docSnap: any): GateScanLog {
  const data = docSnap.data() || {};
  return {
    id: docSnap.id,
    outingId: String(data.outingId || ''),
    gatePassCode: String(data.gatePassCode || ''),
    studentUid: String(data.studentUid || ''),
    studentName: String(data.studentName || ''),
    usn: String(data.usn || ''),
    hostelBlock: String(data.hostelBlock || ''),
    action: data.action === 'check_in' ? 'check_in' : 'check_out',
    guardUid: String(data.guardUid || ''),
    guardName: String(data.guardName || ''),
    ...(data.remarks ? { remarks: String(data.remarks) } : {}),
    scannedAt: toIsoTimestamp(data.scannedAt, new Date().toISOString())
  };
}

/**
 * Finds an OutingRequest by scanned Gate Pass code (plain or JSON/URL QR payload).
 */
export async function findOutingByGatePassCode(rawInput: string): Promise<OutingRequest | null> {
  const normalizedCode =
    extractGatePassCodeFromQrPayload(rawInput) || rawInput.trim().toUpperCase();
  if (!normalizedCode) return null;

  try {
    const byPassCodeQuery = query(
      collection(db, COLLECTION),
      where('passCode', '==', normalizedCode),
      limit(1)
    );
    const snap = await getDocs(byPassCodeQuery);
    if (!snap.empty) {
      return parseOutingDoc(snap.docs[0]);
    }

    const byLegacyFieldQuery = query(
      collection(db, COLLECTION),
      where('gatePassCode', '==', normalizedCode),
      limit(1)
    );
    const legacySnap = await getDocs(byLegacyFieldQuery);
    if (!legacySnap.empty) {
      return parseOutingDoc(legacySnap.docs[0]);
    }

    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, COLLECTION);
    throw error;
  }
}

/**
 * Records a Main Gate check-out or check-in atomically on both outingRequests and gateScanLogs.
 */
export async function recordGatePassMovement(
  outingId: string,
  action: 'check_out' | 'check_in',
  guard: { uid: string; name: string },
  remarks?: string
): Promise<void> {
  if (!outingId || !guard?.uid || !guard?.name) {
    throw new Error('Outing ID and authenticated security guard details are required.');
  }

  const outingPath = `${COLLECTION}/${outingId}`;
  const outingRef = doc(db, COLLECTION, outingId);

  let snap;
  try {
    snap = await getDoc(outingRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, outingPath);
    throw error;
  }

  if (!snap.exists()) {
    throw new Error('Outing request matching this Gate Pass was not found.');
  }

  const outing = parseOutingDoc(snap);
  if (outing.status !== 'approved') {
    throw new Error('Only Caretaker-approved Gate Passes can be scanned at the Main Gate.');
  }

  const currentGateStatus = outing.gateStatus || 'not_departed';
  if (action === 'check_out' && currentGateStatus !== 'not_departed') {
    throw new Error('Student has already checked out on this Gate Pass.');
  }
  if (action === 'check_in' && currentGateStatus !== 'checked_out') {
    throw new Error('Student must be checked out before recording Main Gate return check-in.');
  }

  const nowIso = new Date().toISOString();
  const cleanRemarks = remarks?.trim() || '';
  const logId = `glog-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const logRef = doc(db, GATE_LOGS_COLLECTION, logId);
  const effectivePassCode = String(outing.passCode || (snap.data() as any)?.gatePassCode || '');

  const batch = writeBatch(db);
  batch.update(
    outingRef,
    sanitizeForFirestore({
      gateStatus: action === 'check_out' ? 'checked_out' : 'checked_in',
      ...(action === 'check_out'
        ? {
            checkedOutAt: nowIso,
            checkedOutByUid: guard.uid,
            checkedOutByName: guard.name
          }
        : {
            checkedInAt: nowIso,
            checkedInByUid: guard.uid,
            checkedInByName: guard.name
          }),
      ...(cleanRemarks ? { gateRemarks: cleanRemarks } : {}),
      updatedAt: serverTimestamp()
    })
  );

  batch.set(
    logRef,
    sanitizeForFirestore({
      id: logId,
      outingId,
      gatePassCode: effectivePassCode,
      studentUid: outing.studentUid,
      studentName: outing.studentName,
      usn: outing.usn,
      hostelBlock: outing.hostelBlock,
      action,
      guardUid: guard.uid,
      guardName: guard.name,
      ...(cleanRemarks ? { remarks: cleanRemarks } : {}),
      scannedAt: nowIso
    })
  );

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, outingPath);
    throw error;
  }
}

export function subscribeRecentGateScanLogs(
  limitCount: number,
  onData: (logs: GateScanLog[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  try {
    const effectiveLimit = limitCount > 0 ? Math.min(limitCount, 200) : 100;
    const q = query(collection(db, GATE_LOGS_COLLECTION), limit(effectiveLimit));
    return onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map(parseGateScanLogDoc);
        list.sort((a, b) => compareDatesDesc(a.scannedAt, b.scannedAt));
        onData(limitCount > 0 ? list.slice(0, limitCount) : list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, GATE_LOGS_COLLECTION);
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

export function subscribeActiveCheckedOutOutings(
  onData: (outings: OutingRequest[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  try {
    const q = query(collection(db, COLLECTION), where('gateStatus', '==', 'checked_out'), limit(150));
    return onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map(parseOutingDoc);
        list.sort((a, b) => compareDatesDesc(a.checkedOutAt || a.createdAt, b.checkedOutAt || b.createdAt));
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
