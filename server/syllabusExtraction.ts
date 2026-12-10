import { GoogleGenAI, Type } from '@google/genai';
import { AiTimeoutError, withTimeout } from './aiTimeout.ts';

const SYLLABUS_VISION_MODEL = 'gemini-3.5-flash-lite';
export const SYLLABUS_GEMINI_TIMEOUT_MS = 45_000;

export interface ExtractedTopicItem {
  title: string;
  subunit?: string;
  subtopics?: string[];
  description?: string;
  hours: number;
}

export interface ExtractedUnitItem {
  unitNumber: number;
  title: string;
  description?: string;
  topics: ExtractedTopicItem[];
}

export interface ExtractedSyllabusPayload {
  extractedSubjectName?: string;
  additionalInfo?: string;
  units: ExtractedUnitItem[];
}

export interface ExtractSyllabusRequestBody {
  imageBase64?: string;
  mimeType?: string;
  fileName?: string;
  subjectId?: string;
  subjectCode?: string;
  subjectName?: string;
  teacherId?: string;
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
  statusCode?: number;
  cleanBase64?: string;
  canonicalMimeType?: 'image/jpeg' | 'image/png';
}

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const MIN_IMAGE_BYTES = 128;

export function validateSyllabusImagePayload(body: ExtractSyllabusRequestBody): ValidationResult {
  if (!body || typeof body !== 'object') {
    return { valid: false, statusCode: 400, error: 'Invalid request payload.' };
  }

  if (!body.subjectId || typeof body.subjectId !== 'string' || !body.subjectId.trim()) {
    return { valid: false, statusCode: 400, error: 'Subject ID is required for syllabus extraction.' };
  }

  if (!body.teacherId || typeof body.teacherId !== 'string' || !body.teacherId.trim()) {
    return { valid: false, statusCode: 401, error: 'Authenticated teacher identity is required.' };
  }

  if (!body.imageBase64 || typeof body.imageBase64 !== 'string') {
    return { valid: false, statusCode: 400, error: 'No image data was provided.' };
  }

  const fileName = (body.fileName || '').trim().toLowerCase();
  const allowedExts = ['.jpg', '.jpeg', '.png'];
  if (fileName && !allowedExts.some(ext => fileName.endsWith(ext))) {
    return {
      valid: false,
      statusCode: 400,
      error: 'Unsupported file extension. Please upload a JPG, JPEG, or PNG image.'
    };
  }

  const rawMime = (body.mimeType || '').trim().toLowerCase();
  if (rawMime && !['image/jpeg', 'image/jpg', 'image/png'].includes(rawMime)) {
    return {
      valid: false,
      statusCode: 400,
      error: 'Unsupported image MIME type. Only JPG, JPEG, and PNG images are accepted.'
    };
  }

  // Strip optional data URL prefix
  let cleanBase64 = body.imageBase64.trim();
  const dataUrlMatch = cleanBase64.match(/^data:([^;]+);base64,(.+)$/i);
  if (dataUrlMatch) {
    const headerMime = dataUrlMatch[1].toLowerCase();
    if (!['image/jpeg', 'image/jpg', 'image/png'].includes(headerMime)) {
      return {
        valid: false,
        statusCode: 400,
        error: 'Unsupported embedded image format. Please upload a JPG, JPEG, or PNG image.'
      };
    }
    cleanBase64 = dataUrlMatch[2];
  }

  cleanBase64 = cleanBase64.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
    return { valid: false, statusCode: 400, error: 'Image payload is corrupted or not valid base64.' };
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(cleanBase64, 'base64');
  } catch {
    return { valid: false, statusCode: 400, error: 'Unable to decode uploaded image data.' };
  }

  if (buffer.length < MIN_IMAGE_BYTES) {
    return { valid: false, statusCode: 400, error: 'Uploaded image file is empty or too small.' };
  }

  if (buffer.length > MAX_IMAGE_BYTES) {
    return {
      valid: false,
      statusCode: 413,
      error: 'Uploaded image exceeds the 10 MB maximum limit. Please upload a smaller image.'
    };
  }

  // Verify binary magic bytes to prevent spoofed file extensions
  const isPng =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;

  const isJpeg =
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff;

  if (!isPng && !isJpeg) {
    return {
      valid: false,
      statusCode: 400,
      error: 'Invalid image file signature. Please upload an authentic JPG, JPEG, or PNG image.'
    };
  }

  return {
    valid: true,
    cleanBase64,
    canonicalMimeType: isPng ? 'image/png' : 'image/jpeg'
  };
}

function cleanUnitTitle(rawTitle: string, unitNumber: number): string {
  const trimmed = (rawTitle || '').trim();
  // Remove redundant leading "Unit 1:" or "Unit I -" if Gemini already returned unitNumber separately
  const stripped = trimmed
    .replace(/^(unit|module|chapter)\s*([0-9]+|[ivxlcdm]+)\s*[:.\-–—]*\s*/i, '')
    .trim();
  return (stripped || trimmed || `Unit ${unitNumber}`).slice(0, 180);
}

