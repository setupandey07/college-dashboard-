import { collection, getDocs, orderBy, query } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import type { MasterNote, NoteOcrChunk } from '../../types';

const chunkCache = new Map<string, { cacheKey: string; chunks: NoteOcrChunk[] }>();

function buildCacheKey(note: Pick<MasterNote, 'ocrRunId' | 'ocrProcessedAt' | 'ocrChunkCount'>): string {
  return `${note.ocrRunId || ''}:${note.ocrProcessedAt || ''}:${note.ocrChunkCount || 0}`;
}

export async function callOcrChunksApi<T = any>(body: Record<string, unknown>): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please log in before performing OCR operations.');
  }

  const idToken = await user.getIdToken();
  const response = await fetch('/api/notes/ocr-chunks', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(body),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || 'OCR chunk request failed.');
  }

  return data as T;
}

export function invalidateNoteChunkCache(noteId: string): void {
  chunkCache.delete(noteId);
}

/**
 * Fetches and caches committed OCR chunks for a note.
 * Tries direct Firestore read first (enforced by firestore.rules) and falls
 * back to the protected API if profile ID differs from Firebase UID.
 */
export async function fetchNoteChunks(note: MasterNote): Promise<NoteOcrChunk[]> {
  const cacheKey = buildCacheKey(note);
  const cached = chunkCache.get(note.id);
  if (cached && cached.cacheKey === cacheKey) {
    return cached.chunks;
  }

  let chunks: NoteOcrChunk[] = [];
  try {
    const q = query(
      collection(db, 'notes', note.id, 'chunks'),
      orderBy('chunkIndex', 'asc')
    );
    const snap = await getDocs(q);
    const committedRunId = note.ocrRunId || '';
    chunks = snap.docs
      .map((d) => d.data() as NoteOcrChunk)
      .filter((c) => !committedRunId || !c.ocrRunId || c.ocrRunId === committedRunId);
  } catch {
    const res = await callOcrChunksApi<{ chunks: NoteOcrChunk[] }>({
      action: 'list',
      noteId: note.id,
    });
    chunks = Array.isArray(res.chunks) ? res.chunks : [];
  }

  chunkCache.set(note.id, { cacheKey, chunks });
  return chunks;
}

export interface ChunkSearchMatch {
  noteId: string;
  pageNumbers: number[];
  snippet: string;
}

export function searchChunksInMemory(
  noteId: string,
  chunks: NoteOcrChunk[],
  rawQuery: string
): ChunkSearchMatch | null {
  const q = rawQuery.trim().toLowerCase();
  if (!q || chunks.length === 0) return null;

  const matchedPages = new Set<number>();
  let firstSnippet = '';

  for (const chunk of chunks) {
    const text = chunk.text || '';
    const idx = text.toLowerCase().indexOf(q);
    if (idx !== -1) {
      matchedPages.add(chunk.pageNumber);
      if (!firstSnippet) {
        const start = Math.max(0, idx - 45);
        const end = Math.min(text.length, idx + q.length + 75);
        const prefix = start > 0 ? '…' : '';
        const suffix = end < text.length ? '…' : '';
        firstSnippet = `${prefix}${text.slice(start, end).trim()}${suffix}`;
      }
    }
  }

  if (matchedPages.size === 0) return null;

  return {
    noteId,
    pageNumbers: Array.from(matchedPages).sort((a, b) => a - b),
    snippet: firstSnippet,
  };
}
