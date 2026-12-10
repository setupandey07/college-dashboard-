import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Loader2,
  ShieldAlert,
  Sparkles,
  Upload,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  MAX_DOCUMENT_SIZE_BYTES,
  extractDocumentPages,
  type DocumentExtractionSummary,
  type ExtractedPageResult,
} from '../../services/ocr/ocrService';
import {
  generateStructuredOutput,
  understandDocument,
  validateStructuredOutput,
  type ExtractedSyllabusOutput,
  type StructuredValidationResult,
} from '../../services/ai/documentIntelligence';

type StageStatus = 'idle' | 'running' | 'completed' | 'cancelled' | 'failed';

export const FacultyGeminiTestPage: React.FC = () => {
  const { authState, actualRole, currentUser } = useAuth();

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [subjectName, setSubjectName] = useState('');
  const [subjectCode, setSubjectCode] = useState('');

  const [extractionStatus, setExtractionStatus] = useState<StageStatus>('idle');
  const [extractionMessage, setExtractionMessage] = useState('Waiting for document');
  const [extractedPages, setExtractedPages] = useState<ExtractedPageResult[]>([]);
  const [extractionSummary, setExtractionSummary] = useState<DocumentExtractionSummary | null>(null);

  const [geminiStatus, setGeminiStatus] = useState<StageStatus>('idle');
  const [geminiMessage, setGeminiMessage] = useState('Not started');
  const [geminiWarnings, setGeminiWarnings] = useState<string[]>([]);

  const [validationStatus, setValidationStatus] = useState<'idle' | 'valid' | 'invalid' | 'cancelled'>('idle');
  const [validationResult, setValidationResult] = useState<StructuredValidationResult | null>(null);
  const [structuredSyllabus, setStructuredSyllabus] = useState<ExtractedSyllabusOutput | null>(null);
  const [rawApiResponse, setRawApiResponse] = useState<unknown>(null);

  const [safeError, setSafeError] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  if (!import.meta.env.DEV) {
    return null;
  }

  const isAuthorizedFaculty =
    authState === 'AUTHORIZED' &&
    actualRole === 'faculty' &&
    currentUser?.status === 'active';

  const handleBackToDashboard = () => {
    window.history.pushState({}, '', '/');
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.location.href = '/';
  };

  if (!isAuthorizedFaculty) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white rounded-lg border border-red-200 p-6 shadow-sm space-y-3">
          <div className="flex items-center gap-2 text-red-700 font-bold text-sm">
            <ShieldAlert className="w-5 h-5" />
            <span>Dev Test Utility Restricted</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            This development-only Gemini syllabus test utility requires an authenticated, active{' '}
            <strong>faculty</strong> account. Current role:{' '}
            <code className="px-1 py-0.5 bg-slate-100 rounded">{actualRole || 'none'}</code>.
          </p>
          <button
            type="button"
            onClick={handleBackToDashboard}
            className="px-3 py-1.5 rounded bg-slate-900 text-white text-xs font-semibold cursor-pointer"
          >
            Return to AcademicCore
          </button>
        </div>
      </div>
    );
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setSafeError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (!ALLOWED_DOCUMENT_MIME_TYPES.includes(file.type as any)) {
      setSafeError('Only PDF, JPG, JPEG, and PNG files are supported.');
      e.target.value = '';
      setSelectedFile(null);
      return;
    }
    if (file.size > MAX_DOCUMENT_SIZE_BYTES) {
      setSafeError('File size must not exceed 50 MB.');
      e.target.value = '';
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
  };

  const handleCancel = () => {
    abortControllerRef.current?.abort();
  };

  const handleRunTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || isRunning) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsRunning(true);
    setSafeError(null);

    setExtractionStatus('running');
    setExtractionMessage('Starting OCR / PDF text extraction...');
    setExtractedPages([]);
    setExtractionSummary(null);

    setGeminiStatus('idle');
    setGeminiMessage('Waiting for text extraction...');
    setGeminiWarnings([]);

    setValidationStatus('idle');
    setValidationResult(null);
    setStructuredSyllabus(null);
    setRawApiResponse(null);

    let currentStage: 'extraction' | 'gemini' | 'validation' = 'extraction';

    try {
      // Stage 1: Existing OCR / PDF extraction via extractDocumentPages()
      const pages: ExtractedPageResult[] = [];
      const summary = await extractDocumentPages({
        blob: selectedFile,
        mimeType: selectedFile.type,
        signal: controller.signal,
        onProgress: (prog) => {
          setExtractionMessage(prog.message);
        },
        onPageExtracted: (page) => {
          if (page.text.trim()) {
            pages.push(page);
          }
        },
      });

      setExtractedPages(pages);
      setExtractionSummary(summary);
      setExtractionStatus('completed');
      setExtractionMessage(
        `Extracted ${pages.length} non-empty page(s) (${summary.sourceType}).`
      );

      if (pages.length === 0) {
        throw new Error('No readable text could be extracted from the uploaded file.');
      }

      // Stage 2: Protected backend Gemini call via understandDocument()
      currentStage = 'gemini';
      setGeminiStatus('running');
      setGeminiMessage('Calling /api/ai/understand-document (targetType: syllabus)...');

      const understood = await understandDocument({
        pages,
        targetType: 'syllabus',
        context: {
          departmentCode: currentUser.departmentCode || undefined,
          subjectName: subjectName.trim() || undefined,
          subjectCode: subjectCode.trim() || undefined,
        },
        signal: controller.signal,
        onProgress: (prog) => {
          setGeminiMessage(prog.message);
        },
      });

      setGeminiStatus('completed');
      setGeminiMessage(
        `Received ${understood.documentType} response (confidence: ${understood.confidence}).`
      );
      setGeminiWarnings(understood.warnings);
      setRawApiResponse(understood);

      // Stage 3: Structured output normalization & validation (read-only, no publish)
      currentStage = 'validation';
      const structured = generateStructuredOutput({
        documentType: understood.documentType,
        timetable: understood.timetable,
        syllabus: understood.syllabus,
      });

      const validation = validateStructuredOutput(understood.documentType, structured);
      setStructuredSyllabus(structured.syllabus);
      setValidationResult(validation);
      setValidationStatus(validation.isValid ? 'valid' : 'invalid');
    } catch (err: any) {
      const isCancelled = err?.name === 'AbortError' || controller.signal.aborted;
      const message = isCancelled
        ? 'Request cancelled by user.'
        : err?.message || 'Test execution failed.';

      if (currentStage === 'extraction') {
        setExtractionStatus(isCancelled ? 'cancelled' : 'failed');
        setExtractionMessage(message);
      } else if (currentStage === 'gemini') {
        setGeminiStatus(isCancelled ? 'cancelled' : 'failed');
        setGeminiMessage(message);
      } else {
        setValidationStatus(isCancelled ? 'cancelled' : 'invalid');
      }

      if (!isCancelled) {
        setSafeError(message);
      }
    } finally {
      abortControllerRef.current = null;
      setIsRunning(false);
    }
  };

  const renderBadge = (status: StageStatus | 'valid' | 'invalid') => {
    const styles: Record<string, string> = {
      idle: 'bg-slate-100 text-slate-600',
      running: 'bg-indigo-100 text-indigo-700',
      completed: 'bg-emerald-100 text-emerald-700',
      valid: 'bg-emerald-100 text-emerald-700',
      cancelled: 'bg-amber-100 text-amber-800',
      failed: 'bg-red-100 text-red-700',
      invalid: 'bg-red-100 text-red-700',
    };
    return (
      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${styles[status] || styles.idle}`}>
        {status}
      </span>
    );
  };

  return (
    <div className="min-h-screen bg-[#F4F8F5] p-4 sm:p-6 text-[#0F172A]">
      <div className="max-w-4xl mx-auto space-y-4">
        <div className="bg-white rounded-lg border border-[#E2E8F0] p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-600" />
              <h1 className="text-sm font-bold uppercase tracking-wider">
                Dev-Only Faculty Gemini Syllabus Test Utility
              </h1>
              <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold uppercase">
                No Firestore / Supabase Writes
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Signed in as <strong>{currentUser.name}</strong> ({currentUser.email}) • Role:{' '}
              <span className="font-mono">{actualRole}</span> • Dept:{' '}
              <span className="font-mono">{currentUser.departmentCode || 'N/A'}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={handleBackToDashboard}
            className="px-3 py-1.5 rounded border border-[#E2E8F0] bg-white hover:bg-slate-50 text-xs font-semibold cursor-pointer"
          >
            Back to Dashboard
          </button>
        </div>

        <form onSubmit={handleRunTest} className="bg-white rounded-lg border border-[#E2E8F0] p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="dev-subject-name" className="block text-[11px] font-semibold text-slate-700 mb-1">
                Optional Subject Name Hint
              </label>
              <input
                id="dev-subject-name"
                type="text"
                value={subjectName}
                onChange={(e) => setSubjectName(e.target.value)}
                placeholder="e.g. Electrical Machines"
                className="w-full px-2.5 py-1.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] text-xs"
              />
            </div>
            <div>
              <label htmlFor="dev-subject-code" className="block text-[11px] font-semibold text-slate-700 mb-1">
                Optional Subject Code Hint
              </label>
              <input
                id="dev-subject-code"
                type="text"
                value={subjectCode}
                onChange={(e) => setSubjectCode(e.target.value)}
                placeholder="e.g. EE301"
                className="w-full px-2.5 py-1.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] text-xs"
              />
            </div>
          </div>

          <div>
            <label htmlFor="dev-syllabus-file" className="block text-[11px] font-semibold text-slate-700 mb-1">
              Upload Syllabus Image or PDF (JPG, PNG, PDF • Max 50 MB)
            </label>
            <input
              id="dev-syllabus-file"
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
              onChange={handleFileChange}
              disabled={isRunning}
              className="w-full p-2 rounded border border-[#E2E8F0] bg-[#F8FAFC] text-xs"
            />
            {selectedFile && (
              <p className="mt-1 text-[11px] text-slate-500">
                Selected: {selectedFile.name} ({(selectedFile.size / 1024).toFixed(1)} KB)
              </p>
            )}
          </div>

          {safeError && (
            <div role="alert" className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{safeError}</span>
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={!selectedFile || isRunning}
              className="px-4 py-1.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              <span>{isRunning ? 'Running Test...' : 'Run Syllabus Intelligence Test'}</span>
            </button>

            {isRunning && (
              <button
                type="button"
                onClick={handleCancel}
                className="px-3 py-1.5 rounded bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
            )}
          </div>
        </form>

        {/* Three Separate Stage Statuses */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3" aria-live="polite">
          <div className="bg-white rounded-lg border border-[#E2E8F0] p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase text-slate-700">1. Document Extraction</span>
              {renderBadge(extractionStatus)}
            </div>
            <p className="text-xs text-slate-600">{extractionMessage}</p>
            {extractionSummary && (
              <p className="text-[11px] text-slate-500 font-mono">
                Pages: {extractionSummary.processedPages}/{extractionSummary.totalPages} • {extractionSummary.sourceType}
              </p>
            )}
          </div>

          <div className="bg-white rounded-lg border border-[#E2E8F0] p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase text-slate-700">2. Gemini API Response</span>
              {renderBadge(geminiStatus)}
            </div>
            <p className="text-xs text-slate-600">{geminiMessage}</p>
            {geminiWarnings.length > 0 && (
              <p className="text-[11px] text-amber-700">Warnings: {geminiWarnings.length}</p>
            )}
          </div>

          <div className="bg-white rounded-lg border border-[#E2E8F0] p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase text-slate-700">3. Output Validation</span>
              {renderBadge(validationStatus)}
            </div>
            {validationResult ? (
              <div className="text-xs text-slate-600 space-y-0.5">
                <p className="flex items-center gap-1">
                  {validationResult.isValid ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-red-600" />
                  )}
                  <span>
                    {validationResult.isValid ? 'Valid syllabus structure' : validationResult.errors.join(' ')}
                  </span>
                </p>
                <p className="text-[11px] text-slate-500">
                  Units: {structuredSyllabus?.units?.length || 0} • Uncertain items: {validationResult.uncertainCount}
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-500">Waiting for AI response</p>
            )}
          </div>
        </div>

        {/* Structured JSON Output */}
        {rawApiResponse !== null && (
          <div className="bg-white rounded-lg border border-[#E2E8F0] p-4 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase text-slate-800">
              <FileText className="w-4 h-4 text-indigo-600" />
              <span>Returned Structured JSON (Read-Only)</span>
            </div>
            <pre className="p-3 rounded bg-slate-900 text-slate-100 text-[11px] overflow-x-auto max-h-96">
              {JSON.stringify({ structuredSyllabus, validationResult, rawApiResponse }, null, 2)}
            </pre>
          </div>
        )}

        {/* Extracted Pages Preview */}
        {extractedPages.length > 0 && (
          <details className="bg-white rounded-lg border border-[#E2E8F0] p-4">
            <summary className="text-xs font-bold uppercase text-slate-700 cursor-pointer">
              Extracted OCR Text ({extractedPages.length} page{extractedPages.length === 1 ? '' : 's'})
            </summary>
            <div className="mt-3 space-y-2 max-h-64 overflow-y-auto">
              {extractedPages.map((p) => (
                <div key={p.pageNumber} className="p-2 rounded bg-slate-50 border border-slate-200 text-xs">
                  <div className="font-mono text-[10px] font-bold text-indigo-700 mb-1">
                    Page {p.pageNumber} ({p.extractionMethod})
                  </div>
                  <p className="text-slate-700 whitespace-pre-wrap">{p.text}</p>
                </div>
              ))}
            </div>
          </details>
        )}
      </div>
    </div>
  );
};
