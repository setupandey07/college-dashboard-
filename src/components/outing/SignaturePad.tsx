import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Eraser,
  ImageUp,
  PenTool,
  Type as TypeIcon,
  Undo2,
} from 'lucide-react';

export type SignatureMode = 'type' | 'draw' | 'upload';

export interface SignaturePadProps {
  onChange: (signatureDataUrl: string | null) => void;
  disabled?: boolean;
  resetKey?: string | number;
  label?: string;
  defaultSignerName?: string;
  externalSignaturePreview?: string | null;
}

interface Point {
  x: number;
  y: number;
}

interface TypedFontPreset {
  id: string;
  label: string;
  fontFamily: string;
  fontWeight: string;
}

const TYPED_FONT_PRESETS: TypedFontPreset[] = [
  {
    id: 'dancing',
    label: 'Classic Script',
    fontFamily: '"Dancing Script", "Brush Script MT", "Segoe Script", cursive',
    fontWeight: '700',
  },
  {
    id: 'great-vibes',
    label: 'Formal Cursive',
    fontFamily: '"Great Vibes", "Brush Script MT", "Apple Chancery", cursive',
    fontWeight: '400',
  },
  {
    id: 'caveat',
    label: 'Modern Ink',
    fontFamily: '"Caveat", "Segoe Print", "Comic Sans MS", cursive',
    fontWeight: '700',
  },
];

const SIGNATURE_EXPORT_WIDTH = 460;
const SIGNATURE_EXPORT_HEIGHT = 140;
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // Strict < 2 MB limit
const INK_COLOR = '#0f172a';

function renderTypedSignaturePng(text: string, preset: TypedFontPreset): string | null {
  const clean = text.trim();
  if (!clean) return null;

  const canvas = document.createElement('canvas');
  canvas.width = SIGNATURE_EXPORT_WIDTH;
  canvas.height = SIGNATURE_EXPORT_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  let fontSize = preset.id === 'great-vibes' ? 54 : 48;
  const minFontSize = 20;
  const maxTextWidth = canvas.width - 48;

  while (fontSize > minFontSize) {
    ctx.font = `${preset.fontWeight} ${fontSize}px ${preset.fontFamily}`;
    if (ctx.measureText(clean).width <= maxTextWidth) break;
    fontSize -= 2;
  }

  ctx.font = `${preset.fontWeight} ${fontSize}px ${preset.fontFamily}`;
  ctx.fillStyle = INK_COLOR;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2 + 2);
  ctx.rotate(-0.02); // Subtle natural pen slant (~ -1.1 deg)
  ctx.fillText(clean, 0, 0);
  ctx.restore();

  return canvas.toDataURL('image/png');
}

function processUploadedSignatureImage(img: HTMLImageElement): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = SIGNATURE_EXPORT_WIDTH;
  canvas.height = SIGNATURE_EXPORT_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx || img.width <= 0 || img.height <= 0) return null;

  const pad = 16;
  const availW = canvas.width - pad * 2;
  const availH = canvas.height - pad * 2;
  const scale = Math.min(availW / img.width, availH / img.height);
  const drawW = Math.max(1, Math.round(img.width * scale));
  const drawH = Math.max(1, Math.round(img.height * scale));
  const offsetX = Math.round((canvas.width - drawW) / 2);
  const offsetY = Math.round((canvas.height - drawH) / 2);

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);

  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imageData.data;
  let visibleInkPixels = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];

    if (a < 20) {
      data[i + 3] = 0;
      continue;
    }

    const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
    if (luminance > 205) {
      // Strip light / white paper background
      data[i + 3] = 0;
    } else {
      // Crisp dark-navy ink pixels (#0f172a) with smooth anti-aliased edge
      const inkAlpha = luminance < 145 ? 255 : Math.max(40, Math.round(((205 - luminance) / 60) * 255));
      data[i] = 15;
      data[i + 1] = 23;
      data[i + 2] = 42;
      data[i + 3] = Math.min(a, inkAlpha);
      visibleInkPixels += 1;
    }
  }

  if (visibleInkPixels < 8) {
    return null;
  }

  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}

