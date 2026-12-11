import type { VercelRequest, VercelResponse } from "@vercel/node";
import { HttpAuthError, verifyAcademicUser, type AuthenticatedAcademicUser } from "../_lib/authProfile.ts";
import { adminDb } from "../_lib/firebaseAdmin.ts";

const STALE_PROCESSING_MS = 10 * 60 * 1000;
const BATCH_LIMIT = 400;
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

function isNoteAuthor(user: AuthenticatedAcademicUser, note: Record<string, any>): boolean {
  return (
    note.uploadedBy === user.uid ||
    (Boolean(user.profile?.id) && note.uploadedBy === user.profile.id) ||
    (Boolean(user.profileDocId) && note.uploadedBy === user.profileDocId)
  );
}

function sameDepartment(user: AuthenticatedAcademicUser, note: Record<string, any>): boolean {
  const userDepts = [
    normalizeText(user.profile?.departmentCode),
    normalizeText(user.profile?.department),
  ].filter(Boolean);

  const noteDepts = [
    normalizeText(note.departmentCode),
    normalizeText(note.department),
  ].filter(Boolean);

  return userDepts.some((d) => noteDepts.includes(d));
}

function canReadNote(user: AuthenticatedAcademicUser, note: Record<string, any>): boolean {
  if (!ALLOWED_READ_ROLES.has(user.profile?.role)) return false;
  if (user.profile.role === "admin") return true;
  if (note.visibility !== "department_only") return true;
  return isNoteAuthor(user, note) || sameDepartment(user, note);
}

function canModifyNote(user: AuthenticatedAcademicUser, note: Record<string, any>): boolean {
  const role = user.profile?.role;
  if (role === "admin") return true;
  if (role === "hod") return sameDepartment(user, note);
  if (role === "faculty") return isNoteAuthor(user, note);
  return false;
}