export function normalizeAndValidateExtractedData(raw: any): {
  ok: boolean;
  error?: string;
  data?: ExtractedSyllabusPayload;
} {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Extraction returned an empty or malformed response.' };
  }

  if (raw.isReadableSyllabus === false) {
    return {
      ok: false,
      error:
        (typeof raw.unreadableReason === 'string' && raw.unreadableReason.trim()) ||
        'The uploaded image does not appear to contain a readable syllabus. Please upload a clearer photo.'
    };
  }

  if (!Array.isArray(raw.units) || raw.units.length === 0) {
    return {
      ok: false,
      error:
        'No syllabus units or topics could be detected in this image. Please ensure the syllabus text is legible and try again.'
    };
  }

  const normalizedUnits: ExtractedUnitItem[] = [];
  raw.units.forEach((u: any, idx: number) => {
    if (!u || typeof u !== 'object') return;
    const unitNum =
      Number.isFinite(Number(u.unitNumber)) && Number(u.unitNumber) > 0
        ? Math.floor(Number(u.unitNumber))
        : idx + 1;
    const title = cleanUnitTitle(String(u.title || ''), unitNum);
    const description =
      typeof u.description === 'string' ? u.description.trim().slice(0, 400) : '';

    const rawTopics = Array.isArray(u.topics) ? u.topics : [];
    const topics: ExtractedTopicItem[] = [];

    rawTopics.forEach((t: any) => {
      if (!t) return;
      if (typeof t === 'string') {
        const clean = t.trim().slice(0, 240);
        if (clean) topics.push({ title: clean, hours: 1 });
        return;
      }
      if (typeof t === 'object') {
        const topicTitle = String(t.title || '').trim().slice(0, 240);
        if (!topicTitle) return;
        const subunit =
          typeof t.subunit === 'string' && t.subunit.trim()
            ? t.subunit.trim().slice(0, 120)
            : undefined;
        const subtopics = Array.isArray(t.subtopics)
          ? t.subtopics
              .map((st: any) => String(st || '').trim().slice(0, 200))
              .filter(Boolean)
          : undefined;
        const topicDesc =
          typeof t.description === 'string' && t.description.trim()
            ? t.description.trim().slice(0, 350)
            : undefined;
        const parsedHours = Number(t.hours);
        const hours =
          Number.isFinite(parsedHours) && parsedHours >= 1 && parsedHours <= 20
            ? Math.round(parsedHours)
            : 1;

        topics.push({
          title: topicTitle,
          ...(subunit ? { subunit } : {}),
          ...(subtopics && subtopics.length > 0 ? { subtopics } : {}),
          ...(topicDesc ? { description: topicDesc } : {}),
          hours
        });
      }
    });

    if (topics.length === 0 && title) {
      topics.push({ title, hours: 2 });
    }

    if (topics.length > 0) {
      normalizedUnits.push({
        unitNumber: unitNum,
        title,
        ...(description ? { description } : {}),
        topics
      });
    }
  });

  if (normalizedUnits.length === 0) {
    return {
      ok: false,
      error: 'Could not extract any valid units or topics from the uploaded syllabus image.'
    };
  }

  return {
    ok: true,
    data: {
      extractedSubjectName:
        typeof raw.extractedSubjectName === 'string' && raw.extractedSubjectName.trim()
          ? raw.extractedSubjectName.trim().slice(0, 180)
          : undefined,
      additionalInfo:
        typeof raw.additionalInfo === 'string' && raw.additionalInfo.trim()
          ? raw.additionalInfo.trim().slice(0, 600)
          : undefined,
      units: normalizedUnits
    }
  };
}

