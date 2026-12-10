
import { supabase } from "../../lib/supabase";
import { auth } from "../../lib/firebase";
import type { MasterNote } from "../../types";

interface UploadOptions {
  file: File;
  departmentCode: string;
}

interface UploadResult {
  path: string;
}

interface DownloadUrlResponse {
  signedUrl: string;
  fileName?: string;
}

export async function uploadAcademicFile({
  file,
  departmentCode,
}: UploadOptions): Promise<UploadResult> {
  const user = auth.currentUser;

  if (!user) {
    throw new Error("Please log in before uploading.");
  }

  const allowedTypes = [
    "application/pdf",
    "image/jpeg",
    "image/png",
  ];

  if (!allowedTypes.includes(file.type)) {
    throw new Error("Only PDF, JPG and PNG files are supported.");
  }

  if (file.size > 50 * 1024 * 1024) {
    throw new Error("File size must not exceed 50 MB.");
  }

  // Get a fresh Firebase ID token.
  const idToken = await user.getIdToken();

  // Ask our server to authorize this upload.
  const response = await fetch("/api/storage/upload-url", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      fileName: file.name,
      contentType: file.type,
      departmentCode,
    }),
  });

  const result = await response.json();

  if (!response.ok) {
    throw new Error(result.error || "Upload authorization failed.");
  }

  // Upload using the temporary signed token.
  const { error } = await supabase.storage
    .from("academic-notes")
    .uploadToSignedUrl(result.path, result.token, file, {
      contentType: file.type,
      upsert: false,
    });

  if (error) {
    throw new Error(`Upload failed: ${error.message}`);
  }

  return {
    path: result.path,
  };
}

/**
 * Requests a short-lived signed download URL from the protected API for a
 * note stored in the private Supabase bucket.
 */
export async function getAcademicDownloadUrl(
  noteId: string
): Promise<DownloadUrlResponse> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error("Please log in before downloading documents.");
  }

  const idToken = await user.getIdToken();
  const response = await fetch("/api/storage/download-url", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ noteId }),
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result?.signedUrl) {
    throw new Error(result?.error || "Failed to generate secure download link.");
  }

  return {
    signedUrl: result.signedUrl,
    fileName: result.fileName,
  };
}

/**
 * Opens or downloads an academic note document.
 * Uses the protected signed-URL endpoint for Supabase-backed notes and
 * preserves backward compatibility for legacy external / Firebase URLs.
 */
export async function openAcademicDocument(
  note: Pick<MasterNote, "id" | "storagePath" | "fileUrl" | "fileName">
): Promise<void> {
  const storagePath = note.storagePath?.trim();

  let targetUrl = "";
  if (storagePath) {
    const { signedUrl } = await getAcademicDownloadUrl(note.id);
    targetUrl = signedUrl;
  } else if (
    note.fileUrl &&
    /^https?:\/\//i.test(note.fileUrl.trim())
  ) {
    targetUrl = note.fileUrl.trim();
  } else {
    throw new Error("No document is available for this note.");
  }

  const opened = window.open(targetUrl, "_blank", "noopener,noreferrer");
  if (!opened) {
    const link = document.createElement("a");
    link.href = targetUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    if (note.fileName) {
      link.download = note.fileName;
    }
    document.body.appendChild(link);
    link.click();
    link.remove();
  }
}

/**
 * Best-effort cleanup of an unreferenced Supabase storage object (e.g. after
 * a failed Firestore save or after replacing a note's file).
 */
export async function cleanupUnusedAcademicFile(
  storagePath?: string
): Promise<void> {
  if (!storagePath?.trim()) return;
  const user = auth.currentUser;
  if (!user) return;

  try {
    const idToken = await user.getIdToken();
    await fetch("/api/storage/cleanup-object", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ storagePath: storagePath.trim() }),
    });
  } catch (err) {
    console.warn("[cleanupUnusedAcademicFile] Best-effort cleanup failed:", err);
  }
}
