import React from 'react';
import { SearchX, X } from 'lucide-react';

interface SearchEmptyStateProps {
  query: string;
  onClear: () => void;
  contextLabel?: string;
}

/**
 * Consistent empty state displayed when a module search filter yields zero results.
 */
export const SearchEmptyState: React.FC<SearchEmptyStateProps> = ({
  query,
  onClear,
  contextLabel = 'records'
}) => {
  const trimmed = query.trim();
  return (
    <div className="bg-slate-50/70 border border-dashed border-slate-200 rounded-2xl p-8 text-center space-y-3">
      <div className="w-10 h-10 rounded-full bg-white border border-slate-200 text-slate-400 flex items-center justify-center mx-auto shadow-2xs">
        <SearchX className="w-5 h-5" />
      </div>
      <div className="space-y-1">
        <p className="text-xs font-bold text-slate-800">
          {trimmed ? `No matching ${contextLabel} for "${trimmed}"` : `No matching ${contextLabel} found`}
        </p>
        <p className="text-[11px] text-slate-500">
          Check your spelling or try a broader keyword, USN, or ticket code.
        </p>
      </div>
      {trimmed && (
        <button
          type="button"
          onClick={onClear}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
          Clear Search
        </button>
      )}
    </div>
  );
};
