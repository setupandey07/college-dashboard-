import React, { useState, useEffect, useMemo } from 'react';
import {
  AlertTriangle,
  X,
  FileText,
  CheckCircle2,
  Clock,
  Building2,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  ShieldAlert,
  Download
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAcademicData } from '../../context/AcademicDataContext';
import { Announcement } from '../../types';

interface UrgentNoticeModalProps {
  onNavigateToAnnouncements?: () => void;
}

export const UrgentNoticeModal: React.FC<UrgentNoticeModalProps> = ({
  onNavigateToAnnouncements
}) => {
  const { currentUser, currentRole } = useAuth();
  const { announcements } = useAcademicData();

  // Track acknowledged IDs in local React state (synchronized with localStorage)
  const [acknowledgedIds, setAcknowledgedIds] = useState<Set<string>>(() => new Set());
  const [currentIndex, setCurrentIndex] = useState(0);

  // Initialize and sync acknowledged IDs from localStorage whenever currentUser changes
  useEffect(() => {
    if (!currentUser?.id || typeof window === 'undefined') return;
    const initialAcks = new Set<string>();
    announcements.forEach(a => {
      if (a.category === 'urgent') {
        const key = `academiccore_ack_urgent_${currentUser.id}_${a.id}`;
        if (localStorage.getItem(key) === 'true') {
          initialAcks.add(a.id);
        }
      }
    });
    setAcknowledgedIds(initialAcks);
  }, [currentUser?.id, announcements]);

  // Find all unacknowledged urgent announcements targeted to the current user (excluding the sender)
  const urgentQueue = useMemo<Announcement[]>(() => {
    if (!currentUser || !currentUser.id) return [];

    return announcements.filter(a => {
      // 1. Must be categorized as urgent
      if (a.category !== 'urgent') return false;

      // 2. Already acknowledged by this user
      if (acknowledgedIds.has(a.id)) return false;

      // 3. EXCLUSION RULE: Never pop up in the sender's / author's own account!
      const isSender = Boolean(
        (a.authorId && a.authorId === currentUser.id) ||
        (a.authorName && currentUser.name && a.authorName.trim().toLowerCase() === currentUser.name.trim().toLowerCase())
      );
      if (isSender) return false;

      // 4. Target Audience match
      if (a.targetAudience && a.targetAudience !== 'all') {
        if (a.targetAudience === 'faculty' && currentRole !== 'faculty' && currentRole !== 'hod') return false;
        if (a.targetAudience === 'students' && currentRole !== 'student') return false;
        if (a.targetAudience === 'lab' && currentRole !== 'lab_assistant') return false;
      }

      // 5. Target Department match
      if (a.department && a.department !== 'All Departments') {
        const userDeptCode = (currentUser.departmentCode || '').trim().toUpperCase();
        const userDeptName = (currentUser.department || '').trim().toLowerCase();
        const ancDept = a.department.trim().toUpperCase();
        const matches = (userDeptCode && (userDeptCode === ancDept || userDeptCode.includes(ancDept))) ||
                        (userDeptName && userDeptName.includes(ancDept.toLowerCase()));
        if (!matches) return false;
      }

      return true;
    });
  }, [announcements, currentUser, currentRole, acknowledgedIds]);

  // Keep index within bounds if queue shrinks
  useEffect(() => {
    if (currentIndex >= urgentQueue.length && urgentQueue.length > 0) {
      setCurrentIndex(urgentQueue.length - 1);
    }
  }, [urgentQueue.length, currentIndex]);

  if (urgentQueue.length === 0) {
    return null;
  }

  const currentNotice = urgentQueue[currentIndex] || urgentQueue[0];

  const handleAcknowledge = (noticeId: string) => {
    if (currentUser?.id && typeof window !== 'undefined') {
      const key = `academiccore_ack_urgent_${currentUser.id}_${noticeId}`;
      localStorage.setItem(key, 'true');
    }
    setAcknowledgedIds(prev => new Set([...prev, noticeId]));
  };

  const handleViewAllAndDismiss = (noticeId: string) => {
    handleAcknowledge(noticeId);
    if (onNavigateToAnnouncements) {
      onNavigateToAnnouncements();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="urgent-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm animate-in fade-in duration-200"
    >
      <div className="relative w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-red-200 overflow-hidden animate-in zoom-in-95 duration-200">
        {/* Pulsing Urgency Header Banner */}
        <div className="bg-gradient-to-r from-red-600 via-rose-600 to-red-700 text-white px-5 py-4 relative overflow-hidden">
          {/* Subtle background glow */}
          <div className="absolute -right-8 -top-8 w-28 h-28 bg-white/10 rounded-full blur-xl pointer-events-none" />

          <div className="flex items-center justify-between gap-3 relative z-10">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/20 backdrop-blur-xs ring-2 ring-white/30 animate-pulse">
                <ShieldAlert className="w-5 h-5 text-white" />
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-black tracking-widest uppercase bg-white/25 px-2 py-0.5 rounded-full text-white">
                    HIGH PRIORITY
                  </span>
                  {urgentQueue.length > 1 && (
                    <span className="text-[10px] font-semibold text-rose-100">
                      Notice {currentIndex + 1} of {urgentQueue.length}
                    </span>
                  )}
                </div>
                <h2 id="urgent-modal-title" className="text-sm sm:text-base font-bold text-white mt-0.5 leading-tight">
                  Urgent Institutional Circular
                </h2>
              </div>
            </div>

            <button
              onClick={() => handleAcknowledge(currentNotice.id)}
              className="p-1 rounded-lg text-rose-100 hover:text-white hover:bg-white/15 transition-colors cursor-pointer"
              title="Dismiss Notice"
              aria-label="Dismiss Urgent Notice"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="p-5 sm:p-6 space-y-4 max-h-[75vh] overflow-y-auto custom-scrollbar">
          {/* Circular Title */}
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-slate-900 leading-snug">
              {currentNotice.title}
            </h3>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-xs text-slate-500">
              <span className="flex items-center gap-1 font-semibold text-slate-700">
                <Building2 className="w-3.5 h-3.5 text-slate-400" />
                {currentNotice.authorName} ({currentNotice.authorRole})
              </span>
              <span>•</span>
              <span className="flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                {currentNotice.date}
              </span>
              {currentNotice.department && (
                <>
                  <span>•</span>
                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold">
                    {currentNotice.department}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Urgent Message Box */}
          <div className="p-4 rounded-xl bg-red-50/70 border border-red-200/80 text-slate-800 text-xs sm:text-sm leading-relaxed whitespace-pre-line shadow-xs">
            {currentNotice.content}
          </div>

          {/* Attachment Preview (if any) */}
          {currentNotice.attachmentName && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 truncate">
                <FileText className="w-4 h-4 text-rose-600 shrink-0" />
                <span className="font-semibold text-slate-800 truncate">
                  {currentNotice.attachmentName}
                </span>
              </div>
              <span className="shrink-0 text-[11px] font-bold text-rose-700 bg-rose-50 px-2.5 py-1 rounded-md border border-rose-200 flex items-center gap-1">
                <Download className="w-3 h-3" />
                Official Annexure
              </span>
            </div>
          )}

          {/* Queue Navigation (if multiple urgent notices) */}
          {urgentQueue.length > 1 && (
            <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
              <button
                type="button"
                disabled={currentIndex === 0}
                onClick={() => setCurrentIndex(prev => Math.max(0, prev - 1))}
                className="flex items-center gap-1 px-2.5 py-1 rounded-md text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:pointer-events-none transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
                Previous Notice
              </button>
              <span className="text-[11px] font-semibold text-slate-400">
                {currentIndex + 1} / {urgentQueue.length}
              </span>
              <button
                type="button"
                disabled={currentIndex === urgentQueue.length - 1}
                onClick={() => setCurrentIndex(prev => Math.min(urgentQueue.length - 1, prev + 1))}
                className="flex items-center gap-1 px-2.5 py-1 rounded-md text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:pointer-events-none transition-colors"
              >
                Next Notice
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Modal Action Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-2.5">
          <p className="text-[11px] text-slate-500 text-center sm:text-left">
            Acknowledging marks this priority alert as read.
          </p>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              onClick={() => handleViewAllAndDismiss(currentNotice.id)}
              className="flex-1 sm:flex-initial px-3.5 py-2 rounded-xl border border-slate-300 hover:bg-slate-100 text-slate-700 font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <span>View Notice Board</span>
              <ExternalLink className="w-3.5 h-3.5 text-slate-500" />
            </button>
            <button
              onClick={() => handleAcknowledge(currentNotice.id)}
              className="flex-1 sm:flex-initial px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 active:scale-95 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-white" />
              <span>Acknowledge & Dismiss</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
