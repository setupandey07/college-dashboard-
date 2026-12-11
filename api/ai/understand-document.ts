import type { VercelRequest, VercelResponse } from "@vercel/node";
import { GoogleGenAI } from "@google/genai";
import { HttpAuthError, verifyAcademicUser } from "../_lib/authProfile.ts";

const MAX_PAGES_PER_BATCH = 8;
const MAX_TOTAL_CHARS_PER_BATCH = 45000;
const MODEL_NAME = "gemini-3.5-flash-lite";

type TargetType = "auto" | "timetable" | "syllabus";
type ConfidenceLevel = "high" | "medium" | "low";

interface InputPage {
  pageNumber: number;
  text: string;
  extractionMethod?: string;
}

const VALID_DAYS = new Set([
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
]);

function normalizeString(val: unknown, maxLen = 300): string {
  return typeof val === "string" ? val.trim().slice(0, maxLen) : "";
}

function normalizeConfidence(val: unknown): ConfidenceLevel {
  if (val === "high" || val === "medium" || val === "low") return val;
  return "medium";
}

function normalizePageNumber(val: unknown, fallback = 1): number {
  const num = Number(val);
  return Number.isInteger(num) && num >= 1 ? num : fallback;
}

function normalizeStringArray(val: unknown, maxItems = 20): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((item) => normalizeString(item, 200))
    .filter(Boolean)
    .slice(0, maxItems);
}

const DOCUMENT_RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    documentType: {
      type: "string",
      enum: ["timetable", "syllabus", "unknown"],
    },
    confidence: {
      type: "string",
      enum: ["high", "medium", "low"],
    },
    warnings: {
      type: "array",
      items: { type: "string" },
    },
    timetable: {
      type: "object",
      nullable: true,
      properties: {
        department: { type: "string" },
        semester: { type: "number", nullable: true },
        academicYear: { type: "string" },
        entries: {
          type: "array",
          items: {
            type: "object",
            properties: {
              department: { type: "string" },
              semester: { type: "number", nullable: true },
              academicYear: { type: "string" },
              section: { type: "string" },
              day: { type: "string" },
              startTime: { type: "string" },
              endTime: { type: "string" },
              subjectName: { type: "string" },
              subjectCode: { type: "string" },
              facultyName: { type: "string" },
              room: { type: "string" },
              type: {
                type: "string",
                enum: ["theory", "lab", "integrated", "break"],
              },
              sourcePage: { type: "integer" },
              confidence: {
                type: "string",
                enum: ["high", "medium", "low"],
              },
              uncertainFields: {
                type: "array",
                items: { type: "string" },
              },
            },
            required: ["day", "startTime", "endTime", "subjectName", "type", "sourcePage"],
          },
        },
      },
      required: ["entries"],
    },
    syllabus: {
      type: "object",
      nullable: true,
      properties: {
        subjectName: { type: "string" },
        subjectCode: { type: "string" },
        units: {
          type: "array",
          items: {
            type: "object",
            properties: {
              unitNumber: { type: "integer" },
              unitName: { type: "string" },
              description: { type: "string" },
              plannedHours: { type: "number", nullable: true },
              sourcePage: { type: "integer" },
              confidence: {
                type: "string",
                enum: ["high", "medium", "low"],
              },
              uncertainFields: {
                type: "array",
                items: { type: "string" },
              },
              topics: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    topicName: { type: "string" },
                    subtopics: {
                      type: "array",
                      items: { type: "string" },
                    },
                    description: { type: "string" },
                    hours: { type: "number", nullable: true },
                    sourcePage: { type: "integer" },
                    confidence: {
                      type: "string",
                      enum: ["high", "medium", "low"],
                    },
                    uncertainFields: {
                      type: "array",
                      items: { type: "string" },
                    },
                  },
                  required: ["topicName", "sourcePage"],
                },
              },
            },
            required: ["unitNumber", "unitName", "topics", "sourcePage"],
          },
        },
      },
      required: ["units"],
    },
  },
  required: ["documentType", "confidence", "warnings"],
};

function validateSourcePage(
  rawPage: unknown,
  validPages: Set<number>,
  defaultPage: number,
  uncertainFields: string[],
  warnings: string[],
  itemLabel: string
): number {
  const num = Number(rawPage);
  if (Number.isInteger(num) && validPages.has(num)) {
    return num;
  }
  if (!uncertainFields.includes("sourcePage")) {
    uncertainFields.push("sourcePage");
  }
  warnings.push(
    `Invalid sourcePage (${String(rawPage ?? "missing")}) on ${itemLabel}; defaulted to page ${defaultPage}.`
  );
  return defaultPage;
}

