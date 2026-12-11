import type { VercelRequest, VercelResponse } from "@vercel/node";
import { HttpAuthError, verifyAcademicUser } from "../_lib/authProfile.ts";
import { adminDb } from "../_lib/firebaseAdmin.ts";
import { supabaseAdmin } from "../_lib/supabaseAdmin.ts";

const BUCKET = "academic-notes";
const SIGNED_URL_EXPIRY_SECONDS = 60;

const ALLOWED_READ_ROLES = new Set([
  "admin",
  "hod",
  "faculty",
  "lab_assistant",
  "student",
]);

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const { uid, profileDocId, profile } = await verifyAcademicUser(req);

    if (!ALLOWED_READ_ROLES.has(profile?.role)) {
      return res.status(403).json({ error: "You do not have permission to access notes" });
    }

    const { noteId } = req.body ?? {};
    if (typeof noteId !== "string" || !noteId.trim()) {
      return res.status(400).json({ error: "Valid noteId is required" });
    }

    const noteSnapshot = await adminDb
      .collection("notes")
      .doc(noteId.trim())
      .get();

    if (!noteSnapshot.exists) {
      return res.status(404).json({ error: "Note not found" });
    }

    const note = noteSnapshot.data();
    if (!note) {
      return res.status(404).json({ error: "Note metadata is empty" });
    }

    // Respect existing department_only visibility if set; admins can access all.
    if (profile.role !== "admin" && note.visibility === "department_only") {
      const isAuthor =
        note.uploadedBy === uid ||
        (profile.id && note.uploadedBy === profile.id) ||
        (profileDocId && note.uploadedBy === profileDocId);

      const userDeptValues = [
        normalizeText(profile.departmentCode),
        normalizeText(profile.department),
      ].filter(Boolean);

      const noteDeptValues = [
        normalizeText(note.departmentCode),
        normalizeText(note.department),
      ].filter(Boolean);

      const sameDepartment = userDeptValues.some((dept) =>
        noteDeptValues.includes(dept)
      );

      if (!isAuthor && !sameDepartment) {
        return res.status(403).json({
          error: "You do not have permission to access this department-only note",
        });
      }
    }

    const storagePath =
      typeof note.storagePath === "string" ? note.storagePath.trim() : "";

    if (!storagePath) {
      return res.status(404).json({
        error: "No private storage document is attached to this note",
      });
    }

    const { data, error } = await supabaseAdmin.storage
      .from(BUCKET)
      .createSignedUrl(storagePath, SIGNED_URL_EXPIRY_SECONDS);

    if (error || !data?.signedUrl) {
      console.error("Supabase signed download error:", error?.message);
      return res.status(500).json({ error: "Could not generate download URL" });
    }

    return res.status(200).json({
      signedUrl: data.signedUrl,
      fileName: typeof note.fileName === "string" ? note.fileName : undefined,
    });
  } catch (error) {
    if (error instanceof HttpAuthError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error("Download URL error:", error);
    return res.status(500).json({ error: "Failed to authorize document download" });
  }
}