async function deleteDocRefsInBatches(
  refs: FirebaseFirestore.DocumentReference[]
): Promise<void> {
  for (let i = 0; i < refs.length; i += BATCH_LIMIT) {
    const slice = refs.slice(i, i + BATCH_LIMIT);
    const batch = adminDb.batch();
    for (const ref of slice) {
      batch.delete(ref);
    }
    await batch.commit();
  }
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
    const user = await verifyAcademicUser(req);
    const { action, noteId } = req.body ?? {};

    if (typeof noteId !== "string" || !noteId.trim()) {
      return res.status(400).json({ error: "Valid noteId is required" });
    }

    const noteRef = adminDb.collection("notes").doc(noteId.trim());
    const chunksCol = noteRef.collection("chunks");

    // Allow delete_all even if note doc was already deleted optimistically
    if (action === "delete_all") {
      const noteSnap = await noteRef.get();
      if (noteSnap.exists) {
        const note = noteSnap.data() || {};
        if (!canModifyNote(user, note)) {
          return res.status(403).json({ error: "Permission denied" });
        }
      } else if (!["admin", "hod", "faculty"].includes(user.profile?.role)) {
        return res.status(403).json({ error: "Permission denied" });
      }

      const snap = await chunksCol.get();
      if (!snap.empty) {
        await deleteDocRefsInBatches(snap.docs.map((d) => d.ref));
      }
      return res.status(200).json({ deletedCount: snap.size });
    }

    const noteSnap = await noteRef.get();
    if (!noteSnap.exists) {
      return res.status(404).json({ error: "Note not found" });
    }
    const note = noteSnap.data() || {};

    if (action === "list") {
      if (!canReadNote(user, note)) {
        return res.status(403).json({ error: "Permission denied" });
      }
      const activeCommittedRunId = typeof note.ocrRunId === "string" ? note.ocrRunId : "";
      const snap = await chunksCol.orderBy("chunkIndex", "asc").get();
      const chunks = snap.docs
        .map((d) => d.data())
        .filter((c) => !activeCommittedRunId || !c.ocrRunId || c.ocrRunId === activeCommittedRunId);
      return res.status(200).json({ chunks });
    }

    if (!canModifyNote(user, note)) {
      return res.status(403).json({ error: "You do not have permission to run OCR on this note" });
    }

    const { ocrRunId } = req.body ?? {};
    if (typeof ocrRunId !== "string" || !ocrRunId.trim()) {
      return res.status(400).json({ error: "Valid ocrRunId is required" });
    }
    const runId = ocrRunId.trim();

    if (action === "start") {
      const startedAtMs = note.ocrStartedAt ? Date.parse(note.ocrStartedAt) : 0;
      const isProcessing = note.ocrStatus === "processing";
      const isFresh = startedAtMs > 0 && Date.now() - startedAtMs < STALE_PROCESSING_MS;

      if (isProcessing && isFresh && note.activeOcrRunId && note.activeOcrRunId !== runId) {
        return res.status(409).json({ error: "OCR is already running for this note" });
      }

      // Clean up any abandoned staging chunks from prior failed/crashed runs
      // while preserving chunks belonging to the last committed note.ocrRunId.
      const committedRunId = typeof note.ocrRunId === "string" ? note.ocrRunId : "";
      const existingSnap = await chunksCol.get();
      const staleRefs = existingSnap.docs
        .filter((d) => {
          const cRunId = d.data()?.ocrRunId;
          return cRunId && cRunId !== committedRunId && cRunId !== runId;
        })
        .map((d) => d.ref);

      if (staleRefs.length > 0) {
        await deleteDocRefsInBatches(staleRefs);
      }

      await noteRef.set(
        {
          ocrStatus: "processing",
          activeOcrRunId: runId,
          ocrStartedAt: new Date().toISOString(),
          ocrError: "",
        },
        { merge: true }
      );

      return res.status(200).json({ started: true, ocrRunId: runId });
    }

    if (action === "append_batch") {
      if (note.activeOcrRunId && note.activeOcrRunId !== runId) {
        return res.status(409).json({ error: "This OCR run was superseded by a newer run" });
      }

      const incomingChunks = Array.isArray(req.body?.chunks) ? req.body.chunks : null;
      if (!incomingChunks) {
        return res.status(400).json({ error: "chunks array is required" });
      }

      const nowIso = new Date().toISOString();
      for (let i = 0; i < incomingChunks.length; i += BATCH_LIMIT) {
        const slice = incomingChunks.slice(i, i + BATCH_LIMIT);
        const batch = adminDb.batch();
        for (const item of slice) {
          const chunkIndex = Number(item?.chunkIndex);
          const pageNumber = Number(item?.pageNumber);
          const text = typeof item?.text === "string" ? item.text.slice(0, 2000) : "";
          const extractionMethod =
            item?.extractionMethod === "pdf_text" ? "pdf_text" : "tesseract_ocr";

          if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || !Number.isInteger(pageNumber) || pageNumber < 1 || !text.trim()) {
            continue;
          }

          const chunkId = `${runId}-c${String(chunkIndex).padStart(6, "0")}`;
          const docRef = chunksCol.doc(chunkId);
          batch.set(
            docRef,
            {
              id: chunkId,
              noteId: noteId.trim(),
              ocrRunId: runId,
              chunkIndex,
              pageNumber,
              extractionMethod,
              text,
              charCount: text.length,
              createdAt: nowIso,
            },
            { merge: true }
          );
        }
        await batch.commit();
      }

      return res.status(200).json({ savedCount: incomingChunks.length });
    }

    if (action === "commit") {
      if (note.activeOcrRunId && note.activeOcrRunId !== runId) {
        return res.status(409).json({ error: "This OCR run was superseded by a newer run" });
      }

      const {
        ocrSourceType,
        ocrLanguage = "eng",
        ocrPageCount = 0,
        ocrChunkCount = 0,
        ocrSnippet = "",
      } = req.body ?? {};

      const nowIso = new Date().toISOString();
      await noteRef.set(
        {
          ocrStatus: "completed",
          ocrRunId: runId,
          activeOcrRunId: "",
          ocrStoragePath: typeof note.storagePath === "string" ? note.storagePath : "",
          ocrSourceType: ocrSourceType || "digital_pdf",
          ocrLanguage: typeof ocrLanguage === "string" ? ocrLanguage : "eng",
          ocrPageCount: Number(ocrPageCount) || 0,
          ocrChunkCount: Number(ocrChunkCount) || 0,
          ocrProcessedAt: nowIso,
          ocrError: "",
          ocrSnippet: typeof ocrSnippet === "string" ? ocrSnippet.slice(0, 1000) : "",
        },
        { merge: true }
      );

      // Delete chunks from previous runs now that the new run is safely committed.
      const allSnap = await chunksCol.get();
      const oldRefs = allSnap.docs
        .filter((d) => d.data()?.ocrRunId !== runId)
        .map((d) => d.ref);

      if (oldRefs.length > 0) {
        await deleteDocRefsInBatches(oldRefs);
      }

      return res.status(200).json({ committed: true, ocrRunId: runId, cleanedUp: oldRefs.length });
    }

    if (action === "abort") {
      const errorMessage =
        typeof req.body?.errorMessage === "string" ? req.body.errorMessage.slice(0, 500) : "";
      const committedRunId = typeof note.ocrRunId === "string" ? note.ocrRunId : "";

      // Delete staging chunks for this aborted run only (never delete committedRunId).
      if (runId !== committedRunId) {
        const snap = await chunksCol.where("ocrRunId", "==", runId).get();
        if (!snap.empty) {
          await deleteDocRefsInBatches(snap.docs.map((d) => d.ref));
        }
      }

      if (!note.activeOcrRunId || note.activeOcrRunId === runId) {
        // Preserve previous completed OCR result if one exists.
        const restoredStatus = committedRunId ? "completed" : errorMessage ? "failed" : "idle";
        await noteRef.set(
          {
            ocrStatus: restoredStatus,
            activeOcrRunId: "",
            ocrError: errorMessage,
          },
          { merge: true }
        );
      }

      return res.status(200).json({ aborted: true });
    }

    return res.status(400).json({ error: "Unsupported OCR action" });
  } catch (error) {
    if (error instanceof HttpAuthError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error("OCR chunks API error:", error);
    return res.status(500).json({ error: "OCR chunk operation failed" });
  }
}
