import { auth } from '../../lib/firebase';
import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  MAX_DOCUMENT_SIZE_BYTES,
  extractDocumentPages,
  type DocumentExtractionSummary,
  type ExtractedPageResult,
} from '../ocr/ocrService';

export type DocumentProcessingState =
  | 'pending'
  | 'uploading'
  | 'extracting'
  | 'understanding'
  | 'validating'
  | 'review_required'
  | 'approved'
  | 'failed';

export type DocumentTargetType = 'auto' | 'timetable' | 'syllabus';
export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface DocumentContextHint {
  departmentCode?: string;
  semester?: number;
  academicYear?: string;
  sectionName?: string;
  subjectName?: string;
  subjectCode?: string;
}

export interface ExtractedTimetableEntry {
  department?: string;
  semester?: number;
  academicYear?: string;
  section?: string;
  day: string;
  startTime: string;
  endTime: string;
  subjectName: string;
  subjectCode: string;
  facultyName: string;
  room: string;
  type: 'theory' | 'lab' | 'integrated' | 'break';
  sourcePage: number;
  confidence: ConfidenceLevel;
  uncertainFields: string[];
}

export interface ExtractedTimetableOutput {
  department?: string;
  semester?: number;
  academicYear?: string;
  entries: ExtractedTimetableEntry[];
}

export interface ExtractedSyllabusTopic {
  topicName: string;
  subtopics: string[];
  description?: string;
  hours?: number;
  sourcePage: number;
  confidence: ConfidenceLevel;
  uncertainFields: string[];
}

export interface ExtractedSyllabusUnit {
  unitNumber: number;
  unitName: string;
  description?: string;
  plannedHours?: number;
  sourcePage: number;
  confidence: ConfidenceLevel;
  uncertainFields: string[];
  topics: ExtractedSyllabusTopic[];
}

export interface ExtractedSyllabusOutput {
  subjectName?: string;
  subjectCode?: string;
  units: ExtractedSyllabusUnit[];
}

export interface StructuredValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  uncertainCount: number;
}

export interface DocumentProgressUpdate {
  state: DocumentProcessingState;
  message: string;
  currentPage?: number;
  totalPages?: number;
  batchIndex?: number;
  totalBatches?: number;
}

export interface DocumentIntelligenceResult {
  state: 'review_required' | 'failed';
  documentType: 'timetable' | 'syllabus' | 'unknown';
  confidence: ConfidenceLevel;
  extractionSummary?: DocumentExtractionSummary;
  extractedPages: ExtractedPageResult[];
  timetable: ExtractedTimetableOutput | null;
  syllabus: ExtractedSyllabusOutput | null;
  validation: StructuredValidationResult;
  warnings: string[];
  error?: string;
}

const PAGES_PER_AI_BATCH = 5;
const MAX_CHARS_PER_AI_BATCH = 38000;
const AI_REQUEST_TIMEOUT_MS = 30000;
const MAX_AI_ATTEMPTS = 3;
const BASE_RETRY_DELAY_MS = 1000;
const MAX_RETRY_DELAY_MS = 10000;
const MAX_RETRY_AFTER_MS = 15000;
const RETRYABLE_HTTP_STATUSES = new Set([429, 503]);

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.round(seconds * 1000));
  }
  const targetMs = Date.parse(trimmed);
  if (!Number.isNaN(targetMs)) {
    const diff = targetMs - Date.now();
    return diff > 0 ? Math.min(MAX_RETRY_AFTER_MS, diff) : 0;
  }
  return null;
}

