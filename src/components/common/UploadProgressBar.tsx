import React from 'react';

interface UploadProgressBarProps {
  progress: number | null;
  label?: string;
}

/**
 * Lightweight upload progress bar driven by Firebase resumable upload state callbacks.
 */
export const UploadProgressBar: React.FC<UploadProgressBarProps> = ({ progress, label = 'Uploading attachment...' }) => {
  if (progress === null || progress < 0) return null;
  const clamped = Math.min(100, Math.max(0, Math.round(progress)));

  return (
    <div className="space-y-1.5 rounded-xl bg-emerald-50/70 border border-emerald-200 px-3.5 py-2.5">
      <div className="flex items-center justify-between text-[11px] font-semibold text-[#14382C]">
        <span>{label}</span>
        <span className="tabular-nums font-bold">{clamped}%</span>
      </div>
      <div className="h-2 w-full rounded-full bg-emerald-100 overflow-hidden">
        <div
          className="h-full rounded-full bg-emerald-700 transition-all duration-150 ease-out"
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
};
