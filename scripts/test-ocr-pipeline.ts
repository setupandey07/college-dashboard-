import assert from 'node:assert/strict';
import {
  assessTextQuality,
  decodeHtmlEntities,
  isCorruptedChunk,
  isNoisyDiagramLine,
  normalizeExtractedText,
} from '../src/services/ocr/textNormalization';

// 1. HTML entity decoding (single, uppercase hex, double-encoded, named)
assert.equal(decodeHtmlEntities('&#x50;olarization'), 'Polarization');
assert.equal(decodeHtmlEntities('&#X50;olarization'), 'Polarization');
assert.equal(decodeHtmlEntities('&amp;#x50;olarization'), 'Polarization');
assert.equal(decodeHtmlEntities('Dielectric &amp; Loss &deg;C &plusmn;5%'), 'Dielectric & Loss °C ±5%');

// 2. Exact user sample string + paragraph/bullet preservation
const sampleInput = [
  '&#x50;olarization',
  '',
  'Polarization: Introduction to polarization in dielectrics.',
  '•   Dipole moment p = q * d',
  '1. Electronic polarization',
  '---> | / \\ ~ ^',
  '~/\\/\\/\\___ | | ->',
  'E = V / d',
  '',
  'Summary paragraph after blank line.',
].join('\n');

const normalized = normalizeExtractedText(sampleInput);
assert.ok(normalized.startsWith('Polarization\n\nPolarization:'), `Unexpected start: ${normalized}`);
assert.ok(normalized.includes('\n• Dipole moment p = q * d\n'), 'Bullet & equation lost');
assert.ok(normalized.includes('\n1. Electronic polarization\n'), 'Numbered list lost');
assert.ok(normalized.includes('\nE = V / d\n'), 'Equation was wrongly filtered');
assert.ok(!normalized.includes('--->'), 'Diagram arrow noise should be removed');
assert.ok(!normalized.includes('~/\\/\\/\\___'), 'Wave diagram noise should be removed');
assert.ok(normalized.includes('\n\nSummary paragraph after blank line.'), 'Paragraph break lost');

// 3. Line-level diagram filter safety on math & headings
assert.equal(isNoisyDiagramLine('P = ε₀ χ E'), false);
assert.equal(isNoisyDiagramLine('E = V / d'), false);
assert.equal(isNoisyDiagramLine('• Induced dipole'), false);
assert.equal(isNoisyDiagramLine('---> | / \\ ~'), true);
assert.equal(isNoisyDiagramLine('o'), true);

// 4. Quality assessment & chunk corruption checks
assert.equal(assessTextQuality('\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD abcdefghijklmnopqrstuvwxyz1234567890').usable, false);
assert.equal(assessTextQuality('Polarization in dielectrics occurs when an external electric field is applied.').usable, true);
assert.equal(isCorruptedChunk('| | / \\ _ - | |'), true);
assert.equal(isCorruptedChunk(normalized), false);

console.log('ALL OCR PIPELINE TESTS PASSED');