function computeRetryDelayMs(attempt: number, retryAfterHeader: string | null): number {
  const fromHeader = parseRetryAfterMs(retryAfterHeader);
  if (fromHeader !== null) return fromHeader;
  const exp = BASE_RETRY_DELAY_MS * Math.pow(2, attempt - 1);
  const jitter = Math.floor(Math.random() * 500);
  return Math.min(MAX_RETRY_DELAY_MS, exp + jitter);
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function createAbortError(message = 'Processing cancelled by user.'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

export function validateInputDocument(file: File): void {
  if (!ALLOWED_DOCUMENT_MIME_TYPES.includes(file.type as any)) {
    throw new Error('Only PDF, JPG, JPEG, and PNG documents are supported.');
  }
  if (file.size > MAX_DOCUMENT_SIZE_BYTES) {
    throw new Error('File size must not exceed 50 MB.');
  }
}

/**
 * Step 1: Extracts text page-by-page using the shared browser Web Worker OCR engine.
 */
export async function extractDocumentText(options: {
  file: File;
  language?: string;
  maxPages?: number;
  signal?: AbortSignal;
  onProgress?: (update: DocumentProgressUpdate) => void;
}): Promise<{
  pages: ExtractedPageResult[];
  summary: DocumentExtractionSummary;
}> {
  const { file, language = 'eng', maxPages, signal, onProgress } = options;
  validateInputDocument(file);

  const pages: ExtractedPageResult[] = [];
  const summary = await extractDocumentPages({
    blob: file,
    mimeType: file.type,
    language,
    maxPages,
    signal,
    onProgress: (ocrProg) => {
      onProgress?.({
        state: 'extracting',
        message: ocrProg.message,
        currentPage: ocrProg.currentPage,
        totalPages: ocrProg.totalPages,
      });
    },
    onPageExtracted: (page) => {
      if (page.text.trim()) {
        pages.push(page);
      }
    },
  });

  return { pages, summary };
}

/**
 * Step 2: Lightweight client-side heuristic identification (useful before/alongside AI).
 */
export function identifyDocumentType(
  pages: ExtractedPageResult[]
): 'timetable' | 'syllabus' | 'unknown' {
  const sample = pages
    .slice(0, 3)
    .map((p) => p.text.toLowerCase())
    .join(' ');

  const timetableHits = [
    /\b(monday|tuesday|wednesday|thursday|friday|saturday)\b/,
    /\b(period|slot|lunch|break|room|time\s*table|timetable)\b/,
    /\b\d{1,2}[:.]\d{2}\s*(am|pm|-|to)\b/,
  ].filter((re) => re.test(sample)).length;

  const syllabusHits = [
    /\b(unit\s*[i1v]|module\s*[i1v]|syllabus|course\s*objectives?|course\s*outcomes?)\b/,
    /\b(text\s*books?|reference\s*books?|hours|topics)\b/,
  ].filter((re) => re.test(sample)).length;

  if (timetableHits >= 2 && timetableHits > syllabusHits) return 'timetable';
  if (syllabusHits >= 1 && syllabusHits >= timetableHits) return 'syllabus';
  return 'unknown';
}

function buildBoundedPageBatches(pages: ExtractedPageResult[]): ExtractedPageResult[][] {
  const batches: ExtractedPageResult[][] = [];
  let currentBatch: ExtractedPageResult[] = [];
  let currentChars = 0;

  for (const page of pages) {
    const trimmedText = page.text.slice(0, MAX_CHARS_PER_AI_BATCH);
    const pageEntry: ExtractedPageResult = {
      ...page,
      text: trimmedText,
    };

    if (
      currentBatch.length >= PAGES_PER_AI_BATCH ||
      (currentBatch.length > 0 && currentChars + trimmedText.length > MAX_CHARS_PER_AI_BATCH)
    ) {
      batches.push(currentBatch);
      currentBatch = [];
      currentChars = 0;
    }

    currentBatch.push(pageEntry);
    currentChars += trimmedText.length;
  }

  if (currentBatch.length > 0) {
    batches.push(currentBatch);
  }

  return batches;
}

async function callUnderstandDocumentApi(
  payload: {
    targetType: DocumentTargetType;
    pages: ExtractedPageResult[];
    context?: DocumentContextHint;
  },
  signal?: AbortSignal,
  onRetry?: (status: number, nextAttempt: number, maxAttempts: number, delayMs: number) => void
): Promise<any> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please log in before analyzing documents.');
  }

  const idToken = await user.getIdToken();

  const attemptRequest = async (): Promise<Response> => {
    const timeoutController = new AbortController();
    const onParentAbort = () => timeoutController.abort();
    signal?.addEventListener('abort', onParentAbort, { once: true });
    const timer = setTimeout(() => timeoutController.abort(), AI_REQUEST_TIMEOUT_MS);

    try {
      return await fetch('/api/ai/understand-document', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(payload),
        signal: timeoutController.signal,
      });
    } catch (err: any) {
      if (signal?.aborted) throw createAbortError();
      if (err?.name === 'AbortError') {
        throw new Error('AI analysis timed out. Please retry with fewer pages.');
      }
      throw err;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onParentAbort);
    }
  };

  let res: Response | null = null;
  for (let attempt = 1; attempt <= MAX_AI_ATTEMPTS; attempt += 1) {
    throwIfAborted(signal);
    res = await attemptRequest();

    if (!RETRYABLE_HTTP_STATUSES.has(res.status)) {
      break;
    }

    if (attempt < MAX_AI_ATTEMPTS) {
      const delayMs = computeRetryDelayMs(attempt, res.headers.get('Retry-After'));
      console.warn(
        `[DocumentIntelligence] Transient HTTP ${res.status} on attempt ${attempt}/${MAX_AI_ATTEMPTS}; retrying in ${delayMs}ms`
      );
      onRetry?.(res.status, attempt + 1, MAX_AI_ATTEMPTS, delayMs);
      await sleepWithAbort(delayMs, signal);
    } else {
      console.warn(
        `[DocumentIntelligence] Exhausted ${MAX_AI_ATTEMPTS} attempts with HTTP ${res.status}`
      );
    }
  }

  if (!res) {
    throw new Error('AI document understanding failed.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 503) {
      throw new Error(
        `Gemini AI is temporarily unavailable (HTTP 503) after ${MAX_AI_ATTEMPTS} attempts due to high demand. Your extracted text is preserved—please retry in a moment.`
      );
    }
    if (res.status === 429) {
      throw new Error(
        `Gemini AI rate limit reached (HTTP 429) after ${MAX_AI_ATTEMPTS} attempts. Please wait a moment and retry.`
      );
    }
    throw new Error(data?.error || `AI document understanding failed (HTTP ${res.status}).`);
  }

  return data;
}

