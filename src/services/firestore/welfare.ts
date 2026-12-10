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
  where,
} from 'firebase/firestore';
import { db, sanitizeForFirestore } from '../../lib/firebase';
import { compareDatesDesc } from '../../lib/dateUtils';
import { handleFirestoreError, OperationType } from '../../lib/errors';
import { generateWelfareProposalCode } from '../../lib/welfareValidation';
import {
  CampusVenue,
  ProposalStatus,
  UserRole,
  WelfareEventCategory,
  WelfareEventProposal,
} from '../../types';

const COLLECTION = 'welfareProposals';

export interface CreateWelfareProposalInput {
  submittedByUid: string;
  submittedByName: string;
  usn: string;
  departmentCode: string;
  clubOrCouncilName: string;
  contactPhone: string;
  eventTitle: string;
  category: WelfareEventCategory;
  description: string;
  expectedParticipants: number;
  venue: CampusVenue;
  eventDate: string;
  startTime: string;
  endTime: string;
  requestedBudgetInr: number;
}

export interface ReviewWelfareProposalPayload {
  status: ProposalStatus;
  approvedBudgetInr?: number;
  reviewedByUid: string;
  reviewedByName: string;
  reviewerRole: UserRole;
  reviewRemarks?: string;
  reviewedAt?: string;
}

function toIsoTimestamp(val: unknown, fallback = ''): string {
  if (!val) return fallback;
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && val !== null) {
    if ('toDate' in val && typeof (val as any).toDate === 'function') {
      try {
        return (val as any).toDate().toISOString();
      } catch {
        return fallback;
      }
    }
    if ('seconds' in val && typeof (val as any).seconds === 'number') {
      return new Date((val as any).seconds * 1000).toISOString();
    }
  }
  return fallback;
}

function parseWelfareProposalDoc(docSnap: any): WelfareEventProposal {
  const data = docSnap.data() || {};
  return {
    id: docSnap.id,
    proposalCode: String(data.proposalCode || ''),
    submittedByUid: String(data.submittedByUid || ''),
    submittedByName: String(data.submittedByName || ''),
    usn: String(data.usn || ''),
    departmentCode: String(data.departmentCode || ''),
    clubOrCouncilName: String(data.clubOrCouncilName || ''),
    contactPhone: String(data.contactPhone || ''),
    eventTitle: String(data.eventTitle || ''),
    category: (data.category || 'club_activity') as WelfareEventCategory,
    description: String(data.description || ''),
    expectedParticipants: Number(data.expectedParticipants || 0),
    venue: (data.venue || 'seminar_hall_a') as CampusVenue,
    eventDate: String(data.eventDate || ''),
    startTime: String(data.startTime || ''),
    endTime: String(data.endTime || ''),
    requestedBudgetInr: Number(data.requestedBudgetInr || 0),
    ...(typeof data.approvedBudgetInr === 'number'
      ? { approvedBudgetInr: Number(data.approvedBudgetInr) }
      : {}),
    status: (data.status || 'submitted') as ProposalStatus,
    ...(data.reviewedByUid ? { reviewedByUid: String(data.reviewedByUid) } : {}),
    ...(data.reviewedByName ? { reviewedByName: String(data.reviewedByName) } : {}),
    ...(data.reviewerRole ? { reviewerRole: data.reviewerRole as UserRole } : {}),
    ...(data.reviewRemarks ? { reviewRemarks: String(data.reviewRemarks) } : {}),
    ...(data.reviewedAt ? { reviewedAt: toIsoTimestamp(data.reviewedAt) } : {}),
    createdAt: toIsoTimestamp(data.createdAt, new Date().toISOString()),
    updatedAt: data.updatedAt ? toIsoTimestamp(data.updatedAt) : undefined,
  };
}

/**
 * Creates a new Student Welfare event, budget, and venue proposal.
 * Strictly enforces initial `submitted` status and strips any client-supplied review fields.
 */
