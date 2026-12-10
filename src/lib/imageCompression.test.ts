import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compressImageForUpload,
  computeScaledDimensions,
  DEFAULT_MIN_COMPRESS_BYTES,
  isStorageFallbackError,
  shouldCompressImageFile
} from './imageCompression';

test('computeScaledDimensions preserves aspect ratio and bounds max side cleanly', () => {
  assert.deepEqual(computeScaledDimensions(3200, 1600, 1600), { width: 1600, height: 800 });
  assert.deepEqual(computeScaledDimensions(1800, 3600, 1600), { width: 800, height: 1600 });
  assert.deepEqual(computeScaledDimensions(2000, 2000, 1600), { width: 1600, height: 1600 });
  assert.deepEqual(computeScaledDimensions(1200, 900, 1600), { width: 1200, height: 900 });
  assert.deepEqual(computeScaledDimensions(0, 1000, 1600), { width: 0, height: 0 });
  assert.deepEqual(computeScaledDimensions(-10, 500, 1600), { width: 0, height: 0 });
});

test('shouldCompressImageFile skips PDFs, SVGs, GIFs, and files under 180 KB', () => {
  assert.equal(shouldCompressImageFile({ type: 'application/pdf', size: 2_000_000 }), false);
  assert.equal(shouldCompressImageFile({ type: 'image/svg+xml', size: 500_000 }), false);
  assert.equal(shouldCompressImageFile({ type: 'image/gif', size: 900_000 }), false);
  assert.equal(shouldCompressImageFile({ type: 'text/plain', size: 500_000 }), false);
  assert.equal(shouldCompressImageFile({ type: 'image/jpeg', size: DEFAULT_MIN_COMPRESS_BYTES - 1 }), false);

  assert.equal(shouldCompressImageFile({ type: 'image/jpeg', size: DEFAULT_MIN_COMPRESS_BYTES }), true);
  assert.equal(shouldCompressImageFile({ type: 'image/png', size: 900_000 }), true);
  assert.equal(shouldCompressImageFile({ type: 'image/webp', size: 400_000 }), true);
});

test('compressImageForUpload passes PDFs, small files, and non-browser environments back untouched', async () => {
  const pdfBytes = new Uint8Array(300 * 1024);
  const pdfFile = new File([pdfBytes], 'medical_certificate.pdf', { type: 'application/pdf' });
  const outPdf = await compressImageForUpload(pdfFile);
  assert.equal(outPdf, pdfFile);

  const smallImg = new File([new Uint8Array(50 * 1024)], 'small.jpg', { type: 'image/jpeg' });
  const outSmall = await compressImageForUpload(smallImg);
  assert.equal(outSmall, smallImg);

  // Large raster image in Node (no DOM canvas) must fall back safely to original File without throwing
  const largeImg = new File([new Uint8Array(300 * 1024)], 'photo.png', { type: 'image/png' });
  const outFallback = await compressImageForUpload(largeImg);
  assert.equal(outFallback, largeImg);
});

test('isStorageFallbackError identifies unprovisioned bucket and retry failures safely', () => {
  assert.equal(isStorageFallbackError({ code: 'storage/unknown', message: 'HTTP 404' }), true);
  assert.equal(isStorageFallbackError({ code: 'storage/bucket-not-found' }), true);
  assert.equal(isStorageFallbackError({ code: 'storage/retry-limit-exceeded' }), true);
  assert.equal(isStorageFallbackError({ code: 'storage/unauthorized', message: 'Missing permission' }), false);
});