/**
 * Step 3: Sends extracted pages in bounded batches to the protected backend AI route
 * and merges batch results cleanly.
 */
export async function understandDocument(options: {
  pages: ExtractedPageResult[];
  targetType: DocumentTargetType;
  context?: DocumentContextHint;
  signal?: AbortSignal;
  onProgress?: (update: DocumentProgressUpdate) => void;
}): Promise<{
  documentType: 'timetable' | 'syllabus' | 'unknown';
  confidence: ConfidenceLevel;
  warnings: string[];
  timetable: ExtractedTimetableOutput | null;
  syllabus: ExtractedSyllabusOutput | null;
}> {
  const { pages, targetType, context, signal, onProgress } = options;
  if (pages.length === 0) {
    throw new Error('No readable text could be extracted from the document.');
  }

  const batches = buildBoundedPageBatches(pages);
  const warnings: string[] = [];
  const timetableEntries: ExtractedTimetableEntry[] = [];
  const mergedUnitsMap = new Map<number, ExtractedSyllabusUnit>();

  let detectedType: 'timetable' | 'syllabus' | 'unknown' =
    targetType === 'auto' ? 'unknown' : targetType;
  let overallConfidence: ConfidenceLevel = 'high';
  let timetableMeta: Partial<ExtractedTimetableOutput> = {};
  let syllabusMeta: Partial<ExtractedSyllabusOutput> = {};

  for (let i = 0; i < batches.length; i += 1) {
    throwIfAborted(signal);
    onProgress?.({
      state: 'understanding',
      message:
        batches.length > 1
          ? `Analyzing document structure (batch ${i + 1} of ${batches.length})...`
          : 'Analyzing document structure with AI...',
      batchIndex: i + 1,
      totalBatches: batches.length,
    });

    const batchResult = await callUnderstandDocumentApi(
      {
        targetType,
        pages: batches[i],
        context,
      },
      signal,
      (status, nextAttempt, maxAttempts, delayMs) => {
        onProgress?.({
          state: 'understanding',
          message: `AI provider busy (HTTP ${status}). Retrying attempt ${nextAttempt}/${maxAttempts} in ${(delayMs / 1000).toFixed(1)}s...`,
          batchIndex: i + 1,
          totalBatches: batches.length,
        });
      }
    );

    if (detectedType === 'unknown' && batchResult.documentType !== 'unknown') {
      detectedType = batchResult.documentType;
    }

    if (batchResult.confidence === 'low') overallConfidence = 'low';
    else if (batchResult.confidence === 'medium' && overallConfidence === 'high') {
      overallConfidence = 'medium';
    }

    if (Array.isArray(batchResult.warnings)) {
      for (const w of batchResult.warnings) {
        if (w && !warnings.includes(w)) warnings.push(w);
      }
    }

    if (batchResult.timetable) {
      if (!timetableMeta.department && batchResult.timetable.department) {
        timetableMeta.department = batchResult.timetable.department;
      }
      if (!timetableMeta.semester && batchResult.timetable.semester) {
        timetableMeta.semester = batchResult.timetable.semester;
      }
      if (!timetableMeta.academicYear && batchResult.timetable.academicYear) {
        timetableMeta.academicYear = batchResult.timetable.academicYear;
      }
      if (Array.isArray(batchResult.timetable.entries)) {
        timetableEntries.push(...batchResult.timetable.entries);
      }
    }

    if (batchResult.syllabus) {
      if (!syllabusMeta.subjectName && batchResult.syllabus.subjectName) {
        syllabusMeta.subjectName = batchResult.syllabus.subjectName;
      }
      if (!syllabusMeta.subjectCode && batchResult.syllabus.subjectCode) {
        syllabusMeta.subjectCode = batchResult.syllabus.subjectCode;
      }
      if (Array.isArray(batchResult.syllabus.units)) {
        for (const unit of batchResult.syllabus.units as ExtractedSyllabusUnit[]) {
          const existing = mergedUnitsMap.get(unit.unitNumber);
          if (!existing) {
            mergedUnitsMap.set(unit.unitNumber, {
              ...unit,
              topics: [...(unit.topics || [])],
            });
          } else {
            // Merge topics from continuation pages into the same unit without duplicating.
            const seenNames = new Set(
              existing.topics.map((t) => t.topicName.trim().toLowerCase())
            );
            for (const topic of unit.topics || []) {
              const key = topic.topicName.trim().toLowerCase();
              if (key && !seenNames.has(key)) {
                seenNames.add(key);
                existing.topics.push(topic);
              }
            }
          }
        }
      }
    }
  }

  return {
    documentType: detectedType,
    confidence: overallConfidence,
    warnings,
    timetable:
      detectedType === 'timetable' || timetableEntries.length > 0
        ? {
            department: timetableMeta.department || context?.departmentCode,
            semester: timetableMeta.semester || context?.semester,
            academicYear: timetableMeta.academicYear || context?.academicYear,
            entries: timetableEntries,
          }
        : null,
    syllabus:
      detectedType === 'syllabus' || mergedUnitsMap.size > 0
        ? {
            subjectName: syllabusMeta.subjectName || context?.subjectName,
            subjectCode: syllabusMeta.subjectCode || context?.subjectCode,
            units: Array.from(mergedUnitsMap.values()).sort(
              (a, b) => a.unitNumber - b.unitNumber
            ),
          }
        : null,
  };
}

