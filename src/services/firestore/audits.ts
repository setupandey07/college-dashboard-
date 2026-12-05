import {
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  Unsubscribe,
  serverTimestamp,
  query
} from 'firebase/firestore';
import { db, sanitizeForFirestore } from '../../lib/firebase';
import { handleFirestoreError, OperationType } from '../../lib/errors';
import { InternalAudit, CorrectiveAction, AccreditationEvidence } from '../../types';

const COLLECTION = 'internalAudits';

function parseAuditDoc(docSnap: any): InternalAudit {
  const data = docSnap.data();
  return {
    id: docSnap.id,
    ...data,
    findings: data.findings || [],
    correctiveActions: data.correctiveActions || [],
    evidenceFiles: data.evidenceFiles || []
  } as InternalAudit;
}

export function subscribeInternalAudits(
  onData: (audits: InternalAudit[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  try {
    const q = query(collection(db, COLLECTION));
    return onSnapshot(
      q,
      (snapshot) => {
        const audits = snapshot.docs.map(parseAuditDoc);
        audits.sort((a, b) => (b.auditDate || '').localeCompare(a.auditDate || ''));
        onData(audits);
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

export async function createInternalAudit(
  auditData: Omit<InternalAudit, 'id' | 'createdAt'> & { id?: string }
): Promise<string> {
  const auditId = auditData.id || `audit-${Date.now()}`;
  const path = `${COLLECTION}/${auditId}`;
  try {
    const docRef = doc(db, COLLECTION, auditId);
    await setDoc(docRef, sanitizeForFirestore({
      ...auditData,
      id: auditId,
      createdAt: new Date().toISOString(),
      updatedAt: serverTimestamp()
    }));
    return auditId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
    throw error;
  }
}

export async function updateInternalAudit(
  auditId: string,
  data: Partial<InternalAudit>
): Promise<void> {
  const path = `${COLLECTION}/${auditId}`;
  try {
    const docRef = doc(db, COLLECTION, auditId);
    await updateDoc(docRef, sanitizeForFirestore({
      ...data,
      updatedAt: serverTimestamp()
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}

export async function deleteInternalAudit(auditId: string): Promise<void> {
  const path = `${COLLECTION}/${auditId}`;
  try {
    const docRef = doc(db, COLLECTION, auditId);
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
    throw error;
  }
}

export async function addCorrectiveActionToAudit(
  auditId: string,
  action: CorrectiveAction
): Promise<void> {
  const path = `${COLLECTION}/${auditId}`;
  try {
    const docRef = doc(db, COLLECTION, auditId);
    const snap = await getDoc(docRef);
    if (!snap.exists()) return;

    const audit = parseAuditDoc(snap);
    const updatedActions = [...audit.correctiveActions, action];

    await updateDoc(docRef, sanitizeForFirestore({
      correctiveActions: updatedActions,
      updatedAt: serverTimestamp()
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}

export async function updateCorrectiveActionInAudit(
  auditId: string,
  actionId: string,
  actionUpdate: Partial<CorrectiveAction>
): Promise<void> {
  const path = `${COLLECTION}/${auditId}`;
  try {
    const docRef = doc(db, COLLECTION, auditId);
    const snap = await getDoc(docRef);
    if (!snap.exists()) return;

    const audit = parseAuditDoc(snap);
    const updatedActions = audit.correctiveActions.map(act => {
      if (act.id === actionId) {
        return { ...act, ...actionUpdate };
      }
      return act;
    });

    // Check if all actions are closed to automatically transition audit status
    const allClosed = updatedActions.length > 0 && updatedActions.every(a => a.status === 'closed');
    const nextAuditStatus = allClosed ? 'completed' : audit.status;

    await updateDoc(docRef, sanitizeForFirestore({
      correctiveActions: updatedActions,
      status: nextAuditStatus,
      updatedAt: serverTimestamp()
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}

export async function addEvidenceToAudit(
  auditId: string,
  evidence: AccreditationEvidence,
  actionId?: string
): Promise<void> {
  const path = `${COLLECTION}/${auditId}`;
  try {
    const docRef = doc(db, COLLECTION, auditId);
    const snap = await getDoc(docRef);
    if (!snap.exists()) return;

    const audit = parseAuditDoc(snap);

    if (actionId) {
      // Add evidence to a specific corrective action
      const updatedActions = audit.correctiveActions.map(act => {
        if (act.id === actionId) {
          const currentEv = act.evidenceFiles || [];
          return {
            ...act,
            status: act.status === 'open' ? 'in_progress' : act.status,
            evidenceFiles: [...currentEv.filter(e => e.id !== evidence.id), evidence]
          };
        }
        return act;
      });

      await updateDoc(docRef, sanitizeForFirestore({
        correctiveActions: updatedActions,
        updatedAt: serverTimestamp()
      }));
    } else {
      // Add evidence to the root audit report
      const currentEv = audit.evidenceFiles || [];
      const updatedEv = [...currentEv.filter(e => e.id !== evidence.id), evidence];

      await updateDoc(docRef, sanitizeForFirestore({
        evidenceFiles: updatedEv,
        updatedAt: serverTimestamp()
      }));
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}
