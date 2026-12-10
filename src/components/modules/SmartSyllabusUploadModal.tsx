import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  UploadCloud,
  Image as ImageIcon,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Trash2,
  Plus,
  ArrowUp,
  ArrowDown,
  RefreshCw,
  Layers,
  Eye,
  EyeOff,
  Save,
  ShieldAlert
} from 'lucide-react';
import { Subject, SyllabusMetadata, SyllabusUnit } from '../../types';
import {
  validateSyllabusImageFile,
  requestSyllabusExtraction,
  buildFinalSyllabusUnits,
  EditableExtractedUnit
} from '../../services/syllabusExtractionClient';
import { uploadSyllabusImage } from '../../services/storage';

interface SmartSyllabusUploadModalProps {
  isOpen: boolean;
  subject: Subject;
  teacherId: string;
  teacherName: string;
  onClose: () => void;
  onSaveSyllabus: (units: SyllabusUnit[], metadata: SyllabusMetadata) => Promise<void>;
}

export const SmartSyllabusUploadModal: React.FC<SmartSyllabusUploadModalProps> = ({
  isOpen,
  subject,
  teacherId,
  teacherName,
  onClose,
  onSaveSyllabus
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<'upload' | 'review'>('upload');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [imageDimensions, setImageDimensions] = useState<{ width: number; height: number } | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [processingError, setProcessingError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStage, setProcessingStage] = useState<string>('');

  // Editable review state
  const [extractedSubjectName, setExtractedSubjectName] = useState<string>('');
  const [additionalInfo, setAdditionalInfo] = useState<string>('');
  const [reviewedUnits, setReviewedUnits] = useState<EditableExtractedUnit[]>([]);
  const [showImageRef, setShowImageRef] = useState<boolean>(true);
  const [saveMode, setSaveMode] = useState<'merge' | 'replace'>('merge');
  const [confirmOverwrite, setConfirmOverwrite] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const hasExistingSyllabus = Boolean(subject.units && subject.units.length > 0);
  const existingTopicsCount = (subject.units || []).reduce(
    (sum, u) => sum + (u.topics?.length || 0),
    0
  );
  const existingProgressCount = (subject.units || []).reduce(
    (sum, u) =>
      sum +
      (u.topics || []).filter(t => t.completed || t.status === 'completed' || t.status === 'in_progress').length,
    0
  );

  // Clean up object URLs on change or unmount
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // Reset modal state whenever opened for a subject
  useEffect(() => {
    if (!isOpen) return;
    setStep('upload');
    setSelectedFile(null);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setImageDimensions(null);
    setValidationError(null);
    setProcessingError(null);
    setIsProcessing(false);
    setProcessingStage('');
    setExtractedSubjectName('');
    setAdditionalInfo('');
    setReviewedUnits([]);
    setSaveMode('merge');
    setConfirmOverwrite(false);
    setSaveError(null);
  }, [isOpen, subject.id]);

  if (!isOpen) return null;

  const handleSelectFile = (file: File | null) => {
    setValidationError(null);
    setProcessingError(null);
    if (!file) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setSelectedFile(null);
      setPreviewUrl(null);
      setImageDimensions(null);
      return;
    }

    const check = validateSyllabusImageFile(file);
    if (!check.valid) {
      setValidationError(check.error || 'Invalid image file.');
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const objectUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setPreviewUrl(objectUrl);

    const img = new window.Image();
    img.onload = () => {
      setImageDimensions({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.src = objectUrl;
  };

  const handleRemoveImage = () => {
    handleSelectFile(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleProcessSyllabus = async () => {
    if (!selectedFile) {
      setValidationError('Please select a syllabus image first.');
      return;
    }

    setIsProcessing(true);
    setProcessingError(null);
    setProcessingStage('Validating image format & sending to extraction engine...');

    try {
      const stageTimer = setTimeout(() => {
        setProcessingStage('Identifying units, subunits, and syllabus topics...');
      }, 1400);

      const extracted = await requestSyllabusExtraction({
        file: selectedFile,
        subjectId: subject.id,
        subjectCode: subject.code,
        subjectName: subject.name,
        teacherId
      });

      clearTimeout(stageTimer);
      setExtractedSubjectName(extracted.extractedSubjectName || subject.name);
      setAdditionalInfo(extracted.additionalInfo || '');
      setReviewedUnits(extracted.units);
      setSaveMode(hasExistingSyllabus ? 'merge' : 'replace');
      setConfirmOverwrite(false);
      setStep('review');
    } catch (err: any) {
      setProcessingError(
        err?.message || 'Unable to process this syllabus image. Please try another clearer image.'
      );
    } finally {
      setIsProcessing(false);
      setProcessingStage('');
    }
  };

  // --- Unit Editing Helpers ---
  const handleAddUnit = () => {
    const nextNum = reviewedUnits.length > 0
      ? Math.max(...reviewedUnits.map(u => u.unitNumber)) + 1
      : 1;
    setReviewedUnits(prev => [
      ...prev,
      {
        id: `rev-u-${Date.now()}`,
        unitNumber: nextNum,
        title: `New Unit ${nextNum}`,
        description: '',
        topics: [
          {
            id: `rev-t-${Date.now()}-1`,
            title: 'New Topic',
            hours: 2
          }
        ]
      }
    ]);
  };

  const handleUpdateUnitField = (
    unitId: string,
    field: 'unitNumber' | 'title' | 'description',
    value: string | number
  ) => {
    setReviewedUnits(prev =>
      prev.map(u => (u.id === unitId ? { ...u, [field]: value } : u))
    );
  };

  const handleDeleteUnit = (unitId: string) => {
    setReviewedUnits(prev => prev.filter(u => u.id !== unitId));
  };

  const handleMoveUnit = (index: number, direction: 'up' | 'down') => {
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= reviewedUnits.length) return;
    setReviewedUnits(prev => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIdx, 0, moved);
      return next.map((u, idx) => ({ ...u, unitNumber: idx + 1 }));
    });
  };

  // --- Topic Editing Helpers ---
  const handleAddTopic = (unitId: string) => {
    setReviewedUnits(prev =>
      prev.map(u => {
        if (u.id !== unitId) return u;
        return {
          ...u,
          topics: [
            ...u.topics,
            {
              id: `rev-t-${Date.now()}-${u.topics.length + 1}`,
              title: '',
              hours: 1
            }
          ]
        };
      })
    );
  };

  const handleUpdateTopicField = (
    unitId: string,
    topicId: string,
    field: 'title' | 'subunit' | 'description' | 'hours',
    value: string | number
  ) => {
    setReviewedUnits(prev =>
      prev.map(u => {
        if (u.id !== unitId) return u;
        return {
          ...u,
          topics: u.topics.map(t => (t.id === topicId ? { ...t, [field]: value } : t))
        };
      })
    );
  };

  const handleDeleteTopic = (unitId: string, topicId: string) => {
    setReviewedUnits(prev =>
      prev.map(u => {
        if (u.id !== unitId) return u;
        return {
          ...u,
          topics: u.topics.filter(t => t.id !== topicId)
        };
      })
    );
  };

  const handleMoveTopic = (unitId: string, index: number, direction: 'up' | 'down') => {
    setReviewedUnits(prev =>
      prev.map(u => {
        if (u.id !== unitId) return u;
        const targetIdx = direction === 'up' ? index - 1 : index + 1;
        if (targetIdx < 0 || targetIdx >= u.topics.length) return u;
        const nextTopics = [...u.topics];
        const [moved] = nextTopics.splice(index, 1);
        nextTopics.splice(targetIdx, 0, moved);
        return { ...u, topics: nextTopics };
      })
    );
  };

  const handleConfirmAndSave = async () => {
    setSaveError(null);

    const nonEmptyUnits = reviewedUnits.filter(u => u.title.trim().length > 0);
    if (nonEmptyUnits.length === 0) {
      setSaveError('Please ensure at least one unit with a valid title is included before saving.');
      return;
    }

    const invalidUnit = nonEmptyUnits.find(
      u => u.topics.filter(t => t.title.trim().length > 0).length === 0
    );
    if (invalidUnit) {
      setSaveError(
        `Unit ${invalidUnit.unitNumber} (${invalidUnit.title}) has no valid topics. Add at least one topic or delete the empty unit.`
      );
      return;
    }

    if (hasExistingSyllabus && saveMode === 'replace' && !confirmOverwrite) {
      setSaveError('Please confirm replacing the existing syllabus and coverage progress, or select "Merge & Preserve".');
      return;
    }

    setIsSaving(true);
    try {
      let sourceImageUrl: string | undefined;
      if (selectedFile) {
        try {
          const uploaded = await uploadSyllabusImage(selectedFile, subject.id);
          sourceImageUrl = uploaded.downloadUrl;
        } catch (storageErr) {
          // Non-fatal: continue persisting structured syllabus even if Storage bucket rules are restricted
          console.warn('[SmartSyllabusUpload] Source image storage upload skipped:', storageErr);
        }
      }

      const finalUnits = buildFinalSyllabusUnits(
        subject.units || [],
        nonEmptyUnits,
        hasExistingSyllabus ? saveMode : 'replace'
      );

      const metadata: SyllabusMetadata = {
        extractedSubjectName: extractedSubjectName.trim() || subject.name,
        additionalInfo: additionalInfo.trim() || undefined,
        sourceImageUrl,
        sourceImageName: selectedFile?.name,
        lastExtractedAt: new Date().toISOString(),
        updatedBy: teacherName
      };

      await onSaveSyllabus(finalUnits, metadata);
      onClose();
    } catch (err: any) {
      setSaveError(err?.message || 'Failed to save syllabus to database. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="bg-white rounded-2xl border border-[#D9E6DE] shadow-2xl w-full max-w-5xl overflow-hidden my-auto flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#D9E6DE] bg-[#F4F8F6] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#1B8B67] text-white flex items-center justify-center shrink-0 shadow-xs">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-extrabold text-[#14382C]">
                  {step === 'upload' ? 'Upload Syllabus Image' : 'Review & Edit Extracted Syllabus'}
                </h2>
                <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-[#E0F3E8] text-[#1B8B67] border border-[#C6E4D2]">
                  {subject.code}
                </span>
              </div>
              <p className="text-xs text-[#527568] truncate">
                {subject.name} • {step === 'upload'
                  ? 'Upload a JPG or PNG photo of your syllabus page to automatically extract units and topics'
                  : 'Verify, edit, or reorder extracted units and subtopics before saving'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isProcessing || isSaving}
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#527568] hover:text-[#14382C] hover:bg-[#E0ECE5] transition-colors cursor-pointer disabled:opacity-50"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-5 custom-scrollbar">
          {step === 'upload' ? (
            <>
              {/* Step 1: Upload & Image Preview */}
              <input
                ref={fileInputRef}
                type="file"
                id="smart-syllabus-image-input"
                accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                className="hidden"
                onChange={e => {
                  const f = e.target.files?.[0] || null;
                  handleSelectFile(f);
                }}
              />

              {!selectedFile ? (
                <div
                  onDragOver={e => e.preventDefault()}
                  onDrop={e => {
                    e.preventDefault();
                    const f = e.dataTransfer.files?.[0] || null;
                    handleSelectFile(f);
                  }}
                  className="border-2 border-dashed border-[#B7D5C4] hover:border-[#1B8B67] bg-[#F9FCFA] rounded-2xl p-8 sm:p-12 text-center transition-all"
                >
                  <label htmlFor="smart-syllabus-image-input" className="cursor-pointer block">
                    <div className="w-14 h-14 rounded-2xl bg-[#E0F3E8] text-[#1B8B67] flex items-center justify-center mx-auto mb-3 border border-[#C6E4D2]">
                      <UploadCloud className="w-7 h-7" />
                    </div>
                    <h3 className="text-sm font-bold text-[#14382C]">
                      Click to Upload or Drag & Drop Syllabus Image
                    </h3>
                    <p className="text-xs text-[#527568] mt-1 max-w-md mx-auto leading-relaxed">
                      Supports clear photographs of printed syllabi, notebook pages, or syllabus PDF screenshots in <strong>JPG, JPEG, or PNG</strong> format (Max 10 MB).
                    </p>
                    <span className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1B8B67] hover:bg-[#167557] text-white text-xs font-bold shadow-xs">
                      <ImageIcon className="w-4 h-4" />
                      Select Syllabus Image
                    </span>
                  </label>
                </div>
              ) : (
                <div className="rounded-2xl border border-[#D9E6DE] bg-[#F9FCFA] p-4 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E8F0EB]">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-[#E0F3E8] text-[#1B8B67] flex items-center justify-center shrink-0">
                        <ImageIcon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#14382C] truncate">{selectedFile.name}</p>
                        <p className="text-[11px] text-[#527568]">
                          {formatBytes(selectedFile.size)}
                          {imageDimensions ? ` • ${imageDimensions.width} × ${imageDimensions.height} px` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <label
                        htmlFor="smart-syllabus-image-input"
                        className="px-3 py-1.5 rounded-xl border border-[#D9E6DE] bg-white hover:bg-[#EBF3EE] text-[#14382C] text-xs font-bold cursor-pointer transition-colors"
                      >
                        Replace Image
                      </label>
                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={handleRemoveImage}
                        className="px-3 py-1.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold cursor-pointer transition-colors disabled:opacity-50"
                      >
                        Remove
                      </button>
                    </div>
                  </div>

                  {previewUrl && (
                    <div className="bg-white rounded-xl border border-[#D9E6DE] p-3 flex items-center justify-center max-h-[380px] overflow-hidden">
                      <img
                        src={previewUrl}
                        alt="Selected syllabus preview"
                        loading="lazy"
                        decoding="async"
                        className="max-h-[350px] w-auto object-contain rounded-lg"
                      />
                    </div>
                  )}
                </div>
              )}

              {validationError && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">Invalid File</p>
                    <p className="mt-0.5">{validationError}</p>
                  </div>
                </div>
              )}

              {processingError && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">Could Not Process Syllabus Image</p>
                    <p className="mt-0.5">{processingError}</p>
                  </div>
                </div>
              )}

              {isProcessing && (
                <div className="p-4 rounded-xl bg-[#EBF5EF] border border-[#C6E4D2] text-[#14382C] text-xs flex items-center gap-3">
                  <RefreshCw className="w-5 h-5 text-[#1B8B67] animate-spin shrink-0" />
                  <div>
                    <p className="font-bold">Processing Syllabus Image...</p>
                    <p className="text-[#4D6D61] mt-0.5">{processingStage}</p>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              {/* Step 2: Review & Edit Extracted Syllabus */}
              <div className={`grid gap-5 ${showImageRef && previewUrl ? 'grid-cols-1 lg:grid-cols-12' : 'grid-cols-1'}`}>
                {/* Optional Reference Image Panel */}
                {showImageRef && previewUrl && (
                  <div className="lg:col-span-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#527568]">
                        Source Syllabus Reference
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowImageRef(false)}
                        className="text-[11px] font-semibold text-[#1B8B67] hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <EyeOff className="w-3.5 h-3.5" />
                        Hide Image
                      </button>
                    </div>
                    <div className="bg-[#F9FCFA] border border-[#D9E6DE] rounded-xl p-2.5 sticky top-0">
                      <img
                        src={previewUrl}
                        alt="Uploaded syllabus reference"
                        loading="lazy"
                        decoding="async"
                        className="w-full max-h-[420px] object-contain rounded-lg"
                      />
                    </div>
                  </div>
                )}

                {/* Editable Units & Subtopics Builder */}
                <div className={`${showImageRef && previewUrl ? 'lg:col-span-8' : 'lg:col-span-12'} space-y-4`}>
                  {!showImageRef && previewUrl && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setShowImageRef(true)}
                        className="text-xs font-bold text-[#1B8B67] hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Show Uploaded Image Reference
                      </button>
                    </div>
                  )}

                  {/* Extracted Metadata */}
                  <div className="p-4 rounded-xl bg-[#F9FCFA] border border-[#D9E6DE] grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-[#527568] mb-1">
                        Detected Subject Name
                      </label>
                      <input
                        type="text"
                        value={extractedSubjectName}
                        onChange={e => setExtractedSubjectName(e.target.value)}
                        placeholder={subject.name}
                        className="w-full p-2 rounded-lg border border-[#D9E6DE] bg-white text-[#14382C] font-semibold focus:outline-none focus:ring-1 focus:ring-[#1B8B67]"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-[#527568] mb-1">
                        Additional Syllabus Notes (Optional)
                      </label>
                      <input
                        type="text"
                        value={additionalInfo}
                        onChange={e => setAdditionalInfo(e.target.value)}
                        placeholder="Course code, credits, textbooks, or notes..."
                        className="w-full p-2 rounded-lg border border-[#D9E6DE] bg-white text-[#14382C] focus:outline-none focus:ring-1 focus:ring-[#1B8B67]"
                      />
                    </div>
                  </div>

                  {/* Units Header */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Layers className="w-4 h-4 text-[#1B8B67]" />
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[#14382C]">
                        Extracted Units & Topics ({reviewedUnits.length} Units)
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={handleAddUnit}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#EBF3EE] hover:bg-[#DEECE2] text-[#14382C] text-xs font-bold border border-[#D9E6DE] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#1B8B67]" />
                      Add Unit
                    </button>
                  </div>

                  {/* Units List */}
                  <div className="space-y-4">
                    {reviewedUnits.map((unit, uIdx) => (
                      <div key={unit.id} className="rounded-xl border border-[#D9E6DE] bg-white shadow-2xs overflow-hidden">
                        {/* Unit Header Row */}
                        <div className="p-3.5 bg-[#F4F8F6] border-b border-[#D9E6DE] flex flex-col sm:flex-row sm:items-center gap-2.5">
                          <div className="flex items-center gap-2 flex-1">
                            <input
                              type="number"
                              min={1}
                              value={unit.unitNumber}
                              onChange={e => handleUpdateUnitField(unit.id, 'unitNumber', Number(e.target.value) || 1)}
                              className="w-14 p-1.5 rounded-lg border border-[#D9E6DE] bg-white text-xs font-bold text-center text-[#14382C]"
                              aria-label="Unit number"
                            />
                            <input
                              type="text"
                              value={unit.title}
                              onChange={e => handleUpdateUnitField(unit.id, 'title', e.target.value)}
                              placeholder="Unit Title"
                              className="flex-1 p-1.5 rounded-lg border border-[#D9E6DE] bg-white text-xs font-bold text-[#14382C] focus:outline-none focus:ring-1 focus:ring-[#1B8B67]"
                              aria-label="Unit title"
                            />
                          </div>

                          <div className="flex items-center gap-1 shrink-0 self-end sm:self-auto">
                            <button
                              type="button"
                              disabled={uIdx === 0}
                              onClick={() => handleMoveUnit(uIdx, 'up')}
                              className="p-1.5 rounded-lg border border-[#D9E6DE] bg-white hover:bg-[#EBF3EE] text-[#14382C] disabled:opacity-40 cursor-pointer"
                              title="Move Unit Up"
                              aria-label="Move Unit Up"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={uIdx === reviewedUnits.length - 1}
                              onClick={() => handleMoveUnit(uIdx, 'down')}
                              className="p-1.5 rounded-lg border border-[#D9E6DE] bg-white hover:bg-[#EBF3EE] text-[#14382C] disabled:opacity-40 cursor-pointer"
                              title="Move Unit Down"
                              aria-label="Move Unit Down"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteUnit(unit.id)}
                              className="p-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 cursor-pointer"
                              title="Delete Unit"
                              aria-label="Delete Unit"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Topics Inside Unit */}
                        <div className="p-3.5 space-y-2.5">
                          {unit.topics.map((topic, tIdx) => (
                            <div
                              key={topic.id}
                              className="p-2.5 rounded-xl bg-[#F9FCFA] border border-[#E4EEE8] flex flex-col sm:flex-row sm:items-center gap-2"
                            >
                              <div className="flex-1 grid grid-cols-1 sm:grid-cols-12 gap-2">
                                <input
                                  type="text"
                                  value={topic.title}
                                  onChange={e => handleUpdateTopicField(unit.id, topic.id, 'title', e.target.value)}
                                  placeholder="Topic or subtopic title"
                                  className="sm:col-span-7 p-1.5 rounded-lg border border-[#D9E6DE] bg-white text-xs font-medium text-[#14382C] focus:outline-none focus:ring-1 focus:ring-[#1B8B67]"
                                />
                                <input
                                  type="text"
                                  value={topic.subunit || topic.description || ''}
                                  onChange={e => handleUpdateTopicField(unit.id, topic.id, 'subunit', e.target.value)}
                                  placeholder="Subunit / notes (optional)"
                                  className="sm:col-span-3 p-1.5 rounded-lg border border-[#D9E6DE] bg-white text-[11px] text-[#527568] focus:outline-none focus:ring-1 focus:ring-[#1B8B67]"
                                />
                                <div className="sm:col-span-2 flex items-center gap-1">
                                  <input
                                    type="number"
                                    min={1}
                                    max={20}
                                    value={topic.hours}
                                    onChange={e => handleUpdateTopicField(unit.id, topic.id, 'hours', Number(e.target.value) || 1)}
                                    className="w-full p-1.5 rounded-lg border border-[#D9E6DE] bg-white text-xs font-bold text-center text-[#14382C]"
                                    aria-label="Topic hours"
                                  />
                                  <span className="text-[10px] text-[#527568] font-semibold">hr</span>
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0 self-end sm:self-auto">
                                <button
                                  type="button"
                                  disabled={tIdx === 0}
                                  onClick={() => handleMoveTopic(unit.id, tIdx, 'up')}
                                  className="p-1 rounded border border-[#D9E6DE] bg-white hover:bg-[#EBF3EE] text-[#14382C] disabled:opacity-40 cursor-pointer"
                                  title="Move Topic Up"
                                >
                                  <ArrowUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={tIdx === unit.topics.length - 1}
                                  onClick={() => handleMoveTopic(unit.id, tIdx, 'down')}
                                  className="p-1 rounded border border-[#D9E6DE] bg-white hover:bg-[#EBF3EE] text-[#14382C] disabled:opacity-40 cursor-pointer"
                                  title="Move Topic Down"
                                >
                                  <ArrowDown className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteTopic(unit.id, topic.id)}
                                  className="p-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 cursor-pointer"
                                  title="Delete Topic"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          ))}

                          <button
                            type="button"
                            onClick={() => handleAddTopic(unit.id)}
                            className="inline-flex items-center gap-1 text-xs font-bold text-[#1B8B67] hover:underline pt-1 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add Subtopic / Topic to Unit {unit.unitNumber}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Existing Progress Preservation Guard */}
                  {hasExistingSyllabus && (
                    <div className="p-4 rounded-xl bg-amber-50/80 border border-amber-200 text-xs space-y-2.5">
                      <div className="flex items-start gap-2.5">
                        <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                        <div>
                          <p className="font-bold text-amber-950">
                            Existing Syllabus Detected ({subject.units.length} Units, {existingTopicsCount} Topics
                            {existingProgressCount > 0 ? `, ${existingProgressCount} with coverage progress` : ''})
                          </p>
                          <p className="text-[11px] text-amber-800 mt-0.5">
                            Choose how to save the reviewed syllabus without losing existing teaching progress:
                          </p>
                        </div>
                      </div>

                      <div className="space-y-2 pl-6">
                        <label className="flex items-start gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="syllabus-save-mode"
                            checked={saveMode === 'merge'}
                            onChange={() => {
                              setSaveMode('merge');
                              setConfirmOverwrite(false);
                            }}
                            className="mt-0.5"
                          />
                          <div>
                            <span className="font-bold text-amber-950">Merge & Preserve Existing Progress (Recommended)</span>
                            <p className="text-[11px] text-amber-800">
                              Keeps existing completed / in-progress topic statuses intact and adds newly extracted units and topics.
                            </p>
                          </div>
                        </label>

                        <label className="flex items-start gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="syllabus-save-mode"
                            checked={saveMode === 'replace'}
                            onChange={() => setSaveMode('replace')}
                            className="mt-0.5"
                          />
                          <div>
                            <span className="font-bold text-red-900">Replace Entire Existing Syllabus</span>
                            <p className="text-[11px] text-red-800">
                              Replaces all current units and resets prior topic completion states.
                            </p>
                          </div>
                        </label>

                        {saveMode === 'replace' && (
                          <label className="flex items-center gap-2 pt-1 text-[11px] font-bold text-red-900 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={confirmOverwrite}
                              onChange={e => setConfirmOverwrite(e.target.checked)}
                            />
                            <span>I explicitly confirm overwriting the existing syllabus and coverage progress.</span>
                          </label>
                        )}
                      </div>
                    </div>
                  )}

                  {saveError && (
                    <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                      <span>{saveError}</span>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#D9E6DE] bg-[#F4F8F6] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          {step === 'upload' ? (
            <>
              <span className="text-[11px] text-[#527568]">
                Accepted formats: JPG, JPEG, PNG • Max 10 MB
              </span>
              <div className="flex items-center gap-2 self-end sm:self-auto">
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl border border-[#D9E6DE] bg-white hover:bg-[#EBF3EE] text-[#14382C] text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!selectedFile || isProcessing}
                  onClick={handleProcessSyllabus}
                  className="px-4 py-2 rounded-xl bg-[#1B8B67] hover:bg-[#167557] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
                >
                  {isProcessing ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Processing...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Process Syllabus</span>
                    </>
                  )}
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => {
                  setStep('upload');
                  setSaveError(null);
                }}
                className="px-3.5 py-2 rounded-xl border border-[#D9E6DE] bg-white hover:bg-[#EBF3EE] text-[#14382C] text-xs font-bold cursor-pointer self-start sm:self-auto disabled:opacity-50"
              >
                ← Upload Another Image
              </button>

              <div className="flex items-center gap-2 self-end sm:self-auto">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl border border-[#D9E6DE] bg-white hover:bg-[#EBF3EE] text-[#14382C] text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSaving || (hasExistingSyllabus && saveMode === 'replace' && !confirmOverwrite)}
                  onClick={handleConfirmAndSave}
                  className="px-4 py-2 rounded-xl bg-[#1B8B67] hover:bg-[#167557] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
                >
                  {isSaving ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Saving Syllabus...</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-3.5 h-3.5" />
                      <span>Confirm and Save Syllabus</span>
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
