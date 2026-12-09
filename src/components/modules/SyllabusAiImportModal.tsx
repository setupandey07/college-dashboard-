import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  History,
  Layers,
  Loader2,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';
import { isSubjectOperationAuthorized } from '../../lib/subjectSecurity';
import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  MAX_DOCUMENT_SIZE_BYTES,
  type ExtractedPageResult,
} from '../../services/ocr/ocrService';
import {
  processDocument,
  type ConfidenceLevel,
  type DocumentProcessingState,
  type DocumentProgressUpdate,
  type ExtractedSyllabusUnit,
} from '../../services/ai/documentIntelligence';
import type { Subject } from '../../types';

interface EditableTopic {
  localId: string;
  title: string;
  description: string;
  hours: number;
  subtopics: string[];
  sourcePage: number;
  confidence: ConfidenceLevel;
  uncertainFields: string[];
}

interface EditableUnit {
  localId: string;
  title: string;
  description: string;
  sourcePage: number;
  confidence: ConfidenceLevel;
  uncertainFields: string[];
  expanded: boolean;
  topics: EditableTopic[];
}

interface SyllabusVersionSnapshot {
  id: string;
  archivedAt: string;
  archivedByName?: string;
  archivedByRole?: string;
  units?: any[];
}

interface SyllabusAiImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  accessibleSubjects: Subject[];
  initialSubjectId?: string;
  onPublished: (subjectId: string, summary: { unitCount: number; topicCount: number }) => void;
}

function makeLocalId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function toEditableUnits(units: ExtractedSyllabusUnit[]): EditableUnit[] {
  return units.map((u) => ({
    localId: makeLocalId('unit'),
    title: u.unitName || '',
    description: u.description || '',
    sourcePage: u.sourcePage || 1,
    confidence: u.confidence || 'medium',
    uncertainFields: u.uncertainFields || [],
    expanded: true,
    topics: (u.topics || []).map((t) => ({
      localId: makeLocalId('topic'),
      title: t.topicName || '',
      description: t.description || '',
      hours: t.hours && t.hours > 0 ? t.hours : 1,
      subtopics: [...(t.subtopics || [])],
      sourcePage: t.sourcePage || u.sourcePage || 1,
      confidence: t.confidence || 'medium',
      uncertainFields: t.uncertainFields || [],
    })),
  }));
}

