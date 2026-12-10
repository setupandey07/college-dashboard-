import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  Firestore,
  doc,
  getDocFromServer,
  collection,
  query,
  limit,
  getDocsFromServer
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import configFile from '../../firebase-applet-config.json';

// Access each Vite public env var directly via static property lookup so Vite never serializes all import.meta.env keys
export const firebaseConfig = {
  apiKey: (import.meta as any).env?.VITE_FIREBASE_API_KEY || configFile.apiKey,
  authDomain: (import.meta as any).env?.VITE_FIREBASE_AUTH_DOMAIN || configFile.authDomain,
  projectId: (import.meta as any).env?.VITE_FIREBASE_PROJECT_ID || configFile.projectId,
  storageBucket: (import.meta as any).env?.VITE_FIREBASE_STORAGE_BUCKET || configFile.storageBucket,
  messagingSenderId: (import.meta as any).env?.VITE_FIREBASE_MESSAGING_SENDER_ID || configFile.messagingSenderId,
  appId: (import.meta as any).env?.VITE_FIREBASE_APP_ID || configFile.appId,
  firestoreDatabaseId: (import.meta as any).env?.VITE_FIREBASE_DATABASE_ID || configFile.firestoreDatabaseId || '(default)'
};

// Validate presence of required keys
if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
  console.warn('[Firebase] Warning: Required Firebase configuration (apiKey, projectId) is missing. Check your environment variables.');
}

const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();

// Initialize Firestore with multi-tab IndexedDB persistence for sub-50ms warm reads,
// falling back gracefully to getFirestore during Vite HMR or non-browser test runs.
let dbInstance: Firestore;
try {
  dbInstance = initializeFirestore(
    app,
    {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager()
      })
    },
    firebaseConfig.firestoreDatabaseId
  );
} catch {
  dbInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

// CRITICAL: Export db configured for the target databaseId
export const db = dbInstance;
export const auth = getAuth(app);
export const storage = getStorage(app);
storage.maxUploadRetryTime = 10_000;
storage.maxOperationRetryTime = 10_000;

export async function checkFirestoreAccess(): Promise<{ ok: boolean; permissionDenied: boolean }> {
  try {
    // 1. Mandatory connection test primitive as per Firebase Skill specification
    try {
      await getDocFromServer(doc(db, 'system', 'connection'));
    } catch (testErr: any) {
      const errMsg = (testErr?.message || '').toLowerCase();
      if (testErr?.code === 'permission-denied' || errMsg.includes('permission') || errMsg.includes('insufficient')) {
        return { ok: false, permissionDenied: true };
      }
    }

    // 2. Authoritative list access check for collections
    const sampleQuery = query(collection(db, 'departments'), limit(1));
    await getDocsFromServer(sampleQuery);
    return { ok: true, permissionDenied: false };
  } catch (error: any) {
    const errMsg = (error?.message || '').toLowerCase();
    const isPermissionDenied =
      error?.code === 'permission-denied' ||
      errMsg.includes('permission') ||
      errMsg.includes('insufficient');
    return { ok: !isPermissionDenied, permissionDenied: isPermissionDenied };
  }
}

export async function testConnection(): Promise<boolean> {
  const result = await checkFirestoreAccess();
  return result.ok;
}

export function sanitizeForFirestore<T>(obj: T): T {
  if (obj === null || obj === undefined) return obj as T;
  if (typeof obj !== 'object') return obj;

  if (
    obj instanceof Date ||
    (typeof (obj as any).isEqual === 'function') ||
    (obj as any)._methodName ||
    (obj as any).type === 'serverTimestamp'
  ) {
    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map(item => sanitizeForFirestore(item)) as unknown as T;
  }

  const cleaned: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      cleaned[key] = sanitizeForFirestore(value);
    }
  }
  return cleaned as T;
}

export default app;
