/**
 * Shared institutional Academic Section source of truth.
 * Strictly permits Section A and Section B across the entire application.
 */
export const ACADEMIC_SECTIONS = ['A', 'B'] as const;

export type AcademicSection = (typeof ACADEMIC_SECTIONS)[number];
export type AcademicSectionCode = AcademicSection;

export const ACADEMIC_SECTION_LABELS = ['Section A', 'Section B'] as const;
export type AcademicSectionLabel = (typeof ACADEMIC_SECTION_LABELS)[number];

/**
 * Normalizes a stored/input section string ("A", "a", "Section A", "Sec A", etc.)
 * into a canonical section code ('A' | 'B'), or returns null if invalid (e.g. 'C', 'D', '').
 */
export function normalizeValidAcademicSection(raw?: string | null): AcademicSection | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const stripped = trimmed
    .replace(/^section\s+/i, '')
    .replace(/^sec\.?\s+/i, '')
    .trim()
    .toUpperCase();

  return ACADEMIC_SECTIONS.includes(stripped as AcademicSection)
    ? (stripped as AcademicSection)
    : null;
}

/**
 * Returns true if the provided string represents valid Section A or Section B.
 */
export function isValidAcademicSection(raw?: string | null): boolean {
  return normalizeValidAcademicSection(raw) !== null;
}

/**
 * Formats a canonical section code ('A' | 'B') into 'Section A' | 'Section B'.
 */
export function formatAcademicSectionLabel(section: AcademicSection): AcademicSectionLabel {
  return `Section ${section}`;
}

/**
 * Normalizes any valid section string ("A", "Section A", "b", "Sec B")
 * into 'Section A' | 'Section B', or returns null when invalid.
 */
export function toAcademicSectionLabelIfValid(raw?: string | null): AcademicSectionLabel | null {
  const code = normalizeValidAcademicSection(raw);
  return code ? formatAcademicSectionLabel(code) : null;
}

/**
 * Resolves valid selectable section options strictly within ['A', 'B'] / ['Section A', 'Section B'].
 * Ignores any legacy/stale values such as 'C' or 'D'.
 */
export function getRestrictedSectionOptions(format: 'code' | 'label' = 'label'): string[] {
  return format === 'code'
    ? [...ACADEMIC_SECTIONS]
    : ACADEMIC_SECTIONS.map(formatAcademicSectionLabel);
}
