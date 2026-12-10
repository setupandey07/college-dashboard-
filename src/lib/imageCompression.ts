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