export async function createWelfareProposal(
  input: CreateWelfareProposalInput
): Promise<WelfareEventProposal> {
  if (!input.submittedByUid) {
    throw new Error('Authenticated student UID is required to submit a welfare proposal.');
  }

  const nowIso = new Date().toISOString();
  const id = `wel-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const proposalCode = generateWelfareProposalCode();

  // Strip any stray review fields defensively so Firestore rules are guaranteed satisfied
  const {
    approvedBudgetInr: _ab,
    reviewedByUid: _ruid,
    reviewedByName: _rname,
    reviewerRole: _rrole,
    reviewRemarks: _rrem,
    reviewedAt: _rat,
    ...safeFields
  } = input as CreateWelfareProposalInput & Record<string, unknown>;

  const record: WelfareEventProposal = {
    id,
    proposalCode,
    submittedByUid: String(safeFields.submittedByUid),
    submittedByName: String(safeFields.submittedByName || '').trim(),
    usn: String(safeFields.usn || '').trim(),
    departmentCode: String(safeFields.departmentCode || '').trim().toUpperCase(),
    clubOrCouncilName: String(safeFields.clubOrCouncilName || '').trim(),
    contactPhone: String(safeFields.contactPhone || '').trim(),
    eventTitle: String(safeFields.eventTitle || '').trim(),
    category: safeFields.category,
    description: String(safeFields.description || '').trim(),
    expectedParticipants: Math.max(1, Math.floor(Number(safeFields.expectedParticipants || 1))),
    venue: safeFields.venue,
    eventDate: String(safeFields.eventDate || '').trim(),
    startTime: String(safeFields.startTime || '').trim(),
    endTime: String(safeFields.endTime || '').trim(),
    requestedBudgetInr: Math.max(0, Number(safeFields.requestedBudgetInr || 0)),
    status: 'submitted',
    createdAt: nowIso,
  };

  const path = `${COLLECTION}/${id}`;
  try {
    await setDoc(
      doc(db, COLLECTION, id),
      sanitizeForFirestore({
        ...record,
        createdAt: nowIso,
        updatedAt: serverTimestamp(),
      })
    );
    return record;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
    throw error;
  }
}

export function subscribeStudentWelfareProposals(
  uid: string,
  onData: (proposals: WelfareEventProposal[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!uid) {
    onData([]);
    return () => {};
  }

  try {
    const q = query(collection(db, COLLECTION), where('submittedByUid', '==', uid), limit(100));
    return onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map(parseWelfareProposalDoc);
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

export function subscribeAllWelfareProposals(
  onData: (proposals: WelfareEventProposal[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  try {
    const q = query(collection(db, COLLECTION), limit(200));
    return onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map(parseWelfareProposalDoc);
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

/**
 * Subscribes only to approved and under_review campus venue bookings so students
 * can check live venue time-slot availability without reading private drafts.
 */
export function subscribeBookedVenueProposals(
  onData: (proposals: WelfareEventProposal[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  try {
    const q = query(
      collection(db, COLLECTION),
      where('status', 'in', ['approved', 'under_review']),
      limit(150)
    );
    return onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map(parseWelfareProposalDoc);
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

export async function reviewWelfareProposal(
  proposalId: string,
  payload: ReviewWelfareProposalPayload
): Promise<void> {
  if (!proposalId || !payload.reviewedByUid || !payload.reviewedByName) {
    throw new Error('Proposal ID, reviewer UID, and reviewer name are required to review a proposal.');
  }

  const path = `${COLLECTION}/${proposalId}`;
  try {
    const docRef = doc(db, COLLECTION, proposalId);
    const updates: Record<string, unknown> = {
      status: payload.status,
      reviewedByUid: payload.reviewedByUid,
      reviewedByName: payload.reviewedByName,
      reviewerRole: payload.reviewerRole,
      reviewRemarks: payload.reviewRemarks?.trim() || '',
      reviewedAt: payload.reviewedAt || new Date().toISOString(),
      updatedAt: serverTimestamp(),
    };

    if (typeof payload.approvedBudgetInr === 'number' && !isNaN(payload.approvedBudgetInr)) {
      updates.approvedBudgetInr = Math.max(0, payload.approvedBudgetInr);
    }

    await updateDoc(docRef, sanitizeForFirestore(updates));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}