export const SyllabusAiImportModal: React.FC<SyllabusAiImportModalProps> = ({
  isOpen,
  onClose,
  accessibleSubjects,
  initialSubjectId,
  onPublished,
}) => {
  const { currentUser, currentRole } = useAuth();

  const [selectedSubjectId, setSelectedSubjectId] = useState<string>(
    initialSubjectId || accessibleSubjects[0]?.id || ''
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const [processingState, setProcessingState] = useState<DocumentProcessingState>('pending');
  const [progressMsg, setProgressMsg] = useState<string>('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [processError, setProcessError] = useState<string | null>(null);
  const [aiWarnings, setAiWarnings] = useState<string[]>([]);
  const [extractedPages, setExtractedPages] = useState<ExtractedPageResult[]>([]);

  const [editableUnits, setEditableUnits] = useState<EditableUnit[]>([]);
  const [showOcrDrawer, setShowOcrDrawer] = useState(false);

  const [overwriteConfirmed, setOverwriteConfirmed] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);

  const [showVersions, setShowVersions] = useState(false);
  const [versions, setVersions] = useState<SyllabusVersionSnapshot[]>([]);
  const [isLoadingVersions, setIsLoadingVersions] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedSubjectId((prev) =>
        initialSubjectId && accessibleSubjects.some((s) => s.id === initialSubjectId)
          ? initialSubjectId
          : accessibleSubjects.some((s) => s.id === prev)
            ? prev
            : accessibleSubjects[0]?.id || ''
      );
      setOverwriteConfirmed(false);
      setPublishError(null);
    } else {
      abortControllerRef.current?.abort();
    }
  }, [isOpen, initialSubjectId, accessibleSubjects]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const selectedSubject = useMemo(
    () => accessibleSubjects.find((s) => s.id === selectedSubjectId) || null,
    [accessibleSubjects, selectedSubjectId]
  );

  const hasExistingUnits = Boolean(selectedSubject?.units && selectedSubject.units.length > 0);

  const validationIssues = useMemo(() => {
    const issues: string[] = [];
    if (editableUnits.length === 0) {
      issues.push('At least one syllabus unit is required.');
      return issues;
    }
    editableUnits.forEach((u, uIdx) => {
      if (!u.title.trim()) {
        issues.push(`Unit #${uIdx + 1} needs a title.`);
      }
      if (u.topics.length === 0) {
        issues.push(`Unit #${uIdx + 1} (${u.title || 'Untitled'}) must have at least one topic.`);
      }
      const seen = new Set<string>();
      u.topics.forEach((t, tIdx) => {
        const key = t.title.trim().toLowerCase();
        if (!key) {
          issues.push(`Unit #${uIdx + 1} topic #${tIdx + 1} has an empty name.`);
        } else if (seen.has(key)) {
          issues.push(`Unit #${uIdx + 1} has duplicate topic "${t.title.trim()}".`);
        } else {
          seen.add(key);
        }
      });
    });
    return issues;
  }, [editableUnits]);

  if (!isOpen) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setProcessError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (!ALLOWED_DOCUMENT_MIME_TYPES.includes(file.type as any)) {
      setProcessError('Only PDF, JPG, JPEG, and PNG files are supported.');
      e.target.value = '';
      setSelectedFile(null);
      return;
    }
    if (file.size > MAX_DOCUMENT_SIZE_BYTES) {
      setProcessError('File size must not exceed 50 MB.');
      e.target.value = '';
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
  };

  const handleRunExtraction = async () => {
    if (!selectedFile || !selectedSubject || isProcessing) return;

    const authCheck = isSubjectOperationAuthorized(
      currentUser,
      currentRole,
      selectedSubject.id,
      accessibleSubjects
    );
    if (!authCheck.authorized) {
      setProcessError(authCheck.reason || 'You are not authorized for this subject.');
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsProcessing(true);
    setProcessError(null);
    setPublishError(null);
    setAiWarnings([]);
    setProcessingState('extracting');
    setProgressMsg('Preparing syllabus document...');

    try {
      const result = await processDocument({
        file: selectedFile,
        targetType: 'syllabus',
        context: {
          departmentCode: selectedSubject.departmentCode || selectedSubject.department,
          semester: selectedSubject.semester,
          subjectName: selectedSubject.name,
          subjectCode: selectedSubject.code,
        },
        signal: controller.signal,
        onProgress: (upd: DocumentProgressUpdate) => {
          setProcessingState(upd.state);
          setProgressMsg(upd.message);
        },
      });

      if (controller.signal.aborted) {
        setProcessingState('pending');
        setProgressMsg('Cancelled.');
        return;
      }

      if (result.state === 'failed' || !result.syllabus) {
        setProcessingState('failed');
        setProcessError(
          result.error || result.validation.errors.join(' ') || 'Syllabus extraction failed.'
        );
        return;
      }

      setExtractedPages(result.extractedPages);
      setAiWarnings(result.warnings);
      setEditableUnits(toEditableUnits(result.syllabus.units));
      setProcessingState('review_required');
      setProgressMsg('Extraction complete. Review and edit before publishing.');
      setOverwriteConfirmed(false);
    } catch (err: any) {
      if (controller.signal.aborted || err?.name === 'AbortError') {
        setProcessingState('pending');
        setProgressMsg('Cancelled.');
      } else {
        setProcessingState('failed');
        setProcessError(err?.message || 'Syllabus processing failed.');
      }
    } finally {
      abortControllerRef.current = null;
      setIsProcessing(false);
    }
  };

  const handleCancel = () => {
    abortControllerRef.current?.abort();
  };

  const handleLoadVersions = async () => {
    if (!selectedSubject) return;
    setShowVersions((v) => !v);
    if (showVersions) return;

    setIsLoadingVersions(true);
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Authentication required.');
      const idToken = await user.getIdToken();
      const res = await fetch('/api/syllabus/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          action: 'list_versions',
          subjectId: selectedSubject.id,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.versions)) {
        setVersions(data.versions);
      }
    } catch {
      // Ignore version list fetch error
    } finally {
      setIsLoadingVersions(false);
    }
  };

  const handlePublish = async () => {
    if (!selectedSubject || isPublishing) return;
    if (validationIssues.length > 0) {
      setPublishError(validationIssues[0]);
      return;
    }
    if (hasExistingUnits && !overwriteConfirmed) {
      setPublishError('Please confirm updating the existing syllabus structure.');
      return;
    }

    setIsPublishing(true);
    setPublishError(null);

    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Please log in before publishing.');
      const idToken = await user.getIdToken();

      const payloadUnits = editableUnits.map((u, uIdx) => ({
        unitNumber: uIdx + 1,
        title: u.title.trim(),
        description: u.description.trim() || undefined,
        sourcePage: u.sourcePage,
        topics: u.topics.map((t) => ({
          title: t.title.trim(),
          description: t.description.trim() || undefined,
          hours: Number(t.hours) > 0 ? Number(t.hours) : 1,
          subtopics: t.subtopics.map((s) => s.trim()).filter(Boolean),
          sourcePage: t.sourcePage,
        })),
      }));

      const res = await fetch('/api/syllabus/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          action: 'publish',
          subjectId: selectedSubject.id,
          units: payloadUnits,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to publish syllabus.');
      }

      onPublished(selectedSubject.id, {
        unitCount: data.unitCount || payloadUnits.length,
        topicCount:
          data.topicCount ||
          payloadUnits.reduce((sum, u) => sum + u.topics.length, 0),
      });
      onClose();
    } catch (err: any) {
      setPublishError(err?.message || 'Failed to publish syllabus structure.');
    } finally {
      setIsPublishing(false);
    }
  };

  // --- Hierarchy Editing Helpers ---
  const moveUnit = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= editableUnits.length) return;
    const copy = [...editableUnits];
    [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
    setEditableUnits(copy);
  };

  const addUnit = () => {
    setEditableUnits((prev) => [
      ...prev,
      {
        localId: makeLocalId('unit'),
        title: `Unit ${prev.length + 1}`,
        description: '',
        sourcePage: 1,
        confidence: 'high',
        uncertainFields: [],
        expanded: true,
        topics: [
          {
            localId: makeLocalId('topic'),
            title: 'New Topic',
            description: '',
            hours: 1,
            subtopics: [],
            sourcePage: 1,
            confidence: 'high',
            uncertainFields: [],
          },
        ],
      },
    ]);
  };

  const removeUnit = (localId: string) => {
    setEditableUnits((prev) => prev.filter((u) => u.localId !== localId));
  };

  const updateUnitField = (
    localId: string,
    patch: Partial<Pick<EditableUnit, 'title' | 'description' | 'expanded'>>
  ) => {
    setEditableUnits((prev) =>
      prev.map((u) => (u.localId === localId ? { ...u, ...patch } : u))
    );
  };

  const addTopic = (unitLocalId: string) => {
    setEditableUnits((prev) =>
      prev.map((u) =>
        u.localId !== unitLocalId
          ? u
          : {
              ...u,
              expanded: true,
              topics: [
                ...u.topics,
                {
                  localId: makeLocalId('topic'),
                  title: '',
                  description: '',
                  hours: 1,
                  subtopics: [],
                  sourcePage: u.sourcePage || 1,
                  confidence: 'high',
                  uncertainFields: [],
                },
              ],
            }
      )
    );
  };

  const updateTopic = (
    unitLocalId: string,
    topicLocalId: string,
    patch: Partial<EditableTopic>
  ) => {
    setEditableUnits((prev) =>
      prev.map((u) =>
        u.localId !== unitLocalId
          ? u
          : {
              ...u,
              topics: u.topics.map((t) =>
                t.localId === topicLocalId ? { ...t, ...patch } : t
              ),
            }
      )
    );
  };

  const removeTopic = (unitLocalId: string, topicLocalId: string) => {
    setEditableUnits((prev) =>
      prev.map((u) =>
        u.localId !== unitLocalId
          ? u
          : { ...u, topics: u.topics.filter((t) => t.localId !== topicLocalId) }
      )
    );
  };

  const moveTopic = (unitLocalId: string, idx: number, dir: -1 | 1) => {
    setEditableUnits((prev) =>
      prev.map((u) => {
        if (u.localId !== unitLocalId) return u;
        const nextIdx = idx + dir;
        if (nextIdx < 0 || nextIdx >= u.topics.length) return u;
        const copy = [...u.topics];
        [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
        return { ...u, topics: copy };
      })
    );
  };

  const addSubtopic = (unitLocalId: string, topicLocalId: string) => {
    setEditableUnits((prev) =>
      prev.map((u) =>
        u.localId !== unitLocalId
          ? u
          : {
              ...u,
              topics: u.topics.map((t) =>
                t.localId === topicLocalId
                  ? { ...t, subtopics: [...t.subtopics, ''] }
                  : t
              ),
            }
      )
    );
  };

  const updateSubtopic = (
    unitLocalId: string,
    topicLocalId: string,
    subIdx: number,
    value: string
  ) => {
    setEditableUnits((prev) =>
      prev.map((u) =>
        u.localId !== unitLocalId
          ? u
          : {
              ...u,
              topics: u.topics.map((t) =>
                t.localId === topicLocalId
                  ? {
                      ...t,
                      subtopics: t.subtopics.map((s, idx) =>
                        idx === subIdx ? value : s
                      ),
                    }
                  : t
              ),
            }
      )
    );
  };

  const removeSubtopic = (unitLocalId: string, topicLocalId: string, subIdx: number) => {
    setEditableUnits((prev) =>
      prev.map((u) =>
        u.localId !== unitLocalId
          ? u
          : {
              ...u,
              topics: u.topics.map((t) =>
                t.localId === topicLocalId
                  ? {
                      ...t,
                      subtopics: t.subtopics.filter((_, idx) => idx !== subIdx),
                    }
                  : t
              ),
            }
      )
    );
  };

  const moveSubtopic = (
    unitLocalId: string,
    topicLocalId: string,
    subIdx: number,
    dir: -1 | 1
  ) => {
    setEditableUnits((prev) =>
      prev.map((u) =>
        u.localId !== unitLocalId
          ? u
          : {
              ...u,
              topics: u.topics.map((t) => {
                if (t.localId !== topicLocalId) return t;
                const nextIdx = subIdx + dir;
                if (nextIdx < 0 || nextIdx >= t.subtopics.length) return t;
                const copy = [...t.subtopics];
                [copy[subIdx], copy[nextIdx]] = [copy[nextIdx], copy[subIdx]];
                return { ...t, subtopics: copy };
              }),
            }
      )
    );
  };

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-3 sm:p-5">
      <div className="bg-white rounded-xl max-w-5xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-[#E2E8F0] overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-600" />
            <div>
              <h2 className="text-xs font-bold text-[#0F172A] uppercase tracking-wider">
                AI Syllabus Structure Generator
              </h2>
              <p className="text-[11px] text-slate-500">
                Upload an official syllabus PDF or image, review &amp; edit every unit/topic, then publish.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {selectedSubject && (
              <button
                type="button"
                onClick={handleLoadVersions}
                className="px-2.5 py-1 rounded border border-[#E2E8F0] bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
              >
                <History className="w-3.5 h-3.5 text-indigo-600" />
                <span>Version History</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {/* Version History Drawer */}
          {showVersions && (
            <div className="p-3 rounded-lg border border-indigo-200 bg-indigo-50/40 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-indigo-900">
                  Previous Saved Versions ({selectedSubject?.code})
                </span>
                <button
                  type="button"
                  onClick={() => setShowVersions(false)}
                  className="text-[11px] text-indigo-700 hover:underline cursor-pointer"
                >
                  Hide
                </button>
              </div>
              {isLoadingVersions ? (
                <p className="text-[11px] text-slate-500">Loading version snapshots...</p>
              ) : versions.length === 0 ? (
                <p className="text-[11px] text-slate-500">No archived versions for this subject yet.</p>
              ) : (
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {versions.map((v) => (
                    <div
                      key={v.id}
                      className="p-2 rounded bg-white border border-indigo-100 flex items-center justify-between text-[11px]"
                    >
                      <div>
                        <span className="font-semibold text-slate-800">
                          {v.units?.length || 0} Units
                        </span>{' '}
                        • Archived by {v.archivedByName || 'Faculty'} ({v.archivedByRole || 'faculty'})
                      </div>
                      <span className="font-mono text-[10px] text-slate-500">
                        {v.archivedAt?.replace('T', ' ').slice(0, 16)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Step 1: Subject Selection & Upload */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]">
            <div>
              <label htmlFor="ai-syl-subject" className="block text-[11px] font-bold text-slate-700 mb-1">
                Allocated Subject *
              </label>
              <select
                id="ai-syl-subject"
                value={selectedSubjectId}
                onChange={(e) => {
                  setSelectedSubjectId(e.target.value);
                  setOverwriteConfirmed(false);
                }}
                disabled={isProcessing || isPublishing}
                className="w-full p-2 rounded border border-[#E2E8F0] bg-white text-xs font-medium"
              >
                {accessibleSubjects.length === 0 ? (
                  <option value="">No allocated subjects available</option>
                ) : (
                  accessibleSubjects.map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.code} — {sub.name} (Sem {sub.semester})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label htmlFor="ai-syl-file" className="block text-[11px] font-bold text-slate-700 mb-1">
                Syllabus Document (PDF, JPG, PNG • Max 50 MB) *
              </label>
              <input
                id="ai-syl-file"
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                onChange={handleFileChange}
                disabled={isProcessing || isPublishing}
                className="w-full p-1.5 rounded border border-[#E2E8F0] bg-white text-xs"
              />
            </div>

            <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="text-[11px] text-slate-600 flex items-center gap-2" aria-live="polite">
                {isProcessing && <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />}
                <span>
                  {progressMsg ||
                    (selectedFile
                      ? `Ready: ${selectedFile.name} (${(selectedFile.size / 1024).toFixed(1)} KB)`
                      : 'Select an assigned subject and syllabus document to begin.')}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {extractedPages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowOcrDrawer((s) => !s)}
                    className="px-2.5 py-1.5 rounded border border-[#E2E8F0] bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 text-indigo-600" />
                    <span>{showOcrDrawer ? 'Hide OCR Text' : 'Compare OCR Text'}</span>
                  </button>
                )}

                {isProcessing ? (
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="px-3 py-1.5 rounded bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Cancel</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleRunExtraction}
                    disabled={!selectedFile || !selectedSubject || isPublishing}
                    className="px-3.5 py-1.5 rounded bg-[#4F46E5] hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {processingState === 'failed' ? (
                      <RotateCcw className="w-3.5 h-3.5" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {processingState === 'failed'
                        ? 'Retry Extraction'
                        : editableUnits.length > 0
                          ? 'Re-extract Syllabus'
                          : 'Extract & Generate'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {processError && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{processError}</span>
            </div>
          )}

          {aiWarnings.length > 0 && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 space-y-1">
              <div className="font-bold text-[11px] flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                <span>Extraction Notices — Please Review</span>
              </div>
              <ul className="list-disc pl-5 text-[11px] space-y-0.5">
                {aiWarnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Split View: Editable Hierarchy + Optional OCR Text Comparison */}
          {(editableUnits.length > 0 || showOcrDrawer) && (
            <div className={`grid grid-cols-1 ${showOcrDrawer ? 'lg:grid-cols-3' : ''} gap-4`}>
              <div className={`${showOcrDrawer ? 'lg:col-span-2' : ''} space-y-3`}>
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-indigo-600" />
                    <span>Editable Syllabus Preview ({editableUnits.length} Units)</span>
                  </h3>
                  <button
                    type="button"
                    onClick={addUnit}
                    className="px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3 text-amber-400" />
                    <span>Add Unit</span>
                  </button>
                </div>

                {editableUnits.map((unit, uIdx) => {
                  const unitUncertain =
                    unit.confidence === 'low' || unit.uncertainFields.length > 0;
                  return (
                    <div
                      key={unit.localId}
                      className={`rounded-lg border overflow-hidden ${
                        unitUncertain
                          ? 'border-amber-300 bg-amber-50/20'
                          : 'border-[#E2E8F0] bg-white'
                      }`}
                    >
                      {/* Unit Header */}
                      <div className="p-3 bg-[#F8FAFC] border-b border-[#E2E8F0] space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-1 min-w-0">
                            <button
                              type="button"
                              onClick={() =>
                                updateUnitField(unit.localId, { expanded: !unit.expanded })
                              }
                              className="p-0.5 text-slate-500 hover:text-slate-800 cursor-pointer"
                              aria-label="Toggle unit"
                            >
                              {unit.expanded ? (
                                <ChevronDown className="w-4 h-4" />
                              ) : (
                                <ChevronRight className="w-4 h-4" />
                              )}
                            </button>
                            <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white font-mono text-[10px] font-bold shrink-0">
                              Unit {uIdx + 1}
                            </span>
                            <input
                              type="text"
                              value={unit.title}
                              onChange={(e) =>
                                updateUnitField(unit.localId, { title: e.target.value })
                              }
                              placeholder="Unit title"
                              className="flex-1 min-w-0 px-2 py-1 rounded border border-[#E2E8F0] bg-white text-xs font-semibold"
                            />
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-mono text-[10px]">
                              p.{unit.sourcePage}
                            </span>
                            {unitUncertain && (
                              <span
                                className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold"
                                title={`Uncertain: ${unit.uncertainFields.join(', ') || 'low confidence'}`}
                              >
                                Verify
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => moveUnit(uIdx, -1)}
                              disabled={uIdx === 0}
                              className="p-1 rounded hover:bg-slate-200 disabled:opacity-30 cursor-pointer"
                              title="Move unit up"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveUnit(uIdx, 1)}
                              disabled={uIdx === editableUnits.length - 1}
                              className="p-1 rounded hover:bg-slate-200 disabled:opacity-30 cursor-pointer"
                              title="Move unit down"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeUnit(unit.localId)}
                              className="p-1 rounded text-red-600 hover:bg-red-50 cursor-pointer"
                              title="Remove unit"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {unit.expanded && (
                          <input
                            type="text"
                            value={unit.description}
                            onChange={(e) =>
                              updateUnitField(unit.localId, { description: e.target.value })
                            }
                            placeholder="Optional unit description"
                            className="w-full px-2 py-1 rounded border border-[#E2E8F0] bg-white text-[11px] text-slate-600"
                          />
                        )}
                      </div>

                      {/* Unit Topics */}
                      {unit.expanded && (
                        <div className="p-3 space-y-2">
                          {unit.topics.map((topic, tIdx) => {
                            const topicUncertain =
                              topic.confidence === 'low' ||
                              topic.uncertainFields.length > 0;
                            return (
                              <div
                                key={topic.localId}
                                className={`p-2.5 rounded border space-y-2 ${
                                  topicUncertain
                                    ? 'border-amber-300 bg-amber-50/30'
                                    : 'border-slate-200 bg-slate-50/40'
                                }`}
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={topic.title}
                                    onChange={(e) =>
                                      updateTopic(unit.localId, topic.localId, {
                                        title: e.target.value,
                                      })
                                    }
                                    placeholder="Topic name"
                                    className="flex-1 min-w-[160px] px-2 py-1 rounded border border-[#E2E8F0] bg-white text-xs font-medium"
                                  />
                                  <input
                                    type="number"
                                    min={1}
                                    max={50}
                                    value={topic.hours}
                                    onChange={(e) =>
                                      updateTopic(unit.localId, topic.localId, {
                                        hours: Math.max(1, Number(e.target.value) || 1),
                                      })
                                    }
                                    className="w-14 px-1.5 py-1 rounded border border-[#E2E8F0] bg-white text-xs font-mono text-center"
                                    title="Planned hours"
                                  />
                                  <span className="text-[10px] text-slate-500">hrs</span>
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-mono text-[10px]">
                                    p.{topic.sourcePage}
                                  </span>
                                  {topicUncertain && (
                                    <span
                                      className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold"
                                      title={`Uncertain: ${topic.uncertainFields.join(', ') || 'low confidence'}`}
                                    >
                                      Verify
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => moveTopic(unit.localId, tIdx, -1)}
                                    disabled={tIdx === 0}
                                    className="p-1 rounded hover:bg-slate-200 disabled:opacity-30 cursor-pointer"
                                    title="Move topic up"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => moveTopic(unit.localId, tIdx, 1)}
                                    disabled={tIdx === unit.topics.length - 1}
                                    className="p-1 rounded hover:bg-slate-200 disabled:opacity-30 cursor-pointer"
                                    title="Move topic down"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => removeTopic(unit.localId, topic.localId)}
                                    className="p-1 rounded text-red-600 hover:bg-red-50 cursor-pointer"
                                    title="Remove topic"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>

                                {/* Subtopics */}
                                <div className="pl-3 space-y-1">
                                  {topic.subtopics.map((sub, sIdx) => (
                                    <div key={sIdx} className="flex items-center gap-1.5">
                                      <span className="text-slate-400 text-[10px]">↳</span>
                                      <input
                                        type="text"
                                        value={sub}
                                        onChange={(e) =>
                                          updateSubtopic(
                                            unit.localId,
                                            topic.localId,
                                            sIdx,
                                            e.target.value
                                          )
                                        }
                                        placeholder="Subtopic"
                                        className="flex-1 px-2 py-0.5 rounded border border-slate-200 bg-white text-[11px]"
                                      />
                                      <button
                                        type="button"
                                        onClick={() =>
                                          moveSubtopic(unit.localId, topic.localId, sIdx, -1)
                                        }
                                        disabled={sIdx === 0}
                                        className="p-0.5 rounded hover:bg-slate-200 disabled:opacity-30 cursor-pointer"
                                      >
                                        <ArrowUp className="w-3 h-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          moveSubtopic(unit.localId, topic.localId, sIdx, 1)
                                        }
                                        disabled={sIdx === topic.subtopics.length - 1}
                                        className="p-0.5 rounded hover:bg-slate-200 disabled:opacity-30 cursor-pointer"
                                      >
                                        <ArrowDown className="w-3 h-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          removeSubtopic(unit.localId, topic.localId, sIdx)
                                        }
                                        className="p-0.5 rounded text-red-500 hover:bg-red-50 cursor-pointer"
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    </div>
                                  ))}
                                  <button
                                    type="button"
                                    onClick={() => addSubtopic(unit.localId, topic.localId)}
                                    className="text-[10px] font-semibold text-indigo-600 hover:underline cursor-pointer"
                                  >
                                    + Add Subtopic
                                  </button>
                                </div>
                              </div>
                            );
                          })}

                          <button
                            type="button"
                            onClick={() => addTopic(unit.localId)}
                            className="px-2.5 py-1 rounded border border-dashed border-slate-300 hover:border-indigo-400 text-[11px] font-semibold text-indigo-700 flex items-center gap-1 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Add Topic to Unit {uIdx + 1}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Side-by-Side Original OCR Text */}
              {showOcrDrawer && (
                <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2 max-h-[520px] overflow-y-auto">
                  <h4 className="text-[11px] font-bold uppercase text-slate-700">
                    Original Extracted OCR Text
                  </h4>
                  {extractedPages.map((p) => (
                    <div
                      key={p.pageNumber}
                      className="p-2 rounded bg-white border border-slate-200 text-[11px] space-y-1"
                    >
                      <div className="font-mono text-[10px] font-bold text-indigo-700">
                        Page {p.pageNumber} ({p.extractionMethod})
                      </div>
                      <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">
                        {p.text}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Overwrite Confirmation & Validation Summary */}
          {editableUnits.length > 0 && (
            <div className="space-y-2 pt-2">
              {validationIssues.length > 0 && (
                <div className="p-2.5 rounded bg-red-50 border border-red-200 text-[11px] text-red-700">
                  <strong>Fix before publishing:</strong> {validationIssues[0]}
                </div>
              )}

              {hasExistingUnits && (
                <label className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={overwriteConfirmed}
                    onChange={(e) => setOverwriteConfirmed(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    <strong>{selectedSubject?.code}</strong> already has{' '}
                    {selectedSubject?.units?.length} unit(s). Confirm replacing the syllabus structure
                    (the previous version will be archived automatically, and matching completed topics
                    will preserve their completion status).
                  </span>
                </label>
              )}

              {publishError && (
                <div role="alert" className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-red-700">
                  {publishError}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-3">
          <span className="text-[11px] text-slate-500">
            Nothing is saved until you click Approve &amp; Publish.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isPublishing}
              className="px-3.5 py-1.5 rounded-md text-xs font-medium text-slate-700 hover:bg-slate-200/70 cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={handlePublish}
              disabled={
                editableUnits.length === 0 ||
                validationIssues.length > 0 ||
                (hasExistingUnits && !overwriteConfirmed) ||
                isProcessing ||
                isPublishing
              }
              className="px-4 py-1.5 rounded-md text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isPublishing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              <span>{isPublishing ? 'Publishing...' : 'Approve & Publish Syllabus'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