/**
 * Step 4: Normalizes structured output for review-before-publish.
 */
export function generateStructuredOutput(raw: {
  documentType: 'timetable' | 'syllabus' | 'unknown';
  timetable: ExtractedTimetableOutput | null;
  syllabus: ExtractedSyllabusOutput | null;
}): {
  timetable: ExtractedTimetableOutput | null;
  syllabus: ExtractedSyllabusOutput | null;
} {
  return {
    timetable: raw.timetable
      ? {
          ...raw.timetable,
          entries: raw.timetable.entries.map((e) => ({
            ...e,
            day: e.day || 'Monday',
            startTime: e.startTime || '',
            endTime: e.endTime || '',
            subjectName: e.subjectName || '',
            subjectCode: e.subjectCode || '',
            facultyName: e.facultyName || '',
            room: e.room || '',
            uncertainFields: e.uncertainFields || [],
          })),
        }
      : null,
    syllabus: raw.syllabus
      ? {
          ...raw.syllabus,
          units: raw.syllabus.units.map((u, idx) => ({
            ...u,
            unitNumber: u.unitNumber || idx + 1,
            unitName: u.unitName || `Unit ${idx + 1}`,
            topics: (u.topics || []).map((t) => ({
              ...t,
              subtopics: t.subtopics || [],
              uncertainFields: t.uncertainFields || [],
            })),
          })),
        }
      : null,
  };
}

/**
 * Step 5: Validates structured output before presenting the editable preview.
 */
