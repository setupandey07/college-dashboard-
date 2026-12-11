import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { createWorker, OEM, PSM, type Worker as TesseractWorker } from 'tesseract.js';
import type { MasterNote } from '../../types';
import { getAcademicDownloadUrl } from '../storage/supabaseStorage';
import { callOcrChunksApi, invalidateNoteChunkCache } from '../firestore/noteChunks';
import { preprocessImageForOcr } from './imagePreprocessing';
import {
  assessTextQuality,
  isCorruptedChunk,
  normalizeExtractedText,
} from './textNormalization';

// Configure PDF.js worker using Vite's static asset URL import.
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export const ALLOWED_DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
] as const;
export const MAX_DOCUMENT_SIZE_BYTES = 50 * 1024 * 1024;

const CHUNK_SIZE = 1100;
const CHUNK_OVERLAP = 150;
const FLUSH_BATCH_THRESHOLD = 25;
const MAX_PDF_PAGES = 150;
const MAX_RENDER_DIMENSION = 3600;
const PDF_RENDER_SCALE = 3.5; // ~252-300 DPI on standard Letter/A4 pages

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

function extractOcrErrorMessage(err: unknown): string {
  let raw = '';
  if (typeof err === 'string') {
    raw = err;
  } else if (err instanceof Error) {
    raw = err.message;
  } else if (err && typeof (err as { message?: unknown }).message === 'string') {
    raw = (err as { message: string }).message;
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return 'OCR processing failed.';
  }

  // Strip query strings from any URLs in error messages so signed tokens aren't persisted.
  return trimmed.replace(/(https?:\/\/[^\s?#]+)\?[^\s#]*/gi, '$1?[redacted]').slice(0, 500);
}

export function splitTextIntoChunks(
  rawText: string,
  pageNumber: number,
  extractionMethod: 'pdf_text' | 'tesseract_ocr',
  startIndex: number
): PendingChunk[] {
  const normalized = normalizeExtractedText(rawText);
  if (!normalized) return [];

  const chunks: PendingChunk[] = [];
  let offset = 0;
  let chunkIndex = startIndex;

  while (offset < normalized.length) {
    let end = Math.min(normalized.length, offset + CHUNK_SIZE);

    // Prefer breaking cleanly on paragraph, line, or word boundaries.
    if (end < normalized.length) {
      const windowSlice = normalized.slice(offset, end);
      const minBreak = Math.floor(CHUNK_SIZE * 0.55);
      const paraBreak = windowSlice.lastIndexOf('\n\n');
      const lineBreak = windowSlice.lastIndexOf('\n');
      const spaceBreak = windowSlice.lastIndexOf(' ');

      if (paraBreak >= minBreak) {
        end = offset + paraBreak;
      } else if (lineBreak >= minBreak) {
        end = offset + lineBreak;
      } else if (spaceBreak >= minBreak) {
        end = offset + spaceBreak;
      }
    }

    const slice = normalized.slice(offset, end).trim();
    if (slice && !isCorruptedChunk(slice)) {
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
    // Advance to the next word/line start so overlap doesn't start mid-word
    while (offset < normalized.length && normalized[offset] === ' ') {
      offset += 1;
    }
  }

  return chunks;
}

interface PdfTextItemBox {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

function formatLineItems(items: PdfTextItemBox[]): string {
  if (items.length === 0) return '';
  const sorted = [...items].sort((a, b) => a.x - b.x);
  let line = '';
  let prevEndX = sorted[0].x;
  let prevHeight = sorted[0].height || 10;

  for (let i = 0; i < sorted.length; i += 1) {
    const item = sorted[i];
    const text = item.str;
    if (!text) continue;

    if (i === 0) {
      line += text;
      prevEndX = item.x + item.width;
      prevHeight = item.height || prevHeight;
      continue;
    }

    const gap = item.x - prevEndX;
    const charApprox = Math.max(3, (item.height || prevHeight) * 0.45);
    if (gap > charApprox * 4.5 && !line.endsWith(' ')) {
      // Wide horizontal gap (table cell or aligned column)
      line += ' | ';
    } else if (gap > charApprox * 0.35 && !line.endsWith(' ') && !text.startsWith(' ')) {
      line += ' ';
    }
    line += text;
    prevEndX = Math.max(prevEndX, item.x + item.width);
    prevHeight = item.height || prevHeight;
  }

  return line.trim();
}

function buildLinesFromItems(items: PdfTextItemBox[]): string {
  if (items.length === 0) return '';

  const ySorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; height: number; items: PdfTextItemBox[] }[] = [];

  for (const item of ySorted) {
    const last = lines[lines.length - 1];
    const tol = Math.max(3, (item.height || 10) * 0.45);
    if (last && Math.abs(last.y - item.y) <= tol) {
      last.items.push(item);
    } else {
      lines.push({ y: item.y, height: item.height || 10, items: [item] });
    }
  }

  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const formatted = formatLineItems(lines[i].items);
    if (!formatted) continue;
    if (i > 0 && out.length > 0) {
      const yGap = lines[i - 1].y - lines[i].y;
      const lineH = Math.max(8, lines[i].height);
      if (yGap > lineH * 1.65) {
        out.push('');
      }
    }
    out.push(formatted);
  }

  return out.join('\n');
}

/**
 * Extracts PDF.js text with layout awareness: preserves line breaks, paragraph
 * gaps, table cell gaps, and detects two-column academic pages.
 */
async function extractPdfPageTextWithLayout(page: any): Promise<string> {
  const viewport = page.getViewport({ scale: 1 });
  const pageWidth = viewport.width || 600;
  const textContent = await page.getTextContent();

  const items: PdfTextItemBox[] = [];
  for (const raw of textContent.items || []) {
    if (typeof raw?.str !== 'string' || !raw.str.trim()) continue;
    const transform = Array.isArray(raw.transform) ? raw.transform : [1, 0, 0, 1, 0, 0];
    items.push({
      str: raw.str,
      x: Number(transform[4]) || 0,
      y: Number(transform[5]) || 0,
      width: Math.max(0, Number(raw.width) || 0),
      height: Math.abs(Number(raw.height) || Number(transform[0]) || 10),
    });
  }

  if (items.length === 0) return '';

  // Detect two-column layout: substantial items on both left (< 46% width) and
  // right (> 54% width) with very few items crossing the central gutter.
  const leftItems = items.filter((it) => it.x + it.width <= pageWidth * 0.48);
  const rightItems = items.filter((it) => it.x >= pageWidth * 0.52);
  const crossingItems = items.filter(
    (it) => it.x < pageWidth * 0.48 && it.x + it.width > pageWidth * 0.52
  );

  const isTwoColumn =
    leftItems.length >= 12 &&
    rightItems.length >= 12 &&
    crossingItems.length <= Math.max(3, items.length * 0.06);

  if (isTwoColumn) {
    const leftText = buildLinesFromItems(leftItems);
    const rightText = buildLinesFromItems(rightItems);
    const headerOrFooter = buildLinesFromItems(crossingItems);
    return [headerOrFooter, leftText, rightText].filter(Boolean).join('\n\n');
  }

  return buildLinesFromItems(items);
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
      const worker = await createWorker(language, OEM.LSTM_ONLY, {
        workerBlobURL: false,
        workerPath: '/tesseract/worker.min.js',
        corePath: '/tesseract/core',
        langPath: '/tesseract/lang',
      });
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.AUTO,
        preserve_interword_spaces: '1',
        user_defined_dpi: '300',
      });
      tesseractWorker = worker;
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
        message: 'Preprocessing & running OCR on image...',
      });

      const preprocessed = await preprocessImageForOcr(blob);
      throwIfAborted(signal);
      const worker = await getTesseractWorker();
      throwIfAborted(signal);
      const { data } = await worker.recognize(preprocessed);
      throwIfAborted(signal);

      const text = normalizeExtractedText(data?.text || '');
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
          const rawEmbedded = await extractPdfPageTextWithLayout(page);
          const quality = assessTextQuality(rawEmbedded);

          let pageText = '';
          let method: 'pdf_text' | 'tesseract_ocr' = 'pdf_text';

          if (quality.usable) {
            digitalPages += 1;
            pageText = normalizeExtractedText(rawEmbedded);
          } else {
            scannedPages += 1;
            method = 'tesseract_ocr';
            onProgress?.({
              stage: 'extracting',
              currentPage: pageNum,
              totalPages: pagesToProcess,
              message: `Running high-res OCR on page ${pageNum} of ${pagesToProcess}...`,
            });
            const pageBlob = await renderPdfPageToBlob(page);
            throwIfAborted(signal);
            const preprocessed = await preprocessImageForOcr(pageBlob);
            throwIfAborted(signal);
            const worker = await getTesseractWorker();
            throwIfAborted(signal);
            const { data } = await worker.recognize(preprocessed);
            pageText = normalizeExtractedText(data?.text || '');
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
        const normalized = normalizeExtractedText(text);
        if (normalized && snippet.length < 900) {
          snippet = `${snippet}${snippet ? '\n' : ''}${normalized}`.slice(0, 900);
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
    const isAbort = err?.name === 'AbortError' || signal?.aborted;
    const errorMessage = isAbort ? '' : extractOcrErrorMessage(err);
    if (runStarted) {
      try {
        await callOcrChunksApi({
          action: 'abort',
          noteId: note.id,
          ocrRunId,
          errorMessage,
        });
      } catch (abortErr) {
        console.warn('[runNoteOcr] Cleanup abort failed:', abortErr);
      }
    }
    if (!isAbort && typeof err === 'string') {
      throw new Error(errorMessage);
    }
    throw err;
  }
}
