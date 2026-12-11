import dotenv from "dotenv";

dotenv.config({ path: ".env.local" });

import express, { type NextFunction, type Request, type Response } from "express";
import understandDocumentHandler from "../api/ai/understand-document.ts";
import ocrChunksHandler from "../api/notes/ocr-chunks.ts";
import cleanupObjectHandler from "../api/storage/cleanup-object.ts";
import downloadUrlHandler from "../api/storage/download-url.ts";
import uploadUrlHandler from "../api/storage/upload-url.ts";
import syllabusPublishHandler from "../api/syllabus/publish.ts";

if (process.env.NODE_ENV === "production" || process.env.VERCEL === "1") {
  throw new Error("server/dev-api.ts must never run in production.");
}

const app = express();
const PORT = Number(process.env.DEV_API_PORT) || 3001;
const HOST = "127.0.0.1";

app.use(express.json({ limit: "5mb" }));

function adaptVercelHandler(
  handler: (req: any, res: any) => Promise<any> | any
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res)).catch(next);
  };
}

app.all("/api/ai/understand-document", adaptVercelHandler(understandDocumentHandler));
app.all("/api/notes/ocr-chunks", adaptVercelHandler(ocrChunksHandler));
app.all("/api/storage/upload-url", adaptVercelHandler(uploadUrlHandler));
app.all("/api/storage/download-url", adaptVercelHandler(downloadUrlHandler));
app.all("/api/storage/cleanup-object", adaptVercelHandler(cleanupObjectHandler));
app.all("/api/syllabus/publish", adaptVercelHandler(syllabusPublishHandler));

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[dev-api] Unhandled route error:", err?.message || "Unknown error");
  if (!res.headersSent) {
    res.status(500).json({ error: "Internal development API error" });
  }
});

app.listen(PORT, HOST, () => {
  console.log(`[dev-api] Local API runner listening at http://${HOST}:${PORT}`);
});