export function validateStructuredOutput(
  documentType: 'timetable' | 'syllabus' | 'unknown',
  output: {
    timetable: ExtractedTimetableOutput | null;
    syllabus: ExtractedSyllabusOutput | null;
  }
): StructuredValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  let uncertainCount = 0;

  if (documentType === 'unknown') {
    errors.push('Could not classify document as a timetable or syllabus.');
  }

  if (documentType === 'timetable') {
    const entries = output.timetable?.entries || [];
    if (entries.length === 0) {
      errors.push('No timetable entries were extracted from the document.');
    }
    entries.forEach((entry, idx) => {
      if (!entry.startTime || !entry.endTime) {
        warnings.push(`Entry #${idx + 1} (${entry.subjectName || 'Untitled'}) is missing time range.`);
      }
      if (!entry.subjectName && entry.type !== 'break') {
        warnings.push(`Entry #${idx + 1} (${entry.day}) is missing subject name.`);
      }
      if (entry.confidence === 'low' || (entry.uncertainFields && entry.uncertainFields.length > 0)) {
        uncertainCount += 1;
      }
    });
  }

  if (documentType === 'syllabus') {
    const units = output.syllabus?.units || [];
    if (units.length === 0) {
      errors.push('No syllabus units were extracted from the document.');
    }
    units.forEach((unit) => {
      if (!unit.unitName.trim()) {
        warnings.push(`Unit ${unit.unitNumber} is missing a title.`);
      }
      if (!unit.topics || unit.topics.length === 0) {
        warnings.push(`Unit ${unit.unitNumber} (${unit.unitName}) has no extracted topics.`);
      }
      if (unit.confidence === 'low' || (unit.uncertainFields && unit.uncertainFields.length > 0)) {
        uncertainCount += 1;
      }
      const seenTopics = new Set<string>();
      (unit.topics || []).forEach((topic) => {
        const trimmedName = (topic.topicName || '').trim();
        if (!trimmedName) {
          warnings.push(`Unit ${unit.unitNumber} contains an empty topic name.`);
        } else {
          const key = trimmedName.toLowerCase();
          if (seenTopics.has(key)) {
            warnings.push(`Unit ${unit.unitNumber} has duplicate topic "${trimmedName}".`);
          }
          seenTopics.add(key);
        }
        if (!Number.isInteger(topic.sourcePage) || topic.sourcePage < 1) {
          warnings.push(`Unit ${unit.unitNumber} topic "${trimmedName || 'Untitled'}" has invalid sourcePage.`);
        }
        if (topic.confidence === 'low' || (topic.uncertainFields && topic.uncertainFields.length > 0)) {
          uncertainCount += 1;
        }
      });
    });
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    uncertainCount,
  };
}

/**
 * End-to-end reusable Document Intelligence pipeline.
 * Always terminates in 'review_required' or 'failed' — never auto-publishes.
 */
export async function processDocument(options: {
  file: File;
  targetType: DocumentTargetType;
  context?: DocumentContextHint;
  language?: string;
  maxPages?: number;
  signal?: AbortSignal;
  onProgress?: (update: DocumentProgressUpdate) => void;
}): Promise<DocumentIntelligenceResult> {
  const { file, targetType, context, language = 'eng', maxPages, signal, onProgress } = options;

  try {
    onProgress?.({ state: 'pending', message: 'Preparing document...' });
    throwIfAborted(signal);

    const { pages, summary } = await extractDocumentText({
      file,
      language,
      maxPages,
      signal,
      onProgress,
    });

    throwIfAborted(signal);

    const heuristicType =
      targetType === 'auto' ? identifyDocumentType(pages) : targetType;

    const understood = await understandDocument({
      pages,
      targetType: targetType === 'auto' && heuristicType !== 'unknown' ? heuristicType : targetType,
      context,
      signal,
      onProgress,
    });

    throwIfAborted(signal);
    onProgress?.({ state: 'validating', message: 'Validating structured output...' });

    const structured = generateStructuredOutput({
      documentType: understood.documentType,
      timetable: understood.timetable,
      syllabus: understood.syllabus,
    });

    const validation = validateStructuredOutput(understood.documentType, structured);
    const allWarnings = [...understood.warnings, ...validation.warnings];
    if (summary.truncated) {
      allWarnings.push(
        `Document exceeded ${summary.processedPages} pages; remaining pages were not processed.`
      );
    }

    onProgress?.({
      state: 'review_required',
      message: 'Ready for review and manual verification.',
    });

    return {
      state: 'review_required',
      documentType: understood.documentType,
      confidence: understood.confidence,
      extractionSummary: summary,
      extractedPages: pages,
      timetable: structured.timetable,
      syllabus: structured.syllabus,
      validation,
      warnings: allWarnings,
    };
  } catch (err: any) {
    const message = err?.message || 'Document intelligence processing failed.';
    onProgress?.({ state: 'failed', message });

    return {
      state: 'failed',
      documentType: 'unknown',
      confidence: 'low',
      extractedPages: [],
      timetable: null,
      syllabus: null,
      validation: {
        isValid: false,
        errors: [message],
        warnings: [],
        uncertainCount: 0,
      },
      warnings: [],
      error: message,
    };
  }
}
