const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  times: '×',
  divide: '÷',
  plusmn: '±',
  deg: '°',
  micro: 'µ',
  Omega: 'Ω',
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  theta: 'θ',
  lambda: 'λ',
  pi: 'π',
  sigma: 'σ',
  le: '≤',
  ge: '≥',
  ne: '≠',
  approx: '≈',
  infin: '∞',
  rarr: '→',
  larr: '←',
  harr: '↔',
};

/**
 * Decodes numeric (hex/decimal, case-insensitive) and common named HTML entities
 * such as `&#x50;` or double-encoded `&amp;#x50;`.
 */
export function decodeHtmlEntities(input: string): string {
  if (!input || !input.includes('&')) return input;

  let current = input;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = current
      .replace(/&#x([0-9a-fA-F]+);/gi, (_m, hex) => {
        const code = Number.parseInt(hex, 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : '';
      })
      .replace(/&#([0-9]+);/g, (_m, dec) => {
        const code = Number.parseInt(dec, 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : '';
      })
      .replace(/&([a-zA-Z]+);/g, (full, name) => NAMED_ENTITIES[name] ?? full);

    if (next === current || !next.includes('&')) {
      return next;
    }
    current = next;
  }

  return current;
}

const MATH_OR_EQUATION_RE = /[=±×÷≤≥≠≈∞∑∫µαβγθλσΩ°]/;
const LIST_ITEM_START_RE = /^([•\-*]|\d+[.)]|[a-zA-Z][.)])\s+/;

/**
 * Identifies isolated diagram/wave/arrow OCR garbage lines while preserving
 * legitimate headings, bullets, numbered items, and mathematical equations.
 */
export function isNoisyDiagramLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;

  // Never drop list items or lines containing mathematical equations/operators
  if (LIST_ITEM_START_RE.test(trimmed) || MATH_OR_EQUATION_RE.test(trimmed)) {
    return false;
  }

  const nonSpace = trimmed.replace(/\s+/g, '');
  const alnumCount = (nonSpace.match(/[a-zA-Z0-9]/g) || []).length;

  // Pure symbol/punctuation/arrow lines (e.g., "---> | / \ ~ ^")
  if (alnumCount === 0) {
    return true;
  }

  // Very short isolated 1-2 char diagram label/artifact unless it's a number/section marker
  if (nonSpace.length <= 2 && !/^\d+$/.test(nonSpace)) {
    return true;
  }

  // Longer lines dominated by non-alphanumeric diagram/wave symbols
  if (nonSpace.length >= 8 && alnumCount / nonSpace.length < 0.35) {
    return true;
  }

  return false;
}

/**
 * Normalizes extracted PDF/OCR text while preserving line/paragraph boundaries,
 * headings, bullets, equations, and table separators.
 */
export function normalizeExtractedText(raw: string): string {
  if (!raw) return '';

  let text = decodeHtmlEntities(raw);

  // Normalize ligatures and compatibility characters without altering math meaning.
  text = text.normalize('NFKC');

  // Normalize line endings and strip non-printable control characters (except \n and \t).
  text = text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');

  // Remove isolated Unicode replacement characters () without guessing missing letters.
  text = text.replace(/\s*\uFFFD+\s*/g, ' ').replace(/\uFFFD/g, '');

  // Clean each line individually so paragraph/list structure is preserved.
  const lines = text.split('\n').map((line) => {
    let cleaned = line.replace(/[ \t]+/g, ' ').trim();
    // Normalize common bullet glyphs at line start
    cleaned = cleaned.replace(/^[•◦▪▸►‣]\s*/, '• ');
    if (cleaned && isNoisyDiagramLine(cleaned)) {
      return '';
    }
    return cleaned;
  });

  // Collapse runs of 3+ blank lines down to a single blank line (\n\n).
  const resultLines: string[] = [];
  let consecutiveEmpty = 0;
  for (const line of lines) {
    if (!line) {
      consecutiveEmpty += 1;
      if (consecutiveEmpty <= 1 && resultLines.length > 0) {
        resultLines.push('');
      }
    } else {
      consecutiveEmpty = 0;
      resultLines.push(line);
    }
  }

  return resultLines.join('\n').trim();
}

export interface TextQualityAssessment {
  usable: boolean;
  nonSpaceLength: number;
  replacementCount: number;
  replacementRatio: number;
  alphanumericRatio: number;
}

/**
 * Evaluates whether a PDF.js native text layer is readable or should fall back to OCR.
 */
export function assessTextQuality(rawText: string): TextQualityAssessment {
  const decoded = decodeHtmlEntities(rawText || '');
  const replacementCount = (decoded.match(/\uFFFD/g) || []).length;
  const nonSpace = decoded.replace(/\s+/g, '');
  const nonSpaceLength = nonSpace.length;

  if (nonSpaceLength < 40) {
    return {
      usable: false,
      nonSpaceLength,
      replacementCount,
      replacementRatio: nonSpaceLength > 0 ? replacementCount / nonSpaceLength : 0,
      alphanumericRatio: 0,
    };
  }

  const replacementRatio = replacementCount / nonSpaceLength;
  const alnumCount = (nonSpace.match(/[a-zA-Z0-9]/g) || []).length;
  const alphanumericRatio = alnumCount / nonSpaceLength;

  const usable = replacementRatio <= 0.05 && alphanumericRatio >= 0.35;
  return {
    usable,
    nonSpaceLength,
    replacementCount,
    replacementRatio,
    alphanumericRatio,
  };
}

/**
 * Filters out severely corrupted diagram/OCR noise chunks so they don't pollute search.
 */
export function isCorruptedChunk(text: string): boolean {
  const nonSpace = text.replace(/\s+/g, '');
  if (nonSpace.length < 12) return true;

  const alnumCount = (nonSpace.match(/[a-zA-Z0-9]/g) || []).length;
  if (alnumCount < 5) return true;

  const alnumRatio = alnumCount / nonSpace.length;
  if (alnumRatio < 0.28) return true;

  return false;
}
