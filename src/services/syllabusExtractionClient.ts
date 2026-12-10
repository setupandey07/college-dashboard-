import { auth } from '../lib/firebase';
import { SyllabusTopic, SyllabusUnit } from '../types';

export interface EditableExtractedTopic {
  id: string;
  title: string;
  subunit?: string;
  subtopics?: string[];
  description?: string;
  hours: number;
}

export interface EditableExtractedUnit {
  id: string;
  unitNumber: number;
  title: string;
  description?: string;
  topics: EditableExtractedTopic[];
}

export interface ExtractedSyllabusResponse {
  extractedSubjectName?: string;
  additionalInfo?: string;
  units: EditableExtractedUnit[];
}

const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export function validateSyllabusImageFile(file: File): { valid: boolean; error?: string } {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const mime = (file.type || '').toLowerCase();

  const validExt = ['jpg', 'jpeg', 'png'].includes(ext);
  const validMime = ['image/jpeg', 'image/jpg', 'image/png'].includes(mime);

  if (!validExt || (mime && !validMime)) {
    return {
      valid: false,
      error: 'Unsupported image format. Please select a JPG, JPEG, or PNG image file.'
    };
  }

  if (file.size < 128) {
    return {
      valid: false,
      error: 'The selected image file appears to be empty or corrupted.'
    };
  }

  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    return {
      valid: false,
      error: 'Image file size exceeds the 10 MB limit. Please upload a smaller or compressed image.'
    };
  }

  return { valid: true };
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image file as base64.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.readAsDataURL(file);
  });
}

export async function requestSyllabusExtraction(params: {
  file: File;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  teacherId: string;
}): Promise<ExtractedSyllabusResponse> {
  const validation = validateSyllabusImageFile(params.file);
  if (!validation.valid) {
    throw new Error(validation.error || 'Invalid syllabus image file.');
  }

  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Authentication required. Please sign in before uploading a syllabus image.');
  }
  const idToken = await currentUser.getIdToken();

  const imageBase64 = await fileToBase64(params.file);

  const response = await fetch('/api/extract-syllabus', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify({
      imageBase64,
      mimeType: params.file.type || 'image/jpeg',
      fileName: params.file.name,
      subjectId: params.subjectId,
      subjectCode: params.subjectCode,
      subjectName: params.subjectName,
      teacherId: params.teacherId
    })
  });

  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    throw new Error('Unexpected response from syllabus extraction server.');
  }

  if (!response.ok || !payload?.ok || !payload?.data) {
    throw new Error(
      payload?.error || `Failed to process syllabus image (status ${response.status}).`
    );
  }

  const stamp = Date.now();
  const units: EditableExtractedUnit[] = (payload.data.units || []).map(
    (u: any, uIdx: number) => ({
      id: `ext-u-${stamp}-${uIdx + 1}`,
      unitNumber: Number(u.unitNumber) || uIdx + 1,
      title: String(u.title || `Unit ${uIdx + 1}`).trim(),
      description: u.description ? String(u.description).trim() : '',
      topics: (Array.isArray(u.topics) ? u.topics : []).map((t: any, tIdx: number) => ({
        id: `ext-t-${stamp}-${uIdx + 1}-${tIdx + 1}`,
        title: String(t.title || '').trim(),
        subunit: t.subunit ? String(t.subunit).trim() : undefined,
        subtopics: Array.isArray(t.subtopics) ? t.subtopics.map((s: any) => String(s).trim()).filter(Boolean) : undefined,
        description: t.description ? String(t.description).trim() : '',
        hours: Math.max(1, Number(t.hours) || 1)
      }))
    })
  );

  return {
    extractedSubjectName: payload.data.extractedSubjectName,
    additionalInfo: payload.data.additionalInfo,
    units
  };
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function buildFinalSyllabusUnits(
  existingUnits: SyllabusUnit[],
  reviewedUnits: EditableExtractedUnit[],
  mode: 'merge' | 'replace'
): SyllabusUnit[] {
  const toSyllabusTopics = (topics: EditableExtractedTopic[]): SyllabusTopic[] =>
    topics
      .filter(t => t.title.trim().length > 0)
      .map((t, idx) => ({
        id: t.id || `t-${Date.now()}-${idx}`,
        title: t.title.trim(),
        ...(t.subunit?.trim() ? { subunit: t.subunit.trim() } : {}),
        ...(t.subtopics && t.subtopics.length > 0 ? { subtopics: t.subtopics } : {}),
        ...(t.description?.trim() ? { description: t.description.trim() } : {}),
        hours: Math.max(1, Number(t.hours) || 1),
        completed: false,
        status: 'not_started' as const
      }));

  if (mode === 'replace' || !existingUnits || existingUnits.length === 0) {
    return reviewedUnits
      .filter(u => u.title.trim().length > 0)
      .map((u, idx) => {
        const topics = toSyllabusTopics(u.topics);
        const plannedHours = topics.reduce((sum, t) => sum + t.hours, 0);
        return {
          id: u.id || `u-${Date.now()}-${idx + 1}`,
          unitNumber: Number(u.unitNumber) || idx + 1,
          title: u.title.trim(),
          ...(u.description?.trim() ? { description: u.description.trim() } : {}),
          plannedHours,
          completedHours: 0,
          isCompleted: false,
          topics
        };
      });
  }

  // Merge mode: preserve existing units & topic progress, append new topics/units
  const mergedUnits: SyllabusUnit[] = existingUnits.map(eu => ({
    ...eu,
    topics: [...(eu.topics || [])]
  }));

  reviewedUnits.forEach((ru, idx) => {
    if (!ru.title.trim()) return;
    const normRuTitle = normalizeText(ru.title);

    const existingMatchIdx = mergedUnits.findIndex(
      eu =>
        eu.unitNumber === ru.unitNumber ||
        (normRuTitle && normalizeText(eu.title) === normRuTitle)
    );

    const incomingTopics = toSyllabusTopics(ru.topics);

    if (existingMatchIdx === -1) {
      const plannedHours = incomingTopics.reduce((sum, t) => sum + t.hours, 0);
      mergedUnits.push({
        id: ru.id || `u-${Date.now()}-${idx + 1}`,
        unitNumber: Number(ru.unitNumber) || mergedUnits.length + 1,
        title: ru.title.trim(),
        ...(ru.description?.trim() ? { description: ru.description.trim() } : {}),
        plannedHours,
        completedHours: 0,
        isCompleted: false,
        topics: incomingTopics
      });
    } else {
      const target = mergedUnits[existingMatchIdx];
      const existingTopicTitles = new Set(
        target.topics.map(t => normalizeText(t.title))
      );

      incomingTopics.forEach(it => {
        const normTitle = normalizeText(it.title);
        if (normTitle && !existingTopicTitles.has(normTitle)) {
          target.topics.push(it);
          existingTopicTitles.add(normTitle);
        }
      });

      const plannedHours = target.topics.reduce((sum, t) => sum + (t.hours || 1), 0);
      const completedHours = target.topics
        .filter(t => t.completed || t.status === 'completed')
        .reduce((sum, t) => sum + (t.hours || 1), 0);
      const allCompleted =
        target.topics.length > 0 &&
        target.topics.every(t => t.completed || t.status === 'completed');

      mergedUnits[existingMatchIdx] = {
        ...target,
        title: ru.title.trim() || target.title,
        description: ru.description?.trim() || target.description,
        plannedHours,
        completedHours,
        isCompleted: allCompleted
      };
    }
  });

  return mergedUnits.sort((a, b) => a.unitNumber - b.unitNumber);
}