function sanitizeAiResult(raw: any, validPageNumbers: number[]) {
  const defaultPage = validPageNumbers[0] || 1;
  const validPages = new Set(validPageNumbers);

  const documentType =
    raw?.documentType === "timetable" || raw?.documentType === "syllabus"
      ? raw.documentType
      : "unknown";

  const confidence = normalizeConfidence(raw?.confidence);
  const warnings = normalizeStringArray(raw?.warnings, 30);

  let timetable: any = null;
  if (raw?.timetable && Array.isArray(raw.timetable.entries)) {
    timetable = {
      department: normalizeString(raw.timetable.department, 80),
      semester:
        Number.isFinite(Number(raw.timetable.semester)) && Number(raw.timetable.semester) > 0
          ? Number(raw.timetable.semester)
          : undefined,
      academicYear: normalizeString(raw.timetable.academicYear, 40),
      entries: raw.timetable.entries.slice(0, 300).map((entry: any, eIdx: number) => {
        const rawDay = normalizeString(entry?.day, 20);
        const day = VALID_DAYS.has(rawDay) ? rawDay : rawDay || "Monday";
        const type =
          entry?.type === "lab" || entry?.type === "integrated" || entry?.type === "break"
            ? entry.type
            : "theory";
        const uncertainFields = normalizeStringArray(entry?.uncertainFields, 15);
        const sourcePage = validateSourcePage(
          entry?.sourcePage,
          validPages,
          defaultPage,
          uncertainFields,
          warnings,
          `timetable entry #${eIdx + 1}`
        );
        return {
          department: normalizeString(entry?.department, 80),
          semester:
            Number.isFinite(Number(entry?.semester)) && Number(entry?.semester) > 0
              ? Number(entry.semester)
              : undefined,
          academicYear: normalizeString(entry?.academicYear, 40),
          section: normalizeString(entry?.section, 40),
          day,
          startTime: normalizeString(entry?.startTime, 20),
          endTime: normalizeString(entry?.endTime, 20),
          subjectName: normalizeString(entry?.subjectName, 160),
          subjectCode: normalizeString(entry?.subjectCode, 40),
          facultyName: normalizeString(entry?.facultyName, 120),
          room: normalizeString(entry?.room, 60),
          type,
          sourcePage,
          confidence: normalizeConfidence(entry?.confidence),
          uncertainFields,
        };
      }),
    };
  }

  let syllabus: any = null;
  if (raw?.syllabus && Array.isArray(raw.syllabus.units)) {
    let emptyTopicsRemoved = 0;
    let duplicateTopicsRemoved = 0;

    syllabus = {
      subjectName: normalizeString(raw.syllabus.subjectName, 160),
      subjectCode: normalizeString(raw.syllabus.subjectCode, 40),
      units: raw.syllabus.units.slice(0, 40).map((unit: any, uIdx: number) => {
        const unitNumber =
          Number.isInteger(Number(unit?.unitNumber)) && Number(unit.unitNumber) > 0
            ? Number(unit.unitNumber)
            : uIdx + 1;
        const unitName = normalizeString(unit?.unitName, 200);
        const unitUncertainFields = normalizeStringArray(unit?.uncertainFields, 15);
        const unitSourcePage = validateSourcePage(
          unit?.sourcePage,
          validPages,
          defaultPage,
          unitUncertainFields,
          warnings,
          `Unit ${unitNumber}`
        );

        const rawTopics = Array.isArray(unit?.topics) ? unit.topics.slice(0, 100) : [];
        const dedupedTopics: any[] = [];
        const seenTopicMap = new Map<string, number>();

        for (const topic of rawTopics) {
          const topicName = normalizeString(topic?.topicName, 250);
          if (!topicName) {
            emptyTopicsRemoved += 1;
            continue;
          }

          const topicUncertainFields = normalizeStringArray(topic?.uncertainFields, 15);
          const topicSourcePage = validateSourcePage(
            topic?.sourcePage,
            validPages,
            unitSourcePage,
            topicUncertainFields,
            warnings,
            `Unit ${unitNumber} topic "${topicName}"`
          );

          const subtopics = normalizeStringArray(topic?.subtopics, 30);
          const key = topicName.toLowerCase();
          const existingIdx = seenTopicMap.get(key);

          if (existingIdx !== undefined) {
            duplicateTopicsRemoved += 1;
            const existing = dedupedTopics[existingIdx];
            const existingSubs = new Set(existing.subtopics.map((s: string) => s.toLowerCase()));
            for (const sub of subtopics) {
              if (!existingSubs.has(sub.toLowerCase())) {
                existingSubs.add(sub.toLowerCase());
                existing.subtopics.push(sub);
              }
            }
            continue;
          }

          seenTopicMap.set(key, dedupedTopics.length);
          dedupedTopics.push({
            topicName,
            subtopics,
            description: normalizeString(topic?.description, 500),
            hours:
              Number.isFinite(Number(topic?.hours)) && Number(topic.hours) > 0
                ? Number(topic.hours)
                : undefined,
            sourcePage: topicSourcePage,
            confidence: normalizeConfidence(topic?.confidence),
            uncertainFields: topicUncertainFields,
          });
        }

        if (dedupedTopics.length === 0) {
          warnings.push(`Unit ${unitNumber} (${unitName || "Untitled"}) has no valid topics.`);
        }

        return {
          unitNumber,
          unitName,
          description: normalizeString(unit?.description, 600),
          plannedHours:
            Number.isFinite(Number(unit?.plannedHours)) && Number(unit.plannedHours) > 0
              ? Number(unit.plannedHours)
              : undefined,
          sourcePage: unitSourcePage,
          confidence: normalizeConfidence(unit?.confidence),
          uncertainFields: unitUncertainFields,
          topics: dedupedTopics,
        };
      }),
    };

    if (emptyTopicsRemoved > 0) {
      warnings.push(`Removed ${emptyTopicsRemoved} empty topic entr${emptyTopicsRemoved === 1 ? "y" : "ies"}.`);
    }
    if (duplicateTopicsRemoved > 0) {
      warnings.push(`Merged ${duplicateTopicsRemoved} duplicate topic entr${duplicateTopicsRemoved === 1 ? "y" : "ies"}.`);
    }
  }

  return {
    documentType,
    confidence,
    warnings: warnings.slice(0, 40),
    timetable,
    syllabus,
  };
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const { profile } = await verifyAcademicUser(req);

    const allowedRoles = ["admin", "hod", "faculty"];
    if (!allowedRoles.includes(profile?.role)) {
      return res.status(403).json({
        error: "You do not have permission to use AI document intelligence",
      });
    }

    const { targetType = "auto", pages, context } = req.body ?? {};
    const validTarget: TargetType =
      targetType === "timetable" || targetType === "syllabus" ? targetType : "auto";

    if (validTarget === "timetable" && profile.role !== "admin") {
      return res.status(403).json({
        error: "Only administrators can run AI timetable generation",
      });
    }

    if (!Array.isArray(pages) || pages.length === 0) {
      return res.status(400).json({ error: "At least one extracted page is required" });
    }

    if (pages.length > MAX_PAGES_PER_BATCH) {
      return res.status(400).json({
        error: `Too many pages in one batch (maximum ${MAX_PAGES_PER_BATCH} pages per request)`,
      });
    }

    const sanitizedPages: InputPage[] = [];
    let totalChars = 0;
    for (const p of pages) {
      const pageNumber = normalizePageNumber(p?.pageNumber, 1);
      const text = typeof p?.text === "string" ? p.text.trim() : "";
      totalChars += text.length;
      if (totalChars > MAX_TOTAL_CHARS_PER_BATCH) {
        return res.status(400).json({
          error: `Batch text exceeds ${MAX_TOTAL_CHARS_PER_BATCH} character limit`,
        });
      }
      sanitizedPages.push({
        pageNumber,
        text,
        extractionMethod: normalizeString(p?.extractionMethod, 40),
      });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({
        error: "Server AI provider is not configured (missing GEMINI_API_KEY).",
      });
    }

    const ai = new GoogleGenAI({ apiKey });

    const contextSummary =
      context && typeof context === "object"
        ? JSON.stringify({
            departmentCode: normalizeString(context.departmentCode, 40),
            semester: context.semester ? Number(context.semester) : undefined,
            academicYear: normalizeString(context.academicYear, 40),
            sectionName: normalizeString(context.sectionName, 40),
            subjectName: normalizeString(context.subjectName, 160),
            subjectCode: normalizeString(context.subjectCode, 40),
          })
        : "{}";

    const pagesText = sanitizedPages
      .map((p) => `--- PAGE ${p.pageNumber} (${p.extractionMethod || "ocr"}) ---\n${p.text}`)
      .join("\n\n");

    const systemInstruction = `You are AcademicCore's Document Intelligence parser for college academic documents.
Target parsing mode: "${validTarget}".
Optional user context: ${contextSummary}.

STRICT RULES:
1. Extract ONLY facts explicitly supported by the provided document text.
2. NEVER invent missing faculty names, room numbers, subject codes, times, units, or topics. Leave missing fields as "" (empty string) and list their field names in "uncertainFields".
3. Preserve "sourcePage" using the exact "--- PAGE N ---" number where each entry/unit/topic appeared.
4. For timetables:
   - Normalize day names to Monday, Tuesday, Wednesday, Thursday, Friday, or Saturday.
   - Normalize times to 24h HH:MM format when possible (e.g. "09:00", "14:00"). If ambiguous, keep the source string and add "startTime"/"endTime" to "uncertainFields" and set confidence="low".
   - Identify theory, lab, integrated, or break slots. Do not split a single table row erroneously.
5. For syllabi:
   - Distinguish the broad unit heading ("unitName", e.g., "Linear Data Structures") from its individual syllabus topics.
   - NEVER collapse an entire unit paragraph into a single topic. Split comma-separated, semicolon-separated, bulleted, or sentence-separated concepts into individual entries in "topics[]" in their exact original order.
   - Extract "subtopics[]" ONLY when the source explicitly groups sub-items under a topic (e.g., "Arrays: Representation, Operations, Applications" -> topicName: "Arrays", subtopics: ["Representation", "Operations", "Applications"]).
   - Do NOT force artificial subtopics when the source has flat topics; leave "subtopics": [].
   - Keep "description" on a topic empty unless the source explicitly gives an explanatory note separate from the topic/subtopic names.
   - Preserve "plannedHours" / "hours" only if stated in the source.
6. If the text is unreadable or does not match a timetable or syllabus, set documentType="unknown" and explain why in "warnings".`;

    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents: `${systemInstruction}\n\nDOCUMENT PAGES:\n${pagesText}`,
      config: {
        responseMimeType: "application/json",
        responseJsonSchema: DOCUMENT_RESPONSE_JSON_SCHEMA,
        temperature: 0.1,
      },
    });

    const rawText = response.text;
    if (!rawText) {
      return res.status(502).json({ error: "AI model returned an empty response" });
    }

    let parsed: any;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return res.status(502).json({ error: "AI model returned invalid JSON" });
    }

    const sanitized = sanitizeAiResult(
      parsed,
      sanitizedPages.map((p) => p.pageNumber)
    );

    return res.status(200).json(sanitized);
  } catch (error: any) {
    if (error instanceof HttpAuthError) {
      return res.status(error.status).json({ error: error.message });
    }

    const numericStatus = Number(error?.status);
    const is503 =
      numericStatus === 503 ||
      error?.status === "UNAVAILABLE" ||
      (typeof error?.message === "string" && error.message.includes("503"));
    const status = is503 ? 503 : Number.isInteger(numericStatus) && numericStatus >= 400 ? numericStatus : 500;

    const retryAfterHeader =
      typeof error?.headers?.get === "function"
        ? error.headers.get("retry-after")
        : error?.headers?.["retry-after"];
    if (typeof retryAfterHeader === "string" && retryAfterHeader.trim()) {
      res.setHeader("Retry-After", retryAfterHeader.trim());
    }

    if (status === 503) {
      console.warn("[understand-document] Transient AI error: HTTP 503 UNAVAILABLE");
      return res.status(503).json({
        error: "Gemini AI model is temporarily experiencing high demand (503). Please retry shortly.",
      });
    }

    if (status === 429) {
      console.warn("[understand-document] Transient AI error: HTTP 429 RATE_LIMITED");
      return res.status(429).json({
        error: "AI rate limit reached (429). Please wait a moment and retry.",
      });
    }

    console.error(`[understand-document] AI request failed with HTTP ${status}`);
    if (status >= 400 && status < 500) {
      return res.status(status).json({
        error: `AI provider rejected the request (HTTP ${status}).`,
      });
    }

    return res.status(500).json({
      error: "Failed to analyze document with AI provider",
    });
  }
}
