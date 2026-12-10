export interface ImageCompressionOptions {
  maxDimension?: number;
  quality?: number;
  minBytes?: number;
  outputMimeType?: 'image/webp' | 'image/jpeg';
}

export const DEFAULT_MAX_IMAGE_DIMENSION = 1600;
export const DEFAULT_IMAGE_QUALITY = 0.78;
export const DEFAULT_MIN_COMPRESS_BYTES = 180 * 1024; // 180 KB

const SKIPPED_MIME_TYPES = new Set(['application/pdf', 'image/svg+xml', 'image/gif']);

/**
 * Computes proportional target dimensions bounded by `maxDimension`.
 */
export function computeScaledDimensions(
  width: number,
  height: number,
  maxDimension = DEFAULT_MAX_IMAGE_DIMENSION
): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 0, height: 0 };
  }
  const safeMax = Number.isFinite(maxDimension) && maxDimension > 0 ? maxDimension : DEFAULT_MAX_IMAGE_DIMENSION;
  const maxSide = Math.max(width, height);
  if (maxSide <= safeMax) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = safeMax / maxSide;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale))
  };
}

/**
 * Returns true only for raster image uploads large enough to benefit from client-side compression.
 */
export function shouldCompressImageFile(
  file: Pick<File, 'type' | 'size'>,
  minBytes = DEFAULT_MIN_COMPRESS_BYTES
): boolean {
  const mime = (file?.type || '').trim().toLowerCase();
  if (!mime.startsWith('image/') || SKIPPED_MIME_TYPES.has(mime)) {
    return false;
  }
  return Number(file.size) >= minBytes;
}

function buildCompressedFileName(originalName: string, targetMime: 'image/webp' | 'image/jpeg'): string {
  const clean = (originalName || 'upload').trim() || 'upload';
  const ext = targetMime === 'image/webp' ? 'webp' : 'jpg';
  const dotIdx = clean.lastIndexOf('.');
  const stem = dotIdx > 0 ? clean.slice(0, dotIdx) : clean;
  return `${stem}.${ext}`;
}

/**
 * Browser-safe image compressor using an offscreen `<canvas>`.
 * - Skips PDFs, SVGs, GIFs, non-images, and files smaller than `180 KB`.
 * - Scales down to max `1600px` and encodes at quality `0.78`.
 * - Returns the original `File` unchanged if compression is larger or canvas APIs are unavailable.
 */
export async function compressImageForUpload(
  file: File,
  options: ImageCompressionOptions = {}
): Promise<File> {
  const maxDimension = options.maxDimension ?? DEFAULT_MAX_IMAGE_DIMENSION;
  const quality = options.quality ?? DEFAULT_IMAGE_QUALITY;
  const minBytes = options.minBytes ?? DEFAULT_MIN_COMPRESS_BYTES;

  if (!shouldCompressImageFile(file, minBytes)) {
    return file;
  }

  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    typeof Image === 'undefined'
  ) {
    return file;
  }

  const inputMime = (file.type || '').toLowerCase();
  const preferredMime: 'image/webp' | 'image/jpeg' =
    options.outputMimeType || (inputMime === 'image/jpeg' || inputMime === 'image/jpg' ? 'image/jpeg' : 'image/webp');

  let objectUrl = '';
  try {
    objectUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode image for compression.'));
      el.src = objectUrl;
    });

    const target = computeScaledDimensions(img.naturalWidth || img.width, img.naturalHeight || img.height, maxDimension);
    if (target.width <= 0 || target.height <= 0) {
      return file;
    }

    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return file;
    }

    // Fill white background before JPEG encoding so transparent PNGs never turn black
    if (preferredMime === 'image/jpeg') {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, target.width, target.height);
    }

    ctx.drawImage(img, 0, 0, target.width, target.height);

    const encodedBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((blob) => resolve(blob), preferredMime, quality);
    });

    if (!encodedBlob || encodedBlob.size >= file.size) {
      return file;
    }

    return new File([encodedBlob], buildCompressedFileName(file.name, preferredMime), {
      type: encodedBlob.type || preferredMime,
      lastModified: Date.now()
    });
  } catch {
    return file;
  } finally {
    if (objectUrl && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore URL cleanup error
      }
    }
  }
}

