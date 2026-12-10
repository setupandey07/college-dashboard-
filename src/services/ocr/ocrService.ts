import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { createWorker, type Worker as TesseractWorker } from 'tesseract.js';
import type { MasterNote } from '../../types';
import { getAcademicDownloadUrl } from '../storage/supabaseStorage';
import { callOcrChunksApi, invalidateNoteChunkCache } from '../firestore/noteChunks';

// Configure PDF.js worker using Vite's static asset URL import.
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export const ALLOWED_DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
] as const;
export const MAX_DOCUMENT_SIZE_BYTES = 50 * 1024 * 1024;

const DIGITAL_TEXT_MIN_CHARS = 40;
const CHUNK_SIZE = 1100;
const CHUNK_OVERLAP = 150;
const FLUSH_BATCH_THRESHOLD = 25;
const MAX_PDF_PAGES = 150;
const MAX_RENDER_DIMENSION = 2000;
const PDF_RENDER_SCALE = 1.5;

export interface OcrProgress {
  stage: 'preparing' | 'extracting' | 'saving' | 'committing';
  currentPage: number;
  totalPages: number;
  message: string;
}

export interface ExtractedPageResult {
  pageNumber: number;
  text: string;
  extractionMethod: 'pdf_text' | 'tesseract_ocr';
}

export interface DocumentExtractionSummary {
  sourceType: 'image' | 'digital_pdf' | 'scanned_pdf' | 'mixed_pdf';
  totalPages: number;
  processedPages: number;
  truncated: boolean;
}

export interface ExtractDocumentPagesOptions {
  blob: Blob;
  mimeType: string;
  language?: string;
  maxPages?: number;
  signal?: AbortSignal;
  onPageExtracted: (page: ExtractedPageResult) => Promise<void> | void;
  onProgress?: (progress: OcrProgress) => void;
}

export interface RunNoteOcrOptions {
  note: MasterNote;
  file?: File | null;
  language?: string;
  signal?: AbortSignal;
  onProgress?: (progress: OcrProgress) => void;
}

interface PendingChunk {
  chunkIndex: number;
  pageNumber: number;
  extractionMethod: 'pdf_text' | 'tesseract_ocr';
  text: string;
}

function createAbortError(): Error {
  const err = new Error('OCR cancelled by user.');
  err.name = 'AbortError';
  return err;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function splitTextIntoChunks(
  rawText: string,
  pageNumber: number,
  extractionMethod: 'pdf_text' | 'tesseract_ocr',
  startIndex: number
): PendingChunk[] {
  const normalized = rawText.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  const chunks: PendingChunk[] = [];
  let offset = 0;
  let chunkIndex = startIndex;

  while (offset < normalized.length) {
    const end = Math.min(normalized.length, offset + CHUNK_SIZE);
    const slice = normalized.slice(offset, end).trim();
    if (slice) {
      chunks.push({
        chunkIndex,
        pageNumber,
        extractionMethod,
        text: slice,
      });
      chunkIndex += 1;
    }
    if (end >= normalized.length) break;
    offset = Math.max(offset + 1, end - CHUNK_OVERLAP);
  }

  return chunks;
}

async function renderPdfPageToBlob(page: any): Promise<Blob> {
  const baseViewport = page.getViewport({ scale: 1 });
  const maxBaseDim = Math.max(baseViewport.width, baseViewport.height) || 1;
  const cappedScale = Math.min(PDF_RENDER_SCALE, MAX_RENDER_DIMENSION / maxBaseDim);
  const viewport = page.getViewport({ scale: Math.max(0.5, cappedScale) });

  const width = Math.max(1, Math.floor(viewport.width));
  const height = Math.max(1, Math.floor(viewport.height));

  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize OffscreenCanvas 2D context.');
    await page.render({ canvasContext: ctx as any, viewport }).promise;
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    canvas.width = 0;
    canvas.height = 0;
    return blob;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not initialize Canvas 2D context.');
  await page.render({ canvasContext: ctx, viewport }).promise;

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode PDF page image.'))),
      'image/png'
    );
  });
  canvas.width = 0;
  canvas.height = 0;
  return blob;
}