function drawSmoothStroke(ctx: CanvasRenderingContext2D, points: Point[]): void {
  if (points.length === 0) return;

  ctx.strokeStyle = INK_COLOR;
  ctx.fillStyle = INK_COLOR;
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(points[0].x, points[0].y, 1.4, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);

  for (let i = 1; i < points.length - 1; i++) {
    const midX = (points[i].x + points[i + 1].x) / 2;
    const midY = (points[i].y + points[i + 1].y) / 2;
    ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
  }

  const last = points[points.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
}

export const SignaturePad: React.FC<SignaturePadProps> = ({
  onChange,
  disabled = false,
  resetKey,
  label = 'Caretaker Digital Signature',
  defaultSignerName = '',
  externalSignaturePreview = null,
}) => {
  const [mode, setMode] = useState<SignatureMode>('type');

  // Mode 1: Type Signature state
  const [typedName, setTypedName] = useState<string>(defaultSignerName);
  const [selectedFontId, setSelectedFontId] = useState<string>(TYPED_FONT_PRESETS[0].id);
  const [typedPreviewUrl, setTypedPreviewUrl] = useState<string | null>(null);
  const [fontsLoadedTick, setFontsLoadedTick] = useState<number>(0);

  // Mode 2: Smooth Draw state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef<boolean>(false);
  const strokesRef = useRef<Point[][]>([]);
  const currentStrokeRef = useRef<Point[]>([]);
  const [strokeCount, setStrokeCount] = useState<number>(0);

  // Mode 3: Upload Image state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadedPreviewUrl, setUploadedPreviewUrl] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Ensure Google Fonts finish loading so canvas renders true cursive glyphs
  useEffect(() => {
    let active = true;
    if (typeof document !== 'undefined' && 'fonts' in document && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (active) setFontsLoadedTick(t => t + 1);
      });
    }
    return () => {
      active = false;
    };
  }, []);

  // Reset when modal opens for a new request
  useEffect(() => {
    setMode('type');
    setTypedName(defaultSignerName);
    setSelectedFontId(TYPED_FONT_PRESETS[0].id);
    strokesRef.current = [];
    currentStrokeRef.current = [];
    setStrokeCount(0);
    setUploadedPreviewUrl(null);
    setUploadError(null);
  }, [resetKey, defaultSignerName]);

  // If external saved signature is active, show subtle banner & defer emission cleanly
  const isUsingExternalSaved = Boolean(externalSignaturePreview);

  const selectedPreset =
    TYPED_FONT_PRESETS.find(f => f.id === selectedFontId) || TYPED_FONT_PRESETS[0];

  // Re-render offscreen Type signature PNG whenever text/font changes while in 'type' mode
  useEffect(() => {
    if (mode !== 'type' || isUsingExternalSaved) return;
    const png = renderTypedSignaturePng(typedName, selectedPreset);
    setTypedPreviewUrl(png);
    onChange(png);
  }, [mode, typedName, selectedPreset, fontsLoadedTick, isUsingExternalSaved, onChange]);

  const setupDrawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, rect.width, rect.height);
      for (const stroke of strokesRef.current) {
        drawSmoothStroke(ctx, stroke);
      }
    }
  }, []);

  const redrawDrawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();

    if (rect.width > 0 && rect.height > 0) {
      for (const stroke of strokesRef.current) {
        drawSmoothStroke(ctx, stroke);
      }
    }
    if (currentStrokeRef.current.length > 0) {
      drawSmoothStroke(ctx, currentStrokeRef.current);
    }
  }, []);

  useEffect(() => {
    if (mode !== 'draw' || isUsingExternalSaved) return;
    setupDrawCanvas();
  }, [mode, isUsingExternalSaved, setupDrawCanvas]);

  const emitDrawCanvasPng = useCallback(() => {
    if (strokesRef.current.length === 0) {
      onChange(null);
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    onChange(canvas.toDataURL('image/png'));
  }, [onChange]);

  const handleModeSwitch = (nextMode: SignatureMode) => {
    if (disabled) return;
    setMode(nextMode);
    setUploadError(null);

    if (nextMode === 'type') {
      const png = renderTypedSignaturePng(typedName, selectedPreset);
      setTypedPreviewUrl(png);
      onChange(png);
    } else if (nextMode === 'draw') {
      if (strokesRef.current.length > 0 && canvasRef.current) {
        onChange(canvasRef.current.toDataURL('image/png'));
      } else {
        onChange(null);
      }
    } else {
      onChange(uploadedPreviewUrl);
    }
  };

  const getLocalPoint = (e: React.PointerEvent<HTMLCanvasElement>): Point | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.width === 0) setupDrawCanvas();

    const pt = getLocalPoint(e);
    if (!pt) return;

    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unsupported
    }

    isDrawingRef.current = true;
    currentStrokeRef.current = [pt];
    redrawDrawCanvas();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled || !isDrawingRef.current) return;
    e.preventDefault();
    const pt = getLocalPoint(e);
    if (!pt) return;

    const last = currentStrokeRef.current[currentStrokeRef.current.length - 1];
    if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 1.5) {
      return;
    }

    currentStrokeRef.current.push(pt);
    redrawDrawCanvas();
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;

    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }

    if (currentStrokeRef.current.length > 0) {
      strokesRef.current = [...strokesRef.current, currentStrokeRef.current];
      currentStrokeRef.current = [];
      setStrokeCount(strokesRef.current.length);
      redrawDrawCanvas();
      emitDrawCanvasPng();
    }
  };

  const handleUndoDraw = () => {
    if (disabled || strokesRef.current.length === 0) return;
    strokesRef.current = strokesRef.current.slice(0, -1);
    currentStrokeRef.current = [];
    setStrokeCount(strokesRef.current.length);
    redrawDrawCanvas();
    emitDrawCanvasPng();
  };

  const handleClearDraw = () => {
    if (disabled) return;
    strokesRef.current = [];
    currentStrokeRef.current = [];
    setStrokeCount(0);
    redrawDrawCanvas();
    onChange(null);
  };

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadError(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!['image/png', 'image/jpeg', 'image/jpg'].includes(file.type.toLowerCase())) {
      setUploadError('Please upload a PNG or JPG image of your signature.');
      return;
    }

    if (file.size >= MAX_UPLOAD_BYTES) {
      setUploadError('Signature image must be smaller than 2 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const resultUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!resultUrl) {
        setUploadError('Could not read the selected image file.');
        return;
      }

      const img = new Image();
      img.onload = () => {
        const processedPng = processUploadedSignatureImage(img);
        if (!processedPng) {
          setUploadError('Could not detect dark ink strokes in this image. Please upload a clearer signature.');
          setUploadedPreviewUrl(null);
          onChange(null);
          return;
        }
        setUploadedPreviewUrl(processedPng);
        onChange(processedPng);
      };
      img.onerror = () => {
        setUploadError('Invalid or corrupted image file.');
      };
      img.src = resultUrl;
    };
    reader.onerror = () => {
      setUploadError('Failed to read the selected signature file.');
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-3">
      {/* Header + Mode Switcher Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5">
          <PenTool className="w-3.5 h-3.5 text-emerald-700" />
          {label} <span className="text-red-500">*</span>
        </span>

        {!isUsingExternalSaved && (
          <div className="inline-flex rounded-xl bg-slate-100 p-1 gap-1 self-start sm:self-auto">
            {(
              [
                { id: 'type', label: 'Type', icon: TypeIcon },
                { id: 'draw', label: 'Draw', icon: PenTool },
                { id: 'upload', label: 'Upload', icon: ImageUp },
              ] as { id: SignatureMode; label: string; icon: React.ComponentType<{ className?: string }> }[]
            ).map((tab) => {
              const Icon = tab.icon;
              const active = mode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => handleModeSwitch(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                    active
                      ? 'bg-[#14382C] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                  } disabled:opacity-50`}
                >
                  <Icon className="w-3 h-3" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Mode 1: Type Signature */}
      {!isUsingExternalSaved && mode === 'type' && (
        <div className="space-y-3 bg-slate-50/70 border border-slate-200 rounded-xl p-3.5">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={typedName}
              onChange={(e) => setTypedName(e.target.value)}
              disabled={disabled}
              maxLength={60}
              placeholder="Type signer name (e.g. Dr. Priya Reddy)"
              className="flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
            />
            <button
              type="button"
              disabled={disabled || !typedName.trim()}
              onClick={() => setTypedName('')}
              className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-40"
            >
              <Eraser className="w-3 h-3" />
              Clear
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {TYPED_FONT_PRESETS.map((preset) => {
              const selected = preset.id === selectedFontId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => setSelectedFontId(preset.id)}
                  className={`px-3 py-2 rounded-xl border text-left transition-all ${
                    selected
                      ? 'bg-emerald-50/70 border-emerald-600 ring-1 ring-emerald-600/20'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <span className="flex items-center justify-between text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                    {preset.label}
                    {selected && <Check className="w-3 h-3 text-emerald-700" />}
                  </span>
                  <span
                    className="block mt-1 text-lg text-[#0f172a] truncate"
                    style={{ fontFamily: preset.fontFamily, fontWeight: preset.fontWeight }}
                  >
                    {typedName.trim() || 'Signature'}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="bg-white rounded-xl border border-dashed border-slate-300 h-28 flex flex-col items-center justify-center px-4">
            {typedPreviewUrl ? (
              <img
                src={typedPreviewUrl}
                alt="Typed signature preview"
                className="max-h-24 object-contain"
              />
            ) : (
              <span className="text-xs text-slate-400">Type your name above to generate digital ink signature</span>
            )}
          </div>
        </div>
      )}

      {/* Mode 2: Smooth Draw */}
      {!isUsingExternalSaved && mode === 'draw' && (
        <div className="space-y-2">
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleUndoDraw}
              disabled={disabled || strokeCount === 0}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <Undo2 className="w-3 h-3" />
              Undo
            </button>
            <button
              type="button"
              onClick={handleClearDraw}
              disabled={disabled || strokeCount === 0}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <Eraser className="w-3 h-3" />
              Clear
            </button>
          </div>

          <div className="relative rounded-xl border border-dashed border-slate-300 bg-white overflow-hidden">
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUpOrCancel}
              onPointerCancel={handlePointerUpOrCancel}
              style={{ touchAction: 'none' }}
              className={`w-full h-44 block ${disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-crosshair'}`}
            />
            {strokeCount === 0 && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-slate-400 text-xs select-none px-4 text-center">
                <span>Sign smoothly here using touch, trackpad, or mouse</span>
                <span className="text-[10px] text-slate-300 mt-0.5">
                  Bezier curve smoothing enabled • Touch scroll locked while signing
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mode 3: Upload Signature Image */}
      {!isUsingExternalSaved && mode === 'upload' && (
        <div className="space-y-3 bg-slate-50/70 border border-slate-200 rounded-xl p-3.5">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/jpg"
            onChange={handleFileSelected}
            className="hidden"
          />

          {uploadError && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-2.5 flex items-start gap-2 text-[11px] text-red-700">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{uploadError}</span>
            </div>
          )}

          {uploadedPreviewUrl ? (
            <div className="space-y-2">
              <div className="bg-white rounded-xl border border-dashed border-slate-300 h-32 flex items-center justify-center p-3">
                <img
                  src={uploadedPreviewUrl}
                  alt="Processed uploaded signature"
                  className="max-h-24 object-contain"
                />
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-emerald-700 font-semibold">
                  White background removed • Ready as transparent PNG
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => fileInputRef.current?.click()}
                    className="px-2.5 py-1 rounded-lg font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
                  >
                    Replace Image
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      setUploadedPreviewUrl(null);
                      onChange(null);
                    }}
                    className="px-2.5 py-1 rounded-lg font-semibold bg-white border border-slate-200 text-red-600 hover:bg-red-50"
                  >
                    Remove
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={disabled}
              onClick={() => fileInputRef.current?.click()}
              className="w-full h-36 rounded-xl border border-dashed border-slate-300 bg-white hover:border-emerald-500 hover:bg-emerald-50/20 transition-colors flex flex-col items-center justify-center gap-1.5 px-4 text-center disabled:opacity-50"
            >
              <ImageUp className="w-6 h-6 text-emerald-700" />
              <span className="text-xs font-bold text-slate-700">
                Click to upload signature photo (PNG or JPG, &lt; 2 MB)
              </span>
              <span className="text-[11px] text-slate-400">
                Light paper backgrounds are automatically made transparent
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
