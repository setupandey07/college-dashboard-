import React from 'react';
import { ClipboardCheck, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useDynamicGreeting } from '../../lib/dynamicGreeting';
import { NavTab } from '../layout/Sidebar';
import { CaretakerOutingPanel } from '../modules/CaretakerOutingPanel';

export interface CaretakerDashboardProps {
  onNavigate: (tab: NavTab) => void;
}

export const CaretakerDashboard: React.FC<CaretakerDashboardProps> = ({ onNavigate }) => {
  const { currentUser } = useAuth();
  const greetingInfo = useDynamicGreeting(currentUser, 'Hostel Caretaker');

  return (
    <div className="space-y-6">
      {/* Greeting & Caretaker Role Summary Banner */}
      <div className="bg-gradient-to-r from-[#14382C] to-[#1B5E3F] rounded-2xl p-6 text-white shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-white/10 text-emerald-100 text-[11px] font-semibold">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
            Hostel Caretaker Command Portal
          </div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
            {greetingInfo.emoji} {greetingInfo.greeting}, {greetingInfo.displayName || 'Caretaker'}
          </h1>
          <p className="text-xs text-emerald-100/90 max-w-xl">
            Review outstation hostel outing applications, verify parent consent, and issue online-signed Non-Local Gate Passes.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('outing-approvals')}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white text-[#14382C] hover:bg-emerald-50 text-xs font-bold transition-colors self-start sm:self-auto shadow-xs"
        >
          <ClipboardCheck className="w-4 h-4 text-emerald-700" />
          Open Dedicated Queue
        </button>
      </div>

      {/* Live Outing Approval Queue */}
      <CaretakerOutingPanel initialFilter="pending" showHeader={false} />
    </div>
  );
};
