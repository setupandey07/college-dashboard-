/**
 * Gentle, math-safe image preprocessing for scanned PDF pages and uploaded images:
 * 1. Luminance grayscale conversion
 * 2. Percentile contrast stretching (preserves thin math strokes without harsh binarization)
 * 3. Lightweight projection-based deskewing for slightly tilted scans (-3° to +3°)
 */

function estimateSkewAngleDeg(
  gray: Uint8ClampedArray,
  width: number,
  height: number
): number {
  // Downsample to max ~400px wide for fast skew estimation
  const scale = Math.min(1, 400 / Math.max(width, height));
  const sw = Math.max(32, Math.floor(width * scale));
  const sh = Math.max(32, Math.floor(height * scale));

  const small = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y += 1) {
    const sy = Math.min(height - 1, Math.floor(y / scale));
    for (let x = 0; x < sw; x += 1) {
      const sx = Math.min(width - 1, Math.floor(x / scale));
      // Ink darkness (255 - gray)
      small[y * sw + x] = 255 - gray[sy * width + sx];
    }
  }

  const scoreAngle = (deg: number): number => {
    const rad = (deg * Math.PI) / 180;
    const tanA = Math.tan(rad);
    const rowSums = new Float64Array(sh);
    const cx = sw / 2;
    const cy = sh / 2;

    for (let y = 0; y < sh; y += 2) {
      for (let x = 0; x < sw; x += 2) {
        const val = small[y * sw + x];
        if (val < 30) continue;
        const ny = Math.round(y - (x - cx) * tanA + (cy - cy));
        if (ny >= 0 && ny < sh) {
          rowSums[ny] += val;
        }
      }
    }

    let sumSq = 0;
    for (let i = 0; i < sh; i += 1) {
      sumSq += rowSums[i] * rowSums[i];
    }
    return sumSq;
  };

  const zeroScore = scoreAngle(0);
  let bestAngle = 0;
  let bestScore = zeroScore;

  for (let deg = -3.0; deg <= 3.0; deg += 0.5) {
    if (Math.abs(deg) < 0.25) continue;
    const s = scoreAngle(deg);
    if (s > bestScore) {
      bestScore = s;
      bestAngle = deg;
    }
  }

  // Only deskew if variance improves meaningfully (> 8%) to avoid unnecessary resampling
  if (Math.abs(bestAngle) >= 0.5 && bestScore > zeroScore * 1.08) {
    return bestAngle;
  }
  return 0;
}

function createWorkingCanvas(width: number, height: number): {
  canvas: OffscreenCanvas | HTMLCanvasElement;
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
  toBlob: () => Promise<Blob>;
} {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize OffscreenCanvas 2D context.');
    return {
      canvas,
      ctx,
      toBlob: () => canvas.convertToBlob({ type: 'image/png' }),
    };
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not initialize Canvas 2D context.');
  return {
    canvas,
    ctx,
    toBlob: () =>
      new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode preprocessed image.'))),
          'image/png'
        );
      }),
  };
}

export async function preprocessImageForOcr(blob: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== 'function') {
    return blob;
  }

  const bitmap = await createImageBitmap(blob);
  const width = bitmap.width;
  const height = bitmap.height;

  const work = createWorkingCanvas(width, height);
  try {
    work.ctx.fillStyle = '#ffffff';
    work.ctx.fillRect(0, 0, width, height);
    work.ctx.drawImage(bitmap, 0, 0);
  } finally {
    bitmap.close();
  }

  const imgData = work.ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  const pixelCount = width * height;
  const gray = new Uint8ClampedArray(pixelCount);
  const hist = new Uint32Array(256);

  // 1. Convert to luminance grayscale and build histogram
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    const luma = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    gray[p] = luma;
    hist[luma] += 1;
  }

  // 2. Percentile contrast stretch (2% dark floor, 96% white background normalization)
  let lowCut = 0;
  let highCut = 255;
  let acc = 0;
  const lowTarget = pixelCount * 0.015;
  const highTarget = pixelCount * 0.96;

  for (let v = 0; v < 256; v += 1) {
    acc += hist[v];
    if (acc <= lowTarget) lowCut = v;
    if (acc <= highTarget) highCut = v;
  }

  const range = Math.max(20, highCut - lowCut);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    const stretched = Math.max(0, Math.min(255, Math.round(((gray[p] - lowCut) * 255) / range)));
    // Push near-white background (> 235) cleanly to 255 without harsh binarization
    const finalVal = stretched > 235 ? 255 : stretched;
    gray[p] = finalVal;
    data[i] = finalVal;
    data[i + 1] = finalVal;
    data[i + 2] = finalVal;
    data[i + 3] = 255;
  }

  work.ctx.putImageData(imgData, 0, 0);

  // 3. Deskew if a clear tilt is detected
  const skewDeg = estimateSkewAngleDeg(gray, width, height);
  if (skewDeg !== 0) {
    const rotated = createWorkingCanvas(width, height);
    try {
      rotated.ctx.fillStyle = '#ffffff';
      rotated.ctx.fillRect(0, 0, width, height);
      rotated.ctx.translate(width / 2, height / 2);
      rotated.ctx.rotate((-skewDeg * Math.PI) / 180);
      rotated.ctx.drawImage(work.canvas as any, -width / 2, -height / 2);
      const outBlob = await rotated.toBlob();
      return outBlob;
    } finally {
      rotated.canvas.width = 0;
      rotated.canvas.height = 0;
      work.canvas.width = 0;
      work.canvas.height = 0;
    }
  }

  try {
    return await work.toBlob();
  } finally {
    work.canvas.width = 0;
    work.canvas.height = 0;
  }
}
