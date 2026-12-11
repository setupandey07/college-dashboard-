import type { VercelRequest } from "@vercel/node";
import { adminAuth, adminDb } from "./firebaseAdmin.ts";

export interface AuthenticatedAcademicUser {
  uid: string;
  verifiedEmail: string;
  profileDocId: string;
  profile: Record<string, any>;
}

export class HttpAuthError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Verifies the Firebase ID token from the Authorization header, resolves the
 * corresponding Firestore user profile (by UID first, then verified email),
 * rejects ambiguous or mismatched profiles, and ensures the account is active.
 */
export async function verifyAcademicUser(
  req: VercelRequest
): Promise<AuthenticatedAcademicUser> {
  const authorization = req.headers.authorization;

  if (!authorization?.startsWith("Bearer ")) {
    throw new HttpAuthError(401, "Missing Firebase ID token");
  }

  const idToken = authorization.slice("Bearer ".length).trim();
  if (!idToken) {
    throw new HttpAuthError(401, "Missing Firebase ID token");
  }

  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(idToken, true);
  } catch {
    throw new HttpAuthError(401, "Invalid or expired Firebase ID token");
  }

  const uid = decoded.uid;
  const verifiedEmail = decoded.email?.trim().toLowerCase();

  if (!verifiedEmail || decoded.email_verified !== true) {
    throw new HttpAuthError(403, "A verified Firebase email is required");
  }

  // First, try the Firebase UID as the Firestore document ID.
  const userSnapshot = await adminDb.collection("users").doc(uid).get();

  let profileDocId = userSnapshot.exists ? userSnapshot.id : "";
  let profile = userSnapshot.exists ? userSnapshot.data() : undefined;

  // If the document ID differs, find the profile by verified email.
  if (!profile) {
    const matchingProfiles = await adminDb
      .collection("users")
      .where("email", "==", verifiedEmail)
      .limit(2)
      .get();

    if (matchingProfiles.size !== 1) {
      throw new HttpAuthError(
        403,
        "User profile not found or email is ambiguous"
      );
    }

    profileDocId = matchingProfiles.docs[0].id;
    profile = matchingProfiles.docs[0].data();
  }

  // Verify that the profile belongs to the authenticated account.
  if (
    profile?.email?.trim().toLowerCase() !== verifiedEmail ||
    (profile?.uid && profile.uid !== uid)
  ) {
    throw new HttpAuthError(
      403,
      "Authenticated account does not match this profile"
    );
  }

  if (profile?.status !== "active") {
    throw new HttpAuthError(403, "Account is not active");
  }

  return {
    uid,
    verifiedEmail,
    profileDocId,
    profile,
  };
}
