import dotenv from "dotenv";

dotenv.config({ path: ".env.local" });

import { Buffer } from "node:buffer";
import { cert, getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

const encodedCredentials = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;

if (!encodedCredentials) {
  throw new Error("Missing FIREBASE_SERVICE_ACCOUNT_BASE64 environment variable.");
}

const credentials = JSON.parse(
  Buffer.from(encodedCredentials, "base64").toString("utf8")
);

if (credentials.project_id !== "college-dashboard-b4780") {
  throw new Error("Firebase service account belongs to an unexpected project.");
}

const firebaseAdminApp = getApps().length
  ? getApp()
  : initializeApp({
      credential: cert(credentials),
      projectId: "college-dashboard-b4780",
    });

export const adminAuth = getAuth(firebaseAdminApp);
export const adminDb = getFirestore(firebaseAdminApp);
