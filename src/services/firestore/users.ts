import {
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  Unsubscribe,
  serverTimestamp
} from 'firebase/firestore';
import { auth, db, sanitizeForFirestore } from '../../lib/firebase';
import { UserProfile } from '../../types';
import { handleFirestoreError, OperationType } from '../../lib/errors';
import { logAuditEvent } from './auditLogs';
import { assertValidPhoneNumber, isValid10DigitPhone } from '../../lib/phoneValidation';
import { isAuthorizedDevAdminIdentity } from '../../lib/authHelpers';
import { normalizeUserRecord } from '../../lib/userNormalization';

const COLLECTION = 'users';

export function subscribeUsers(
  onData: (users: UserProfile[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const colRef = collection(db, COLLECTION);
  return onSnapshot(
    colRef,
    (snapshot) => {
      const usersList = snapshot.docs.map(doc =>
        normalizeUserRecord(doc.id, doc.data() as Record<string, any>)
      );
      onData(usersList);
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

export async function getUserById(userId: string): Promise<UserProfile | null> {
  try {
    const docRef = doc(db, COLLECTION, userId);
    const snap = await getDoc(docRef);
    if (!snap.exists()) return null;
    return normalizeUserRecord(snap.id, snap.data() as Record<string, any>);
  } catch (error) {
    console.warn(`[getUserById] Notice for ${userId}:`, error);
    return null;
  }
}

async function withSingleRetry<T>(operation: () => Promise<T>, delayMs = 250): Promise<T> {
  try {
    return await operation();
  } catch (firstError) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return await operation();
  }
}

/**
 * Fetches `users/{userId}` with 1 automatic retry on transient failures.
 * Never masks persistent errors as `{ exists: false }`, preventing accidental overwrites.
 */
export async function fetchUserDocWithRetry(
  userId: string
): Promise<{ exists: boolean; id: string; data: (UserProfile & Record<string, any>) | null }> {
  if (!userId || !userId.trim()) {
    return { exists: false, id: '', data: null };
  }
  const cleanUid = userId.trim();
  const snap = await withSingleRetry(() => getDoc(doc(db, COLLECTION, cleanUid)));
  if (!snap.exists()) {
    return { exists: false, id: snap.id, data: null };
  }
  return {
    exists: true,
    id: snap.id,
    data: normalizeUserRecord(snap.id, snap.data() as Record<string, any>),
  };
}

/**
 * Strictly looks up a user by normalized email with 1 automatic retry.
 * Throws on persistent network/Firestore failures instead of returning `null`.
 */
export async function getUserByExactEmailStrict(
  email: string
): Promise<(UserProfile & Record<string, any>) | null> {
  const normEmail = (email || '').trim().toLowerCase();
  if (!normEmail) return null;
  return await withSingleRetry(async () => {
    const q = query(collection(db, COLLECTION), where('email', '==', normEmail));
    const snap = await getDocs(q);
    if (!snap.empty) {
      const d = snap.docs[0];
      return normalizeUserRecord(d.id, d.data() as Record<string, any>);
    }
    const allSnap = await getDocs(collection(db, COLLECTION));
    const matchedDoc = allSnap.docs.find(
      (d) => String(d.data()?.email || '').trim().toLowerCase() === normEmail
    );
    if (!matchedDoc) return null;
    return normalizeUserRecord(matchedDoc.id, matchedDoc.data() as Record<string, any>);
  });
}

export async function getUserByExactEmail(email: string): Promise<UserProfile | null> {
  const normEmail = (email || '').trim().toLowerCase();
  if (!normEmail) return null;
  try {
    const q = query(collection(db, COLLECTION), where('email', '==', normEmail));
    const snap = await getDocs(q);
    if (!snap.empty) {
      const d = snap.docs[0];
      return normalizeUserRecord(d.id, d.data() as Record<string, any>);
    }
    // Check all documents for case-insensitive match
    const allUsers = await getUsers();
    const found = allUsers.find(u => (u.email || '').trim().toLowerCase() === normEmail);
    return found || null;
  } catch (error) {
    console.warn(`[getUserByExactEmail] Notice for ${normEmail}:`, error);
    return null;
  }
}

export async function createOrUpdateAdminProfile(
  uid: string,
  email: string,
  displayName?: string,
  photoURL?: string
): Promise<UserProfile> {
  const normEmail = (email || '').trim().toLowerCase();
  const existingUser = await getUserById(uid) || await getUserByExactEmail(normEmail);

  // If existing user has the old dummy name "Dr. Rajeshwar Rao (startup5077)", discard it
  const isOldDummy = existingUser?.name?.includes('Rajeshwar') || existingUser?.name?.includes('startup5077');
  const cleanName = displayName && displayName.trim() !== ''
    ? displayName.trim()
    : (!isOldDummy && existingUser?.name ? existingUser.name : 'Administrator');

  const adminProfile: UserProfile = {
    id: uid,
    name: cleanName,
    email: normEmail || 'admin@academiccore.edu',
    role: 'admin',
    department: 'Dean & Academic Administration',
    departmentCode: 'ADMIN',
    avatar: photoURL || existingUser?.avatar || '',
    phone: existingUser?.phone ? (isValid10DigitPhone(existingUser.phone) ? existingUser.phone : '9845011223') : '9845011223',
    regId: existingUser?.regId || 'EMP-ADM-5077',
    designation: existingUser?.designation || 'Principal & Chief Academic Officer',
    joiningYear: existingUser?.joiningYear || '2024',
    status: 'active'
  };

  try {
    const docRef = doc(db, COLLECTION, uid);
    const payload = sanitizeForFirestore({
      ...adminProfile,
      uid,
      role: 'admin',
      status: 'active',
      profileComplete: true,
      updatedAt: serverTimestamp()
    });
    await setDoc(docRef, payload, { merge: true });
  } catch (e) {
    console.warn('[createOrUpdateAdminProfile] Sync notice:', e);
  }

  return adminProfile;
}

export async function getUsers(): Promise<UserProfile[]> {
  try {
    const snapshot = await getDocs(collection(db, COLLECTION));
    if (snapshot.empty) return [];
    return snapshot.docs.map(doc =>
      normalizeUserRecord(doc.id, doc.data() as Record<string, any>)
    );
  } catch (error) {
    console.warn('[getUsers] Database access notice:', error);
    return [];
  }
}

export async function saveUser(user: UserProfile): Promise<void> {
  // Backend validation: strictly require exactly 10 digits without silently truncating
  if (user.phone) {
    assertValidPhoneNumber(user.phone, 'Phone number', true);
  }
  if (user.parentPhone) {
    assertValidPhoneNumber(user.parentPhone, 'Phone number', false);
  }
  if (user.guardianContact) {
    assertValidPhoneNumber(user.guardianContact, 'Phone number', false);
  }
  if (user.emergencyContact) {
    assertValidPhoneNumber(user.emergencyContact, 'Phone number', false);
  }
  if (user.officialContact) {
    assertValidPhoneNumber(user.officialContact, 'Phone number', false);
  }

  const currentAuth = auth?.currentUser;
  // Security Guard: HODs and non-admins cannot register or overwrite another user's identity or account
  if (currentAuth && currentAuth.uid && currentAuth.uid !== user.id) {
    const isCallerAdmin = isAuthorizedDevAdminIdentity(currentAuth.email || '', currentAuth.uid);
    if (!isCallerAdmin) {
      throw new Error('Access Denied: Only institutional Administrators can register or modify other user accounts.');
    }
  }

  const path = `${COLLECTION}/${user.id}`;
  try {
    const docRef = doc(db, COLLECTION, user.id);
    const payload = sanitizeForFirestore({
      ...user,
      updatedAt: serverTimestamp()
    });
    await setDoc(docRef, payload, { merge: true });

    await logAuditEvent({
      actorName: 'System / Admin',
      actorRole: 'admin',
      action: 'saveUser',
      entityType: 'user',
      entityId: user.id,
      metadata: { role: user.role, email: user.email }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserProfile(userId: string, partial: Partial<UserProfile>): Promise<void> {
  // Backend validation: strictly require exactly 10 digits without silently truncating
  if (partial.phone !== undefined && partial.phone !== '') {
    assertValidPhoneNumber(partial.phone, 'Phone number', true);
  }
  if (partial.parentPhone !== undefined && partial.parentPhone !== '') {
    assertValidPhoneNumber(partial.parentPhone, 'Phone number', false);
  }
  if (partial.guardianContact !== undefined && partial.guardianContact !== '') {
    assertValidPhoneNumber(partial.guardianContact, 'Phone number', false);
  }
  if (partial.emergencyContact !== undefined && partial.emergencyContact !== '') {
    assertValidPhoneNumber(partial.emergencyContact, 'Phone number', false);
  }
  if (partial.officialContact !== undefined && partial.officialContact !== '') {
    assertValidPhoneNumber(partial.officialContact, 'Phone number', false);
  }

  const currentAuth = auth?.currentUser;
  // Security Guard: HODs and non-admins cannot modify another user's identity or profile
  if (currentAuth && currentAuth.uid && currentAuth.uid !== userId) {
    const isCallerAdmin = isAuthorizedDevAdminIdentity(currentAuth.email || '', currentAuth.uid);
    if (!isCallerAdmin) {
      throw new Error('Access Denied: You are not authorized to modify another user\'s profile or identity.');
    }
  }

  const path = `${COLLECTION}/${userId}`;
  try {
    const docRef = doc(db, COLLECTION, userId);
    const payload = sanitizeForFirestore({
      ...partial,
      updatedAt: serverTimestamp()
    });
    await setDoc(docRef, payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteUser(userId: string): Promise<void> {
  const currentAuth = auth?.currentUser;
  // Security Guard: Only Administrator can delete user accounts
  if (currentAuth) {
    const isCallerAdmin = isAuthorizedDevAdminIdentity(currentAuth.email || '', currentAuth.uid);
    if (!isCallerAdmin) {
      throw new Error('Access Denied: Only institutional Administrators are authorized to delete user accounts.');
    }
  }

  // Institutional Admin Protection: Prevent deletion of Admin accounts at application logic layer
  if (userId === 'u-admin-1') {
    throw new Error('CRITICAL SECURITY VIOLATION: Primary institutional Administrator (u-admin-1) is protected and cannot be deleted.');
  }

  const existing = await getUserById(userId);
  if (existing) {
    if (existing.role === 'admin' || existing.email?.toLowerCase().includes('admin@')) {
      throw new Error('CRITICAL SECURITY VIOLATION: Administrator accounts are strictly protected from deletion.');
    }
  }

  const path = `${COLLECTION}/${userId}`;
  try {
    const docRef = doc(db, COLLECTION, userId);
    await deleteDoc(docRef);

    await logAuditEvent({
      actorName: 'System / Admin',
      actorRole: 'admin',
      action: 'deleteUser',
      entityType: 'user',
      entityId: userId,
      metadata: { deletedAt: new Date().toISOString() }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