async function resolveFileBlob(note: MasterNote, file?: File | null): Promise<{ blob: Blob; mimeType: string }> {
  if (file) {
    return { blob: file, mimeType: file.type };
  }

  if (note.storagePath?.trim()) {
    const { signedUrl } = await getAcademicDownloadUrl(note.id);
    const res = await fetch(signedUrl);
    if (!res.ok) {
      throw new Error('Could not fetch document for OCR.');
    }
    const blob = await res.blob();
    const mimeType = note.fileType || blob.type || (note.fileName?.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/png');
    return { blob, mimeType };
  }

  throw new Error('Only private Supabase-stored PDF, JPG, and PNG documents support OCR.');
}

/**
 * Reusable browser Web Worker extraction for JPG, PNG, Digital PDFs,
 * Scanned PDFs, and Hybrid PDFs. Streams each page via `onPageExtracted`
 * to keep memory bounded on large multi-page documents.
 */
export async function extractDocumentPages({
  blob,
  mimeType,
  language = 'eng',
  maxPages = MAX_PDF_PAGES,
  signal,
  onPageExtracted,
  onProgress,
}: ExtractDocumentPagesOptions): Promise<DocumentExtractionSummary> {
  let tesseractWorker: TesseractWorker | null = null;
  let pdfDoc: any = null;

  const getTesseractWorker = async (): Promise<TesseractWorker> => {
    if (!tesseractWorker) {
      tesseractWorker = await createWorker(language);
    }
    return tesseractWorker;
  };

  try {
    throwIfAborted(signal);

    if (mimeType === 'image/jpeg' || mimeType === 'image/png') {
      onProgress?.({
        stage: 'extracting',
        currentPage: 1,
        totalPages: 1,
        message: 'Running OCR on image...',
      });

      const worker = await getTesseractWorker();
      throwIfAborted(signal);
      const { data } = await worker.recognize(blob);
      throwIfAborted(signal);

      const text = (data?.text || '').trim();
      await onPageExtracted({
        pageNumber: 1,
        text,
        extractionMethod: 'tesseract_ocr',
      });

      return {
        sourceType: 'image',
        totalPages: 1,
        processedPages: 1,
        truncated: false,
      };
    }

    if (mimeType === 'application/pdf') {
      const arrayBuffer = await blob.arrayBuffer();
      throwIfAborted(signal);

      const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
      pdfDoc = await loadingTask.promise;
      const rawTotalPages = pdfDoc.numPages || 0;
      const pagesToProcess = Math.min(rawTotalPages, maxPages);

      let digitalPages = 0;
      let scannedPages = 0;

      for (let pageNum = 1; pageNum <= pagesToProcess; pageNum += 1) {
        throwIfAborted(signal);
        onProgress?.({
          stage: 'extracting',
          currentPage: pageNum,
          totalPages: pagesToProcess,
          message: `Processing page ${pageNum} of ${pagesToProcess}...`,
        });

        const page = await pdfDoc.getPage(pageNum);
        try {
          const textContent = await page.getTextContent();
          const embeddedText = (textContent.items || [])
            .map((item: any) => (typeof item?.str === 'string' ? item.str : ''))
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();

          let pageText = embeddedText;
          let method: 'pdf_text' | 'tesseract_ocr' = 'pdf_text';

          if (embeddedText.replace(/\s+/g, '').length >= DIGITAL_TEXT_MIN_CHARS) {
            digitalPages += 1;
          } else {
            scannedPages += 1;
            method = 'tesseract_ocr';
            onProgress?.({
              stage: 'extracting',
              currentPage: pageNum,
              totalPages: pagesToProcess,
              message: `Running OCR on scanned page ${pageNum} of ${pagesToProcess}...`,
            });
            const pageBlob = await renderPdfPageToBlob(page);
            throwIfAborted(signal);
            const worker = await getTesseractWorker();
            throwIfAborted(signal);
            const { data } = await worker.recognize(pageBlob);
            pageText = (data?.text || '').replace(/\s+/g, ' ').trim();
          }

          await onPageExtracted({
            pageNumber: pageNum,
            text: pageText,
            extractionMethod: method,
          });
        } finally {
          if (typeof page.cleanup === 'function') {
            page.cleanup();
          }
        }
      }

      const sourceType =
        scannedPages > 0 && digitalPages > 0
          ? 'mixed_pdf'
          : scannedPages > 0
            ? 'scanned_pdf'
            : 'digital_pdf';

      return {
        sourceType,
        totalPages: rawTotalPages,
        processedPages: pagesToProcess,
        truncated: rawTotalPages > pagesToProcess,
      };
    }

    throw new Error(`Unsupported file type for extraction: ${mimeType || 'unknown'}`);
  } finally {
    const activeWorker = tesseractWorker as TesseractWorker | null;
    if (activeWorker) {
      try {
        await activeWorker.terminate();
      } catch {
        // Ignore termination errors on teardown
      }
    }
    if (pdfDoc && typeof pdfDoc.destroy === 'function') {
      try {
        await pdfDoc.destroy();
      } catch {
        // Ignore PDF destroy errors on teardown
      }
    }
  }
}

export async function runNoteOcr({
  note,
  file,
  language = 'eng',
  signal,
  onProgress,
}: RunNoteOcrOptions): Promise<void> {
  const ocrRunId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  let runStarted = false;

  try {
    throwIfAborted(signal);
    onProgress?.({
      stage: 'preparing',
      currentPage: 0,
      totalPages: 0,
      message: 'Starting OCR job...',
    });

    await callOcrChunksApi({
      action: 'start',
      noteId: note.id,
      ocrRunId,
    });
    runStarted = true;

    throwIfAborted(signal);
    const { blob, mimeType } = await resolveFileBlob(note, file);
    throwIfAborted(signal);

    let nextChunkIndex = 0;
    let totalChunksWritten = 0;
    let snippet = '';
    let pendingChunks: PendingChunk[] = [];
    let knownTotalPages = 1;

    const flushPendingChunks = async () => {
      if (pendingChunks.length === 0) return;
      const batch = pendingChunks;
      pendingChunks = [];
      onProgress?.({
        stage: 'saving',
        currentPage: batch[batch.length - 1]?.pageNumber || 1,
        totalPages: knownTotalPages,
        message: `Saving extracted text (${totalChunksWritten + batch.length} chunks)...`,
      });
      await callOcrChunksApi({
        action: 'append_batch',
        noteId: note.id,
        ocrRunId,
        chunks: batch,
      });
      totalChunksWritten += batch.length;
    };

    const summary = await extractDocumentPages({
      blob,
      mimeType,
      language,
      signal,
      onProgress: (prog) => {
        if (prog.totalPages > 0) knownTotalPages = prog.totalPages;
        onProgress?.(prog);
      },
      onPageExtracted: async ({ pageNumber, text, extractionMethod }) => {
        const normalized = text.replace(/\s+/g, ' ').trim();
        if (normalized && snippet.length < 900) {
          snippet = `${snippet}${snippet ? ' ' : ''}${normalized}`.slice(0, 900);
        }

        const pageChunks = splitTextIntoChunks(normalized, pageNumber, extractionMethod, nextChunkIndex);
        nextChunkIndex += pageChunks.length;
        pendingChunks.push(...pageChunks);

        if (pendingChunks.length >= FLUSH_BATCH_THRESHOLD) {
          await flushPendingChunks();
        }
      },
    });

    await flushPendingChunks();

    throwIfAborted(signal);
    onProgress?.({
      stage: 'committing',
      currentPage: summary.processedPages,
      totalPages: summary.processedPages,
      message: 'Finalizing searchable index...',
    });

    await callOcrChunksApi({
      action: 'commit',
      noteId: note.id,
      ocrRunId,
      ocrSourceType: summary.sourceType,
      ocrLanguage: language,
      ocrPageCount: summary.processedPages,
      ocrChunkCount: totalChunksWritten,
      ocrSnippet: snippet,
    });

    invalidateNoteChunkCache(note.id);
  } catch (err: any) {
    if (runStarted) {
      const isAbort = err?.name === 'AbortError' || signal?.aborted;
      try {
        await callOcrChunksApi({
          action: 'abort',
          noteId: note.id,
          ocrRunId,
          errorMessage: isAbort ? '' : err?.message || 'OCR processing failed.',
        });
      } catch (abortErr) {
        console.warn('[runNoteOcr] Cleanup abort failed:', abortErr);
      }
    }
    throw err;
  }
}