export async function extractSyllabusFromImage(
  body: ExtractSyllabusRequestBody,
  apiKey?: string
): Promise<{ statusCode: number; body: Record<string, any> }> {
  const validation = validateSyllabusImagePayload(body);
  if (!validation.valid || !validation.cleanBase64 || !validation.canonicalMimeType) {
    return {
      statusCode: validation.statusCode || 400,
      body: { ok: false, error: validation.error || 'Invalid syllabus image.' }
    };
  }

  const resolvedApiKey =
    apiKey ||
    process.env.GEMINI_API_KEY ||
    '';

  if (!resolvedApiKey) {
    return {
      statusCode: 503,
      body: {
        ok: false,
        error:
          'Syllabus extraction service is not configured (missing GEMINI_API_KEY on server).'
      }
    };
  }

  const subjectHint = [body.subjectCode, body.subjectName].filter(Boolean).join(' - ');

  const prompt = `You are an academic curriculum extraction engine for a college engineering portal.
Carefully read the attached syllabus image (which may be a printed syllabus page, a PDF screenshot, or handwritten notes)${
    subjectHint ? ` for the course "${subjectHint}"` : ''
  }.

Extract the syllabus into clean, well-structured JSON:
1. Set "isReadableSyllabus" to true only if the image contains readable academic syllabus/course content (units, modules, chapters, or topics). If the image is blank, completely blurry/unreadable, or unrelated to a syllabus, set "isReadableSyllabus" to false and explain why in "unreadableReason".
2. Extract "extractedSubjectName" if a course/subject title is shown in the image.
3. Extract "additionalInfo" if course code, credits, contact hours, prerequisites, or textbooks/references are shown.
4. For every Unit/Module/Chapter in the image:
   - "unitNumber": integer (1, 2, 3...)
   - "title": clean unit title (without repeating "Unit 1:")
   - "description": optional brief summary or subunit context if shown
   - "topics": ordered list of individual topics and subtopics.
     - If a line lists multiple distinct topics separated by semicolons, commas, or bullets, split them cleanly into individual topic items.
     - If a topic has explicit nested subpoints or subunits, capture "subunit" and/or "subtopics" array, and keep "title" clear and readable.
     - Estimate "hours" as a positive integer (default 1 or 2 if hours are not explicitly stated on the page).
5. Preserve all genuine academic content faithfully without inventing unrelated units.`;

  try {
    const ai = new GoogleGenAI({ apiKey: resolvedApiKey });
    const response = await withTimeout(
      ai.models.generateContent({
        model: SYLLABUS_VISION_MODEL,
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: validation.canonicalMimeType,
                  data: validation.cleanBase64
                }
              }
            ]
          }
        ],
        config: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              isReadableSyllabus: { type: Type.BOOLEAN },
              unreadableReason: { type: Type.STRING },
              extractedSubjectName: { type: Type.STRING },
              additionalInfo: { type: Type.STRING },
              units: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    unitNumber: { type: Type.INTEGER },
                    title: { type: Type.STRING },
                    description: { type: Type.STRING },
                    topics: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          title: { type: Type.STRING },
                          subunit: { type: Type.STRING },
                          subtopics: {
                            type: Type.ARRAY,
                            items: { type: Type.STRING }
                          },
                          description: { type: Type.STRING },
                          hours: { type: Type.INTEGER }
                        },
                        required: ['title', 'hours']
                      }
                    }
                  },
                  required: ['unitNumber', 'title', 'topics']
                }
              }
            },
            required: ['isReadableSyllabus', 'units']
          }
        }
      }),
      SYLLABUS_GEMINI_TIMEOUT_MS,
      'Syllabus Extraction'
    );

    const text = response.text || '';
    let parsed: any;
    try {
      parsed = JSON.parse(text);
    } catch {
      return {
        statusCode: 422,
        body: {
          ok: false,
          error: 'Could not parse structured syllabus data from the image. Please try a clearer image.'
        }
      };
    }

    const normalized = normalizeAndValidateExtractedData(parsed);
    if (!normalized.ok || !normalized.data) {
      return {
        statusCode: 422,
        body: {
          ok: false,
          error: normalized.error || 'Could not extract structured syllabus content.'
        }
      };
    }

    return {
      statusCode: 200,
      body: {
        ok: true,
        data: normalized.data
      }
    };
  } catch (err: any) {
    if (err instanceof AiTimeoutError) {
      return {
        statusCode: 504,
        body: {
          ok: false,
          code: 'AI_TIMEOUT',
          error: 'Syllabus extraction timed out. Please try again with a smaller or clearer image.'
        }
      };
    }
    console.error('[SyllabusExtraction] Gemini Vision processing failed:', {
      model: SYLLABUS_VISION_MODEL,
      status: Number(err?.status) || err?.statusCode || undefined,
      code: err?.code || err?.statusText || undefined,
      message: typeof err?.message === 'string' ? err.message.slice(0, 300) : 'Unknown error'
    });
    const upstreamStatus = Number(err?.status) || 502;
    if (upstreamStatus === 429) {
      return {
        statusCode: 429,
        body: {
          ok: false,
          error: 'AI vision rate limit reached. Please wait a moment and try again.'
        }
      };
    }
    if (upstreamStatus === 503) {
      return {
        statusCode: 503,
        body: {
          ok: false,
          error: 'AI vision model is temporarily busy (503). Please try again in a moment.'
        }
      };
    }
    if (upstreamStatus === 404) {
      return {
        statusCode: 502,
        body: {
          ok: false,
          error: `Configured AI vision model (${SYLLABUS_VISION_MODEL}) is unavailable for this API key.`
        }
      };
    }
    return {
      statusCode: 502,
      body: {
        ok: false,
        error: 'Failed to process syllabus image with AI vision. Please try again in a moment.'
      }
    };
  }
}
