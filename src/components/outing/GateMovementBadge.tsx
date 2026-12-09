import React from 'react';
import { AlertTriangle, CheckCircle2, Clock, LogOut } from 'lucide-react';
import { OutingRequest } from '../../types';
import { getGateMovementDisplayState } from '../../lib/gatePassVerification';

export interface GateMovementBadgeProps {
  outing: OutingRequest;
}

function formatShortTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export const GateMovementBadge: React.FC<GateMovementBadgeProps> = ({ outing }) => {
  if (!outing.gateStatus && outing.status !== 'approved') {
    return null;
  }

  const state = getGateMovementDisplayState(outing);
  const formattedTime = formatShortTime(state.timestampIso);

  if (state.statusKey === 'overdue_return') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border bg-red-50 text-red-700 border-red-200">
        <AlertTriangle className="w-3 h-3 shrink-0" />
        Overdue Return{formattedTime ? ` (Out ${formattedTime})` : ''}
      </span>
    );
  }

  if (state.statusKey === 'checked_out') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border bg-amber-50 text-amber-800 border-amber-200">
        <LogOut className="w-3 h-3 shrink-0" />
        Checked Out{formattedTime ? ` at ${formattedTime}` : ''}
      </span>
    );
  }

  if (state.statusKey === 'checked_in') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border bg-emerald-50 text-emerald-800 border-emerald-200">
        <CheckCircle2 className="w-3 h-3 shrink-0" />
        Returned &amp; Checked In{formattedTime ? ` at ${formattedTime}` : ''}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border bg-blue-50 text-blue-800 border-blue-200">
      <Clock className="w-3 h-3 shrink-0" />
      Awaiting Main Gate Check-Out
    </span>
  );
};
