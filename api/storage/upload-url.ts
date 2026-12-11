
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { randomUUID } from "node:crypto";
import { HttpAuthError, verifyAcademicUser } from "../_lib/authProfile.ts";
import { supabaseAdmin } from "../_lib/supabaseAdmin.ts";

const BUCKET = "academic-notes";

const ALLOWED_TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
};

function sanitizeFileName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(-120);
}

function normalizeDept(value: unknown): string {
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
    const { uid, profile } = await verifyAcademicUser(req);

    const allowedRoles = ["faculty", "hod", "admin"];

    if (!allowedRoles.includes(profile?.role)) {
      return res.status(403).json({ error: "You cannot upload notes" });
    }

    const { fileName, contentType, departmentCode } = req.body ?? {};

    if (
      typeof fileName !== "string" ||
      typeof contentType !== "string" ||
      typeof departmentCode !== "string"
    ) {
      return res.status(400).json({ error: "Invalid upload details" });
    }

    const extension = fileName
      .toLowerCase()
      .match(/\.[a-z0-9]+$/)?.[0];

    if (!extension || ALLOWED_TYPES[extension] !== contentType) {
      return res.status(400).json({ error: "Unsupported file type" });
    }

    const normalizedRequestedDept = normalizeDept(departmentCode);
    const normalizedProfileDepts = [
      normalizeDept(profile.departmentCode),
      normalizeDept(profile.department),
    ].filter(Boolean);

    // HODs can upload only for their own department.
    if (
      profile.role === "hod" &&
      (!normalizedRequestedDept || !normalizedProfileDepts.includes(normalizedRequestedDept))
    ) {
      return res.status(403).json({
        error: "HODs can upload notes only for their own department",
      });
    }

    // Faculty uploads are restricted to their assigned department.
    if (
      profile.role === "faculty" &&
      (!normalizedRequestedDept || !normalizedProfileDepts.includes(normalizedRequestedDept))
    ) {
      return res.status(403).json({
        error: "You can upload notes only for your department",
      });
    }

    const safeName = sanitizeFileName(fileName);

    if (!safeName) {
      return res.status(400).json({ error: "Invalid file name" });
    }

    // The bucket itself must enforce the 50 MB maximum.
    // A size supplied by the browser is not trusted.
    const path = `${uid}/${randomUUID()}-${safeName}`;

    const { data, error } = await supabaseAdmin.storage
      .from(BUCKET)
      .createSignedUploadUrl(path, { upsert: false });

    if (error || !data) {
      console.error("Supabase signed upload error:", error?.message);
      return res.status(500).json({ error: "Could not prepare file upload" });
    }

    return res.status(200).json({
      path: data.path,
      token: data.token,
    });
  } catch (error) {
    if (error instanceof HttpAuthError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error("Upload URL error:", error);
    return res.status(401).json({ error: "Upload authorization failed" });
  }
}