export const MAX_FIRESTORE_INLINE_DATA_URL_CHARS = 420 * 1024; // ~420 KB, safely under Firestore 1 MB doc cap

/**
 * Returns true if a Firebase Storage upload failure looks like an unprovisioned/unreachable bucket,
 * timeout, or CORS/network restriction where compact Firestore fallback should handle the upload.
 */
export function isStorageFallbackError(err: unknown): boolean {
  const code = String((err as any)?.code || '').toLowerCase();
  const msg = String((err as any)?.message || err || '').toLowerCase();

  if (
    code === 'storage/unknown' ||
    code === 'storage/bucket-not-found' ||
    code === 'storage/project-not-found' ||
    code === 'storage/retry-limit-exceeded' ||
    code === 'storage/canceled'
  ) {
    return true;
  }

  return (
    msg.includes('storage/unknown') ||
    msg.includes('bucket') ||
    msg.includes('404') ||
    msg.includes('network') ||
    msg.includes('cors') ||
    msg.includes('retry limit')
  );
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      reject(new Error('FileReader is unavailable in this environment.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Unable to read file as data URL.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Produces a compact `data:` URL sized safely under Firestore's 1 MB document limit.
 * Compresses raster images progressively via `<canvas>`.
 */
export async function fileToCompactDataUrl(
  file: File,
  maxChars = MAX_FIRESTORE_INLINE_DATA_URL_CHARS
): Promise<string> {
  const mime = (file.type || '').toLowerCase();

  if (!mime.startsWith('image/') || mime === 'image/svg+xml') {
    const rawDataUrl = await readBlobAsDataUrl(file);
    if (rawDataUrl.length <= maxChars) {
      return rawDataUrl;
    }
    throw new Error(
      'Cloud Storage bucket is not active yet. Please upload a JPG/PNG image or a PDF under 300 KB.'
    );
  }

  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    typeof Image === 'undefined'
  ) {
    const rawDataUrl = await readBlobAsDataUrl(file);
    if (rawDataUrl.length <= maxChars) return rawDataUrl;
    throw new Error('Image exceeds inline fallback size limit.');
  }

  let objectUrl = '';
  try {
    objectUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to load image for optimization.'));
      el.src = objectUrl;
    });

    const attempts: Array<[number, number]> = [
      [1200, 0.78],
      [960, 0.68],
      [720, 0.56],
      [540, 0.45],
      [400, 0.36]
    ];

    for (const [maxDim, quality] of attempts) {
      const target = computeScaledDimensions(
        img.naturalWidth || img.width,
        img.naturalHeight || img.height,
        maxDim
      );
      if (target.width <= 0 || target.height <= 0) break;

      const canvas = document.createElement('canvas');
      canvas.width = target.width;
      canvas.height = target.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) break;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, target.width, target.height);
      ctx.drawImage(img, 0, 0, target.width, target.height);

      const candidate = canvas.toDataURL('image/jpeg', quality);
      if (candidate.length <= maxChars) {
        return candidate;
      }
    }

    const rawFallback = await readBlobAsDataUrl(file);
    if (rawFallback.length <= maxChars) {
      return rawFallback;
    }
    throw new Error('Selected image is too large even after compression.');
  } finally {
    if (objectUrl && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore URL cleanup error
      }
    }
  }
}

/**
 * Safely opens either HTTPS URLs or `data:` URLs (converting `data:` to a Blob URL so browsers never block navigation).
 */
export function openStoredDocumentUrl(url: string): void {
  if (!url || typeof window === 'undefined') return;
  if (!url.startsWith('data:')) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }

  try {
    const commaIdx = url.indexOf(',');
    if (commaIdx === -1) return;
    const header = url.slice(5, commaIdx);
    const body = url.slice(commaIdx + 1);
    const mime = header.split(';')[0] || 'application/octet-stream';
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mime });
    const blobUrl = URL.createObjectURL(blob);
    window.open(blobUrl, '_blank', 'noopener,noreferrer');
    setTimeout(() => {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // ignore cleanup error
      }
    }, 60_000);
  } catch {
    // ignore malformed data URL
  }
}
