import type { VercelRequest, VercelResponse } from "@vercel/node";
import { HttpAuthError, verifyAcademicUser } from "../_lib/authProfile.ts";
import { adminDb } from "../_lib/firebaseAdmin.ts";
import { supabaseAdmin } from "../_lib/supabaseAdmin.ts";

const BUCKET = "academic-notes";

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const { uid, profile } = await verifyAcademicUser(req);

    const allowedRoles = ["faculty", "hod", "admin"];
    if (!allowedRoles.includes(profile?.role)) {
      return res.status(403).json({ error: "Permission denied" });
    }

    const { storagePath } = req.body ?? {};
    if (typeof storagePath !== "string" || !storagePath.trim()) {
      return res.status(400).json({ error: "Invalid storagePath" });
    }

    const normalizedPath = storagePath.trim();

    // Only allow deleting objects owned by the authenticated user unless admin.
    if (profile.role !== "admin" && !normalizedPath.startsWith(`${uid}/`)) {
      return res.status(403).json({ error: "Cannot delete another user's object" });
    }

    // Never delete an object that is still referenced by any note in Firestore.
    const referenced = await adminDb
      .collection("notes")
      .where("storagePath", "==", normalizedPath)
      .limit(1)
      .get();

    if (!referenced.empty) {
      return res.status(200).json({ deleted: false, reason: "still_referenced" });
    }

    const { error } = await supabaseAdmin.storage
      .from(BUCKET)
      .remove([normalizedPath]);

    if (error) {
      console.error("Supabase cleanup error:", error.message);
      return res.status(500).json({ error: "Could not clean up storage object" });
    }

    return res.status(200).json({ deleted: true });
  } catch (error) {
    if (error instanceof HttpAuthError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error("Cleanup object error:", error);
    return res.status(500).json({ error: "Cleanup failed" });
  }
}
