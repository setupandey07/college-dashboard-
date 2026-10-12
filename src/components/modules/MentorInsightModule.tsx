import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Compass,
  Sparkles,
  Bot,
  Users,
  GraduationCap,
  Award,
  Calendar,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  TrendingUp,
  TrendingDown,
  Send,
  RefreshCw,
  ChevronRight,
  BookOpen,
  Clock,
  MessageSquare,
  Activity,
  Filter,
  Search,
  X,
  Plus,
  Edit3,
  UserCheck,
  UserPlus,
  Phone,
  Mail,
  MessageCircle,
  BarChart2,
  ShieldCheck,
  Target,
  Building2,
  ChevronLeft,
  Briefcase,
  FileText,
  HeartHandshake,
  Check,
  Layers
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAcademicData } from '../../context/AcademicDataContext';
import {
  UserProfile,
  UserRole,
  MentorNote,
  MentorFollowUpStatus,
  AcademicQuery,
  StudentSubjectAttendance,
  StudentSubjectMarks,
  StudentMentorshipProfile,
  DepartmentInfo
} from '../../types';
import { resolveUserScope } from '../../services/ai/academicScope';
import { queryAcademicIntelligence } from '../../services/ai/aiIntelligenceService';
import { AiIntelligenceResponse } from '../../services/ai/types';
import { StudentMentorshipOnboardingModal } from './StudentMentorshipOnboardingModal';

interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
  suggestedFollowUps?: string[];
  calculatedMetrics?: Record<string, any>;
}

export const MentorInsightModule: React.FC = () => {
  const { currentUser, currentRole } = useAuth();
  const {
    departments,
    sections,
    subjects,
    attendanceSessions,
    studentAttendance,
    studentMarks,
    queries,
    users,
    timetables,
    mentorNotes,
    createMentorNote,
    updateMentorFollowUpStatus,
    assignStudentMentor,
    saveStudentMentorshipProfile,
    submitQuery
  } = useAcademicData();

  // 1. Resolve authoritatively scoped context for active role
  const scopedContext = useMemo(() => {
    if (!currentUser) return null;
    return resolveUserScope(currentUser, currentRole, {
      departments,
      sections,
      subjects,
      attendanceSessions,
      studentAttendance,
      studentMarks,
      queries,
      users,
      timetables,
      mentorNotes
    });
  }, [
    currentUser,
    currentRole,
    departments,
    sections,
    subjects,
    attendanceSessions,
    studentAttendance,
    studentMarks,
    queries,
    users,
    timetables,
    mentorNotes
  ]);

  // Modals state
  const [isOnboardingModalOpen, setIsOnboardingModalOpen] = useState(false);
  const [isAskMentorModalOpen, setIsAskMentorModalOpen] = useState(false);
  const [selectedMenteeForDetail, setSelectedMenteeForDetail] = useState<UserProfile | null>(null);
  const [isAssignMentorModalOpen, setIsAssignMentorModalOpen] = useState(false);
  const [studentToAssign, setStudentToAssign] = useState<UserProfile | null>(null);

  // Chat panel state
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [inputQuery, setInputQuery] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isChatOpenOnMobile, setIsChatOpenOnMobile] = useState(false);
  const chatBottomRef = useRef<HTMLDivElement>(null);

  // Initialize role-specific chat greeting
  useEffect(() => {
    if (!currentUser) return;
    const initialGreeting: ChatMessage = {
      id: `msg-init-${Date.now()}`,
      sender: 'assistant',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      text: getRoleInitialGreeting(currentRole, currentUser, scopedContext),
      suggestedFollowUps: getRoleQuickActions(currentRole)
    };
    setChatMessages([initialGreeting]);
  }, [currentRole, currentUser?.id]);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages]);

  const handleSendMessage = async (textToSend?: string) => {
    const query = (textToSend || inputQuery).trim();
    if (!query || isSending || !scopedContext) return;

    const userMessage: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: 'user',
      text: query,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    setChatMessages(prev => [...prev, userMessage]);
    if (!textToSend) setInputQuery('');
    setIsSending(true);

    try {
      const historyPayload = chatMessages.slice(-6).map(m => ({
        sender: (m.sender === 'assistant' ? 'ai' : 'user') as 'ai' | 'user',
        text: m.text
      }));

      const response: AiIntelligenceResponse = await queryAcademicIntelligence(
        query,
        scopedContext,
        historyPayload
      );

      const aiMessage: ChatMessage = {
        id: `ai-${Date.now()}`,
        sender: 'assistant',
        text: response.text,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        suggestedFollowUps: response.suggestedFollowUps,
        calculatedMetrics: response.calculatedMetrics
      };

      setChatMessages(prev => [...prev, aiMessage]);
    } catch (err) {
      console.error('Error generating mentor insight:', err);
      const errorMessage: ChatMessage = {
        id: `err-${Date.now()}`,
        sender: 'assistant',
        text: `I encountered an issue retrieving your authorized academic data. Please check your network and try again.`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };
      setChatMessages(prev => [...prev, errorMessage]);
    } finally {
      setIsSending(false);
    }
  };

  if (!currentUser || !scopedContext) {
    return (
      <div className="p-8 flex items-center justify-center min-h-[400px]">
        <div className="flex items-center gap-3 text-slate-500 text-sm">
          <RefreshCw className="w-5 h-5 animate-spin text-emerald-600" />
          <span>Synchronizing authorized mentorship data...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 max-w-[1600px] mx-auto space-y-6">
      {/* Top Banner / Role Identity */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-emerald-600 to-teal-500 flex items-center justify-center text-white shadow-sm shadow-emerald-200">
              <Compass className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                  {currentRole === 'student' && 'My Mentor'}
                  {currentRole === 'faculty' && 'Mentor Assistant'}
                  {currentRole === 'hod' && 'Department Mentorship Intelligence'}
                  {currentRole === 'admin' && 'Institutional Mentorship Management'}
                </h1>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <Sparkles className="w-3 h-3 text-emerald-600" />
                  Live Grounded AI
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {currentRole === 'student' && 'Your personal academic progress mentor & guided career advisor'}
                {currentRole === 'faculty' && 'Monitor, counsel, and guide your explicitly assigned mentees'}
                {currentRole === 'hod' && `Comprehensive faculty mentorship oversight & student progress in ${currentUser.departmentCode || currentUser.department}`}
                {currentRole === 'admin' && 'College-wide department mentorship management, faculty workloads & allocations'}
              </p>
            </div>
          </div>
        </div>

        {/* Right Header Status / Role Pill */}
        <div className="flex items-center gap-3">
          <div className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-700 font-medium shadow-sm flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>
              {currentRole === 'student' && `${currentUser.departmentCode || 'DEPT'} • Year ${currentUser.currentAcademicYear || (currentUser.semester ? Math.ceil(currentUser.semester / 2) : 1)}`}
              {currentRole === 'faculty' && `${currentUser.departmentCode || 'DEPT'} • Faculty Mentor`}
              {currentRole === 'hod' && `${currentUser.departmentCode || 'DEPT'} Department Head`}
              {currentRole === 'admin' && 'College-Wide Administration'}
            </span>
          </div>

          <button
            onClick={() => setIsChatOpenOnMobile(!isChatOpenOnMobile)}
            className="md:hidden px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm"
          >
            <Bot className="w-4 h-4" />
            <span>AI Mentor</span>
          </button>
        </div>
      </div>

      {/* Main Grid: Left Role-Specific Dashboard + Right Integrated AI Mentor Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column (Role Specific View) */}
        <div className="lg:col-span-8 space-y-6">
          {currentRole === 'student' && (
            <StudentPersonalMentorView
              currentUser={currentUser}
              scopedContext={scopedContext}
              onOpenOnboarding={() => setIsOnboardingModalOpen(true)}
              onOpenAskMentor={() => setIsAskMentorModalOpen(true)}
              onAskAi={handleSendMessage}
            />
          )}

          {currentRole === 'faculty' && (
            <FacultyMentorAssistantView
              currentUser={currentUser}
              scopedContext={scopedContext}
              mentorNotes={mentorNotes}
              onSelectMentee={(m) => setSelectedMenteeForDetail(m)}
              onAskAi={handleSendMessage}
            />
          )}

          {currentRole === 'hod' && (
            <HodDepartmentMentorView
              currentUser={currentUser}
              scopedContext={scopedContext}
              users={users}
              mentorNotes={mentorNotes}
              studentAttendance={studentAttendance}
              studentMarks={studentMarks}
              onInspectMentee={(m) => setSelectedMenteeForDetail(m)}
              onAssignMentor={(student) => {
                setStudentToAssign(student);
                setIsAssignMentorModalOpen(true);
              }}
              onAskAi={handleSendMessage}
            />
          )}

          {currentRole === 'admin' && (
            <AdminMentorProgramView
              scopedContext={scopedContext}
              departments={departments}
              users={users}
              mentorNotes={mentorNotes}
              studentAttendance={studentAttendance}
              studentMarks={studentMarks}
              onInspectMentee={(m) => setSelectedMenteeForDetail(m)}
              onAssignMentor={(student) => {
                setStudentToAssign(student);
                setIsAssignMentorModalOpen(true);
              }}
              onAskAi={handleSendMessage}
            />
          )}
        </div>

        {/* Right Column: AI Mentor Chat Assistant (Sticky panel on desktop) */}
        <div
          className={`lg:col-span-4 bg-white rounded-2xl border border-slate-200/90 shadow-sm flex flex-col h-[750px] sticky top-4 overflow-hidden transition-all duration-300 ${
            isChatOpenOnMobile ? 'fixed inset-4 z-50 lg:relative lg:inset-auto' : 'hidden lg:flex'
          }`}
        >
          {/* AI Panel Header */}
          <div className="p-4 bg-gradient-to-r from-emerald-50/80 via-teal-50/40 to-slate-50 border-b border-slate-200/80 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-sm shadow-emerald-200">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  AI Mentor Assistant
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                </h2>
                <p className="text-[11px] text-slate-500">Connected to your live authorized data</p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <button
                onClick={() => {
                  const initialGreeting: ChatMessage = {
                    id: `msg-refresh-${Date.now()}`,
                    sender: 'assistant',
                    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                    text: getRoleInitialGreeting(currentRole, currentUser, scopedContext),
                    suggestedFollowUps: getRoleQuickActions(currentRole)
                  };
                  setChatMessages([initialGreeting]);
                }}
                title="Reset conversation"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition-colors"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
              <button
                onClick={() => setIsChatOpenOnMobile(false)}
                className="lg:hidden p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Quick Action Chips Bar */}
          <div className="px-3 py-2 bg-slate-50 border-b border-slate-100 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {getRoleQuickActions(currentRole).slice(0, 4).map((chip, idx) => (
              <button
                key={idx}
                onClick={() => handleSendMessage(chip)}
                disabled={isSending}
                className="shrink-0 text-[11px] font-medium px-2.5 py-1 rounded-full bg-white hover:bg-emerald-50 text-slate-700 hover:text-emerald-700 border border-slate-200 hover:border-emerald-200 transition-all shadow-2xs whitespace-nowrap disabled:opacity-50"
              >
                {chip}
              </button>
            ))}
          </div>

          {/* Messages Stream */}
          <div className="flex-1 p-4 overflow-y-auto space-y-3.5 bg-slate-50/30">
            {chatMessages.map(msg => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.sender === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-2xs ${
                    msg.sender === 'user'
                      ? 'bg-emerald-600 text-white rounded-br-xs'
                      : 'bg-white text-slate-800 border border-slate-200/80 rounded-bl-xs'
                  }`}
                >
                  <div className="whitespace-pre-wrap font-sans break-words markdown-content">
                    {formatMarkdownText(msg.text)}
                  </div>
                  <span
                    className={`block text-[10px] mt-1 text-right ${
                      msg.sender === 'user' ? 'text-emerald-100' : 'text-slate-400'
                    }`}
                  >
                    {msg.timestamp}
                  </span>
                </div>

                {/* Follow-up suggestions */}
                {msg.sender === 'assistant' && msg.suggestedFollowUps && msg.suggestedFollowUps.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2 max-w-[92%]">
                    {msg.suggestedFollowUps.map((prompt, pIdx) => (
                      <button
                        key={pIdx}
                        onClick={() => handleSendMessage(prompt)}
                        disabled={isSending}
                        className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-50/70 hover:bg-emerald-100 text-emerald-800 border border-emerald-200/60 transition-colors disabled:opacity-50"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {isSending && (
              <div className="flex items-center gap-2 text-xs text-slate-500 p-2 bg-white rounded-xl border border-slate-100 max-w-[200px]">
                <Bot className="w-4 h-4 text-emerald-600 animate-spin" />
                <span>AI analyzing records...</span>
              </div>
            )}
            <div ref={chatBottomRef} />
          </div>

          {/* Chat Input Bar */}
          <div className="p-3 bg-white border-t border-slate-200">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendMessage();
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={inputQuery}
                onChange={(e) => setInputQuery(e.target.value)}
                placeholder={
                  currentRole === 'student'
                    ? 'Ask anything (e.g. attendance, missed topics, study plan)...'
                    : currentRole === 'faculty'
                    ? 'Ask about assigned mentees below 75%, trends...'
                    : 'Ask about department or institutional mentor insights...'
                }
                disabled={isSending}
                className="flex-1 bg-slate-100 hover:bg-slate-50 focus:bg-white border border-slate-200 focus:border-emerald-500 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none transition-all placeholder:text-slate-400"
              />
              <button
                type="submit"
                disabled={!inputQuery.trim() || isSending}
                className="w-8 h-8 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 text-white flex items-center justify-center transition-all disabled:text-slate-400 shadow-sm shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        </div>
      </div>

      {/* MODAL: Student Mentorship Onboarding / Profile Edit */}
      {isOnboardingModalOpen && (
        <StudentMentorshipOnboardingModal
          currentUser={currentUser}
          isOpen={isOnboardingModalOpen}
          isEditing={Boolean(currentUser.mentorshipProfile?.isOnboardingComplete)}
          onClose={() => setIsOnboardingModalOpen(false)}
          onSave={async (profile) => {
            await saveStudentMentorshipProfile(currentUser.id, profile);
          }}
        />
      )}

      {/* MODAL: Student -> Ask My Mentor */}
      {isAskMentorModalOpen && scopedContext.student && (
        <AskMentorModal
          student={currentUser}
          mentor={scopedContext.student.mentor}
          enrolledSubjects={scopedContext.student.enrolledSubjects}
          onClose={() => setIsAskMentorModalOpen(false)}
          onSubmit={async (data) => {
            await submitQuery({
              title: data.title,
              category: data.category as any,
              createdByUserId: currentUser.id,
              createdByRole: 'student',
              createdByName: currentUser.name,
              createdBy: currentUser.id,
              studentId: currentUser.id,
              studentName: currentUser.name,
              usn: currentUser.regId,
              senderEmail: currentUser.email,
              senderRole: 'student',
              senderDepartment: currentUser.departmentCode || currentUser.department,
              recipientUserId: scopedContext.student?.mentor?.id,
              recipientName: scopedContext.student?.mentor?.name,
              recipientRole: 'faculty',
              recipientType: 'faculty',
              department: currentUser.department,
              departmentId: currentUser.departmentCode,
              subjectId: data.subjectId,
              subjectName: data.subjectName,
              priority: data.priority as any,
              description: data.message
            });
            setIsAskMentorModalOpen(false);
          }}
        />
      )}

      {/* MODAL: Mentee Inspection Drawer & Notes */}
      {selectedMenteeForDetail && (
        <MenteeDetailModal
          mentee={selectedMenteeForDetail}
          currentViewerRole={currentRole}
          existingNotes={mentorNotes.filter(n => n.studentId === selectedMenteeForDetail.id)}
          allAttendance={studentAttendance.filter(a => a.studentId === selectedMenteeForDetail.id || (selectedMenteeForDetail.regId && a.usn === selectedMenteeForDetail.regId))}
          allMarks={studentMarks.filter(m => m.studentId === selectedMenteeForDetail.id || (selectedMenteeForDetail.regId && m.rollNumber === selectedMenteeForDetail.regId))}
          onClose={() => setSelectedMenteeForDetail(null)}
          onAddNote={async (noteData) => {
            await createMentorNote({
              mentorId: currentUser.id,
              mentorName: currentUser.name,
              mentorEmail: currentUser.email,
              studentId: selectedMenteeForDetail.id,
              studentName: selectedMenteeForDetail.name,
              studentRegId: selectedMenteeForDetail.regId,
              studentEmail: selectedMenteeForDetail.email,
              departmentCode: currentUser.departmentCode || currentUser.department,
              note: noteData.note,
              concernType: noteData.concernType,
              status: noteData.status,
              actionPlan: noteData.actionPlan
            });
          }}
          onUpdateStatus={async (noteId, status) => {
            await updateMentorFollowUpStatus(noteId, status);
          }}
        />
      )}

      {/* MODAL: HOD / Admin -> Assign or Reassign Mentor */}
      {isAssignMentorModalOpen && studentToAssign && (
        <AssignMentorModal
          student={studentToAssign}
          facultyList={users.filter(u =>
            (u.role === 'faculty' || u.role === 'hod') &&
            (!studentToAssign.departmentCode ||
              (u.departmentCode || '').toUpperCase() === (studentToAssign.departmentCode || '').toUpperCase() ||
              currentRole === 'admin')
          )}
          onClose={() => {
            setIsAssignMentorModalOpen(false);
            setStudentToAssign(null);
          }}
          onAssign={async (facultyId) => {
            const facultyUser = users.find(u => u.id === facultyId);
            if (facultyUser) {
              await assignStudentMentor(studentToAssign.id, {
                id: facultyUser.id,
                name: facultyUser.name,
                email: facultyUser.email,
                department: facultyUser.department
              });
            }
            setIsAssignMentorModalOpen(false);
            setStudentToAssign(null);
          }}
        />
      )}
    </div>
  );
};

// =========================================================================
// VIEW 1: STUDENT PERSONAL MENTOR VIEW ("My Mentor")
// =========================================================================
interface StudentViewProps {
  currentUser: UserProfile;
  scopedContext: any;
  onOpenOnboarding: () => void;
  onOpenAskMentor: () => void;
  onAskAi: (query: string) => void;
}

const StudentPersonalMentorView: React.FC<StudentViewProps> = ({
  currentUser,
  scopedContext,
  onOpenOnboarding,
  onOpenAskMentor,
  onAskAi
}) => {
  const student = scopedContext.student;
  if (!student) return null;

  const {
    overallAttendancePct,
    totalConducted,
    totalAttended,
    totalAbsent,
    isEligible,
    resolvedAttendance,
    marks,
    absentSessions,
    mentor
  } = student;

  const threshold = scopedContext.threshold || 75;
  // Exact mathematical attendance calculation: N = 3C - 4A
  const classesNeeded = Math.max(0, 3 * totalConducted - 4 * totalAttended);
  const safeMiss = Math.max(0, Math.floor((4 * totalAttended - 3 * totalConducted) / 3));

  const weakSubjects = resolvedAttendance.filter((s: StudentSubjectAttendance) => s.percentage < threshold);
  const onboardingProfile = currentUser.mentorshipProfile;
  const isOnboardingComplete = Boolean(onboardingProfile?.isOnboardingComplete);

  return (
    <div className="space-y-6">
      {/* 0. Onboarding Completion Callout (If not yet completed) */}
      {!isOnboardingComplete && (
        <div className="bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 rounded-2xl p-5 text-white shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1 max-w-xl">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/20 text-[11px] font-bold">
              <Sparkles className="w-3.5 h-3.5 text-amber-200" />
              <span>Step 1: Onboarding Required</span>
            </div>
            <h3 className="text-base sm:text-lg font-bold">Set up your Personal Mentorship Profile</h3>
            <p className="text-xs text-amber-100 leading-relaxed">
              Tell your mentor about your prior academics, career path aspirations, and study challenges in 3 quick steps to unlock personalized guidance.
            </p>
          </div>
          <button
            onClick={onOpenOnboarding}
            className="px-4 py-2 rounded-xl bg-white text-orange-900 font-bold text-xs hover:bg-amber-50 transition-colors shadow-sm shrink-0 flex items-center gap-1.5"
          >
            <span>Start Onboarding</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 1. Personal Proactive Guidance Hero Banner */}
      <div className="bg-gradient-to-br from-emerald-600 via-teal-600 to-emerald-700 rounded-2xl p-5 sm:p-6 text-white shadow-md relative overflow-hidden">
        <div className="absolute right-0 top-0 bottom-0 w-1/3 bg-[radial-gradient(ellipse_at_top_right,_var(--tw-gradient-stops))] from-white/20 to-transparent pointer-events-none" />
        
        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-2 max-w-xl">
            <div className="flex items-center gap-2">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/20 backdrop-blur-xs text-[11px] font-semibold text-emerald-50">
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                <span>Personal Academic Guide</span>
              </div>
              {isOnboardingComplete && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-200 bg-emerald-900/40 px-2 py-0.5 rounded-full border border-emerald-400/30">
                  <CheckCircle2 className="w-3 h-3 text-emerald-300" />
                  Profile Active
                </span>
              )}
            </div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight">
              Hi, {currentUser.name.split(' ')[0]} 👋
            </h2>
            <p className="text-xs sm:text-sm text-emerald-100 leading-relaxed">
              {isEligible
                ? `You're in good academic standing with ${overallAttendancePct}% attendance. Keep up the consistency before upcoming CIA assessments.`
                : `Your attendance is currently ${overallAttendancePct}%, which is below the statutory ${threshold}%. You need ${classesNeeded} consecutive future classes to recover exam eligibility.`}
            </p>
          </div>

          <div className="flex flex-wrap sm:flex-col gap-2 shrink-0">
            {isOnboardingComplete ? (
              <button
                onClick={onOpenOnboarding}
                className="px-3.5 py-2 rounded-xl bg-white/20 hover:bg-white/30 text-white text-xs font-semibold backdrop-blur-xs border border-white/30 transition-colors flex items-center gap-1.5"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit Mentorship Profile</span>
              </button>
            ) : null}
            <button
              onClick={() => onAskAi('What should I focus on this week?')}
              className="px-3.5 py-2 rounded-xl bg-white text-emerald-800 text-xs font-bold hover:bg-emerald-50 transition-colors shadow-sm flex items-center gap-1.5"
            >
              <Target className="w-3.5 h-3.5 text-emerald-600" />
              <span>My Priorities Today</span>
            </button>
            <button
              onClick={() => onAskAi('Make me a 7-day study plan')}
              className="px-3.5 py-2 rounded-xl bg-emerald-800/60 hover:bg-emerald-800/80 text-white text-xs font-semibold backdrop-blur-xs border border-white/20 transition-colors flex items-center gap-1.5"
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>7-Day Study Plan</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2. Declared Mentorship Profile Summary Card (If Complete) */}
      {isOnboardingComplete && onboardingProfile && (
        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-emerald-600" />
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                My Career Ambition & Semester Goals
              </h3>
            </div>
            <button
              onClick={onOpenOnboarding}
              className="text-xs text-emerald-700 font-semibold hover:underline flex items-center gap-1"
            >
              <Edit3 className="w-3 h-3" />
              <span>Edit</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <span className="text-[10px] text-slate-400 font-semibold uppercase block">Career Direction</span>
              <span className="font-bold text-slate-900 mt-0.5 block">{onboardingProfile.preferredCareerPath || 'Core Engineering'}</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <span className="text-[10px] text-slate-400 font-semibold uppercase block">Key Skills in Focus</span>
              <span className="font-bold text-slate-900 mt-0.5 block truncate">
                {onboardingProfile.skillsToDevelop?.join(', ') || 'Technical Proficiency'}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <span className="text-[10px] text-slate-400 font-semibold uppercase block">Prior Performance</span>
              <span className="font-bold text-slate-900 mt-0.5 block">
                10th: {onboardingProfile.tenthPercentage || 'N/A'} • 12th: {onboardingProfile.twelfthPercentage || 'N/A'}
              </span>
            </div>
          </div>

          {onboardingProfile.shortTermGoals && (
            <div className="text-xs text-slate-700 bg-emerald-50/50 p-2.5 rounded-xl border border-emerald-100/60">
              <strong className="text-emerald-900">Current Semester Goal:</strong> {onboardingProfile.shortTermGoals}
            </div>
          )}
        </div>
      )}

      {/* 3. Personal Academic Health Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Attendance Card */}
        <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Attendance</span>
            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${isEligible ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
              {isEligible ? '🟢 Safe' : '🔴 Shortage'}
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-black text-slate-900">{overallAttendancePct}%</span>
            <span className="text-xs text-slate-400 font-medium">({totalAttended}/{totalConducted} classes)</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-2">
            {isEligible
              ? `Can safely miss up to ${safeMiss} more classes`
              : `Need ${classesNeeded} consecutive classes to reach ${threshold}%`}
          </p>
          <button
            onClick={() => onAskAi('How many more classes do I need to attend to reach 75% attendance?')}
            className="mt-3 text-[11px] font-bold text-emerald-700 hover:text-emerald-800 flex items-center gap-1"
          >
            <span>Exact Recovery Plan</span>
            <ChevronRight className="w-3 h-3" />
          </button>
        </div>

        {/* Weak Subjects Card */}
        <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Attendance Deficit</span>
            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${weakSubjects.length === 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
              {weakSubjects.length === 0 ? 'All Clear' : `${weakSubjects.length} Shortage`}
            </span>
          </div>
          <div className="mt-2">
            {weakSubjects.length === 0 ? (
              <p className="text-xs text-slate-600 font-medium mt-1">All enrolled courses maintain $\ge 75\%$ attendance.</p>
            ) : (
              <p className="text-xs text-slate-900 font-semibold truncate">
                {weakSubjects[0].subjectName} ({weakSubjects[0].percentage}%)
              </p>
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-2">
            {weakSubjects.length > 0 ? 'Focus on these upcoming lectures' : 'Healthy exam margin'}
          </p>
          <button
            onClick={() => onAskAi('Which subject is my weakest in attendance and how do I improve?')}
            className="mt-3 text-[11px] font-bold text-emerald-700 hover:text-emerald-800 flex items-center gap-1"
          >
            <span>Analyze Weak Subjects</span>
            <ChevronRight className="w-3 h-3" />
          </button>
        </div>

        {/* Missed Sessions */}
        <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Missed Sessions</span>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
              {absentSessions.length} sessions
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-black text-slate-900">{totalAbsent}</span>
            <span className="text-xs text-slate-400 font-medium">total periods</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-2">
            {totalAbsent > 0 ? 'Topics missed require catch-up' : '100% presence so far!'}
          </p>
          <button
            onClick={() => onAskAi('What did I miss when I was absent?')}
            className="mt-3 text-[11px] font-bold text-emerald-700 hover:text-emerald-800 flex items-center gap-1"
          >
            <span>Recover Missed Topics</span>
            <ChevronRight className="w-3 h-3" />
          </button>
        </div>

        {/* Academic Marks */}
        <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Internal Marks</span>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
              {marks.length} Records
            </span>
          </div>
          <div className="mt-2">
            {marks.length > 0 ? (
              <span className="text-2xl font-black text-slate-900">
                {Math.round(marks.reduce((acc: number, m: any) => acc + (m.total ?? 0), 0) / marks.length)}%
              </span>
            ) : (
              <span className="text-sm text-slate-400 font-medium">Pending CIA</span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-2">Continuous internal assessment score</p>
          <button
            onClick={() => onAskAi('Check my marks and assessment performance')}
            className="mt-3 text-[11px] font-bold text-emerald-700 hover:text-emerald-800 flex items-center gap-1"
          >
            <span>Check My Marks</span>
            <ChevronRight className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* 4. Assigned Human Faculty Mentor Card */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-emerald-100 to-teal-100 border border-emerald-200 flex items-center justify-center text-emerald-700 font-black text-lg shrink-0">
            {mentor ? mentor.name.charAt(0) : '👨‍🏫'}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Your Faculty Mentor</span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${mentor ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-700 border border-amber-200'}`}>
                {mentor ? 'Assigned' : 'Unassigned'}
              </span>
            </div>
            <h3 className="text-base font-bold text-slate-900 mt-0.5">
              {mentor ? mentor.name : 'Faculty Mentor Pending Allocation'}
            </h3>
            <p className="text-xs text-slate-500">
              {mentor
                ? `${mentor.designation || 'Faculty Member'} • Department of ${mentor.department || currentUser.department}`
                : 'Your Head of Department will allocate your faculty advisor shortly.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {mentor && (
            <button
              onClick={onOpenAskMentor}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-all shadow-sm flex items-center gap-1.5"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>Ask My Mentor</span>
            </button>
          )}
          <button
            onClick={() => onAskAi('Who is my assigned faculty mentor and how can they help me?')}
            className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors"
          >
            Mentor Details
          </button>
        </div>
      </div>

      {/* 5. Subject-wise Standing & Actions */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Your Enrolled Subjects & Attendance Pacing</h3>
            <p className="text-xs text-slate-500">Subject-wise compliance towards 75% examination threshold</p>
          </div>
          <span className="text-xs font-mono text-slate-500">{resolvedAttendance.length} Subjects</span>
        </div>

        {resolvedAttendance.length === 0 ? (
          <div className="py-8 text-center text-slate-400 text-xs">
            No attendance records logged for your enrolled courses yet.
          </div>
        ) : (
          <div className="space-y-3">
            {resolvedAttendance.map((sub: StudentSubjectAttendance) => {
              const isSubEligible = sub.percentage >= threshold;
              const subNeeded = Math.max(0, 3 * sub.totalClasses - 4 * sub.attendedClasses);

              return (
                <div
                  key={sub.subjectId || sub.subjectCode}
                  className="p-3.5 rounded-xl border border-slate-100 bg-slate-50/50 hover:bg-slate-50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-xs text-slate-900">{sub.subjectName}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-200/60 text-slate-700">
                        {sub.subjectCode}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] text-slate-500">
                      <span>Faculty: {sub.facultyName || 'Course Faculty'}</span>
                      <span>•</span>
                      <span>Attended: {sub.attendedClasses} / {sub.totalClasses}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 shrink-0">
                    <div className="text-right">
                      <div className="flex items-center gap-1.5 justify-end">
                        <span className={`text-sm font-black ${isSubEligible ? 'text-emerald-700' : 'text-rose-600'}`}>
                          {sub.percentage}%
                        </span>
                        <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded ${isSubEligible ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                          {isSubEligible ? 'Safe' : 'Shortage'}
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-400">
                        {isSubEligible ? 'Above 75% goal' : `Need ${subNeeded} consecutive classes`}
                      </span>
                    </div>

                    <button
                      onClick={() => onAskAi(`What is my attendance recovery plan for ${sub.subjectName}?`)}
                      className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-white border border-slate-200 hover:border-emerald-300 hover:text-emerald-700 transition-colors shadow-2xs"
                    >
                      Ask AI
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

// =========================================================================
// VIEW 2: FACULTY MENTOR ASSISTANT VIEW ("My Mentees")
// =========================================================================
interface FacultyViewProps {
  currentUser: UserProfile;
  scopedContext: any;
  mentorNotes: MentorNote[];
  onSelectMentee: (mentee: UserProfile) => void;
  onAskAi: (query: string) => void;
}

const FacultyMentorAssistantView: React.FC<FacultyViewProps> = ({
  currentUser,
  scopedContext,
  mentorNotes,
  onSelectMentee,
  onAskAi
}) => {
  const faculty = scopedContext.faculty;
  // STRICT: explicitly assigned mentees only
  const mentees: UserProfile[] = faculty?.mentees || [];
  const facultyNotes: MentorNote[] = faculty?.mentorNotes || [];

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'attention' | 'pending_followup' | 'onboarded'>('all');

  // Compute mentee analytics
  const { totalMentees, needingAttentionCount, pendingFollowupsCount, onboardedCount } = useMemo(() => {
    const total = mentees.length;
    let attention = 0;
    let onboarded = 0;

    const pendingStudentIds = new Set(
      facultyNotes.filter(n => n.status === 'follow_up_needed' || n.status === 'monitoring').map(n => n.studentId)
    );

    mentees.forEach(m => {
      const att = (faculty?.menteeAttendanceRecords || []).filter((a: any) => a.studentId === m.id || (m.regId && a.usn === m.regId));
      if (att.length > 0) {
        const totalCls = att.reduce((acc: number, a: any) => acc + (a.totalClasses || 0), 0);
        const attCls = att.reduce((acc: number, a: any) => acc + (a.attendedClasses || 0), 0);
        const avg = totalCls > 0 ? (attCls / totalCls) * 100 : 100;
        if (avg < 75) attention++;
      }
      if (m.mentorshipProfile?.isOnboardingComplete) onboarded++;
    });

    return {
      totalMentees: total,
      needingAttentionCount: attention,
      pendingFollowupsCount: pendingStudentIds.size,
      onboardedCount: onboarded
    };
  }, [mentees, facultyNotes, faculty]);

  // Filter mentees
  const filteredMentees = useMemo(() => {
    return mentees.filter(m => {
      const matchSearch =
        !searchQuery.trim() ||
        m.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (m.regId && m.regId.toLowerCase().includes(searchQuery.toLowerCase()));

      if (!matchSearch) return false;

      if (statusFilter === 'pending_followup') {
        return facultyNotes.some(n => n.studentId === m.id && (n.status === 'follow_up_needed' || n.status === 'monitoring'));
      }

      if (statusFilter === 'attention') {
        const att = (faculty?.menteeAttendanceRecords || []).filter((a: any) => a.studentId === m.id || (m.regId && a.usn === m.regId));
        if (att.length === 0) return false;
        const totalCls = att.reduce((acc: number, a: any) => acc + (a.totalClasses || 0), 0);
        const attCls = att.reduce((acc: number, a: any) => acc + (a.attendedClasses || 0), 0);
        const avg = totalCls > 0 ? (attCls / totalCls) * 100 : 100;
        return avg < 75;
      }

      if (statusFilter === 'onboarded') {
        return Boolean(m.mentorshipProfile?.isOnboardingComplete);
      }

      return true;
    });
  }, [mentees, searchQuery, statusFilter, facultyNotes, faculty]);

  return (
    <div className="space-y-6">
      {/* 1. Header Metrics Row */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
            <span>My Mentees</span>
            <Users className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-black text-slate-900">{totalMentees}</span>
            <span className="text-xs text-slate-400">assigned students</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-2">Explicitly assigned to your profile</p>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
            <span>Attendance Deficit</span>
            <AlertTriangle className="w-4 h-4 text-rose-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-black text-rose-600">{needingAttentionCount}</span>
            <span className="text-xs text-slate-400">below 75% threshold</span>
          </div>
          <button
            onClick={() => onAskAi('Which of my mentees have attendance below 75%?')}
            className="mt-2 text-[11px] font-bold text-emerald-700 hover:text-emerald-800 flex items-center gap-1"
          >
            <span>Ask AI Risk Roster</span>
            <ChevronRight className="w-3 h-3" />
          </button>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
            <span>Pending Follow-ups</span>
            <Clock className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-black text-indigo-600">{pendingFollowupsCount}</span>
            <span className="text-xs text-slate-400">counseling cases</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-2">Action plans awaiting review</p>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase">
            <span>Profile Onboarded</span>
            <ShieldCheck className="w-4 h-4 text-teal-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-black text-teal-700">{onboardedCount}</span>
            <span className="text-xs text-slate-400">of {totalMentees} profiles</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-2">Goals & background submitted</p>
        </div>
      </div>

      {/* 2. Search & Filter Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search mentees by name or USN..."
            className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          {(['all', 'attention', 'pending_followup', 'onboarded'] as const).map(tab => (
            <button
              key={tab}
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all ${
                statusFilter === tab
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {tab === 'all' && 'All Mentees'}
              {tab === 'attention' && 'Deficit (< 75%)'}
              {tab === 'pending_followup' && 'Pending Follow-up'}
              {tab === 'onboarded' && 'Profile Submitted'}
            </button>
          ))}
        </div>
      </div>

      {/* 3. Mentees Profile Cards Grid */}
      {filteredMentees.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-400 text-xs space-y-2">
          <Users className="w-10 h-10 text-slate-300 mx-auto" />
          <p className="font-semibold text-slate-600 text-sm">
            {mentees.length === 0
              ? 'No mentees have been assigned to your faculty profile yet.'
              : 'No mentees match your search or filter.'}
          </p>
          <p className="text-slate-400 max-w-md mx-auto">
            {mentees.length === 0
              ? 'Your Head of Department or Admin will allocate students to your mentorship cohort.'
              : 'Try clearing your search query or switching filter tabs.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredMentees.map(stu => {
            const attList = (faculty?.menteeAttendanceRecords || []).filter((a: any) => a.studentId === stu.id || (stu.regId && a.usn === stu.regId));
            const hasAtt = attList.length > 0;
            const totalCls = attList.reduce((acc: number, a: any) => acc + (a.totalClasses || 0), 0);
            const attCls = attList.reduce((acc: number, a: any) => acc + (a.attendedClasses || 0), 0);
            const avgAtt = hasAtt && totalCls > 0 ? Math.round((attCls / totalCls) * 100) : null;
            const isRisk = avgAtt !== null && avgAtt < 75;

            const marksList = (faculty?.menteeMarksRecords || []).filter((m: any) => m.studentId === stu.id || (stu.regId && m.rollNumber === stu.regId));
            const hasMarks = marksList.length > 0;
            const avgMark = hasMarks
              ? Math.round(marksList.reduce((acc: number, m: any) => acc + (m.total ?? 0), 0) / marksList.length)
              : null;

            const studentNotes = facultyNotes.filter(n => n.studentId === stu.id);
            const latestNote = studentNotes[0];
            const p = stu.mentorshipProfile;

            return (
              <div
                key={stu.id}
                className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs hover:shadow-md transition-all space-y-3.5 flex flex-col justify-between"
              >
                <div>
                  {/* Top Row: Avatar + Name + Badges */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-100 to-teal-100 border border-emerald-200 text-emerald-800 font-bold flex items-center justify-center shrink-0">
                        {stu.name.charAt(0)}
                      </div>
                      <div>
                        <h4 className="font-bold text-slate-900 text-sm leading-tight">{stu.name}</h4>
                        <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                          {stu.regId || 'USN'} • Year {stu.currentAcademicYear || (stu.semester ? Math.ceil(stu.semester / 2) : 1)} {stu.section ? `• Sec ${stu.section}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      {avgAtt !== null ? (
                        <span className={`inline-flex items-center gap-1 font-black text-xs px-2.5 py-0.5 rounded-full ${isRisk ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'}`}>
                          {avgAtt}% Att.
                          {isRisk && <AlertTriangle className="w-3 h-3 text-rose-600" />}
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">
                          Att. not logged
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Summary Indicators */}
                  <div className="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-slate-100 text-xs">
                    <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                      <span className="text-[10px] text-slate-400 uppercase font-semibold block">CIA Marks Avg</span>
                      <span className="font-bold text-slate-800 mt-0.5 block">
                        {avgMark !== null ? `${avgMark}%` : 'Pending Entry'}
                      </span>
                    </div>

                    <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                      <span className="text-[10px] text-slate-400 uppercase font-semibold block">Counseling Status</span>
                      {latestNote ? (
                        <span className={`inline-block font-bold mt-0.5 text-[11px] capitalize ${
                          latestNote.status === 'follow_up_needed' ? 'text-amber-700' : latestNote.status === 'monitoring' ? 'text-indigo-700' : 'text-emerald-700'
                        }`}>
                          {latestNote.status.replace(/_/g, ' ')}
                        </span>
                      ) : (
                        <span className="text-slate-400 text-[11px] mt-0.5 block">No notes logged</span>
                      )}
                    </div>
                  </div>

                  {/* Goals snippet from onboarding */}
                  {p?.isOnboardingComplete && (
                    <div className="mt-2.5 p-2 rounded-lg bg-emerald-50/60 border border-emerald-100/70 text-[11px] text-emerald-900">
                      <strong>Goal:</strong> {p.preferredCareerPath || 'Core Engineering'}
                      {p.shortTermGoals ? ` • "${p.shortTermGoals.slice(0, 45)}..."` : ''}
                    </div>
                  )}
                </div>

                {/* Bottom Actions */}
                <div className="pt-2 flex items-center justify-between border-t border-slate-100">
                  <span className="text-[10px] text-slate-400 font-mono">{stu.email}</span>
                  <button
                    onClick={() => onSelectMentee(stu)}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1 transition-colors shadow-2xs"
                  >
                    <span>Inspect Ledger &amp; Notes</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

// =========================================================================
// VIEW 3: HOD DEPARTMENT MENTOR INTELLIGENCE VIEW
// =========================================================================
interface HodViewProps {
  currentUser: UserProfile;
  scopedContext: any;
  users: UserProfile[];
  mentorNotes: MentorNote[];
  studentAttendance: StudentSubjectAttendance[];
  studentMarks: StudentSubjectMarks[];
  onInspectMentee: (student: UserProfile) => void;
  onAssignMentor: (student: UserProfile) => void;
  onAskAi: (query: string) => void;
}

const HodDepartmentMentorView: React.FC<HodViewProps> = ({
  currentUser,
  scopedContext,
  users,
  mentorNotes,
  studentAttendance,
  studentMarks,
  onInspectMentee,
  onAssignMentor,
  onAskAi
}) => {
  const hod = scopedContext.hod;
  const deptStudents: UserProfile[] = hod?.students || [];
  const deptFaculty: UserProfile[] = hod?.faculty || [];
  const deptMentors: UserProfile[] = hod?.mentors || [];
  const deptNotes: MentorNote[] = hod?.mentorNotes || [];

  const [activeTab, setActiveTab] = useState<'faculty' | 'students' | 'unassigned' | 'at_risk'>('faculty');
  const [selectedFacultyForStudents, setSelectedFacultyForStudents] = useState<UserProfile | null>(null);

  // Department metrics
  const { totalStudents, totalFacultyCount, coveragePct, atRiskStudents, pendingFollowups, unassignedStudents } = useMemo(() => {
    const totalS = deptStudents.length;
    const totalF = deptFaculty.length;
    const assigned = deptStudents.filter(s => Boolean(s.mentorId)).length;
    const unassigned = deptStudents.filter(s => !s.mentorId);
    const coverage = totalS > 0 ? Math.round((assigned / totalS) * 100) : 0;

    const atRisk = deptStudents.filter(stu => {
      const att = studentAttendance.filter(a => a.studentId === stu.id || (stu.regId && a.usn === stu.regId));
      if (att.length === 0) return false;
      const totalCls = att.reduce((acc, a) => acc + (a.totalClasses || 0), 0);
      const attCls = att.reduce((acc, a) => acc + (a.attendedClasses || 0), 0);
      const avg = totalCls > 0 ? (attCls / totalCls) * 100 : 100;
      return avg < 75;
    });

    const pending = deptNotes.filter(n => n.status === 'follow_up_needed' || n.status === 'monitoring').length;

    return {
      totalStudents: totalS,
      totalFacultyCount: totalF,
      coveragePct: coverage,
      atRiskStudents: atRisk,
      pendingFollowups: pending,
      unassignedStudents: unassigned
    };
  }, [deptStudents, deptFaculty, deptNotes, studentAttendance]);

  return (
    <div className="space-y-6">
      {/* 1. Department Overview Metric Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs">
          <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block">Department Students</span>
          <span className="text-2xl font-black text-slate-900 mt-1 block">{totalStudents}</span>
          <span className="text-[11px] text-slate-400">Total in {hod?.departmentCode || 'DEPT'}</span>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs">
          <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block">Faculty Mentors</span>
          <span className="text-2xl font-black text-emerald-700 mt-1 block">{totalFacultyCount}</span>
          <span className="text-[11px] text-slate-400">Advisors available</span>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs">
          <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block">Mentorship Coverage</span>
          <span className="text-2xl font-black text-indigo-700 mt-1 block">{coveragePct}%</span>
          <span className="text-[11px] text-slate-400">{unassignedStudents.length} unassigned</span>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs">
          <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block">Attendance Deficit</span>
          <span className="text-2xl font-black text-rose-600 mt-1 block">{atRiskStudents.length}</span>
          <span className="text-[11px] text-slate-400">&lt; 75% attendance</span>
        </div>
      </div>

      {/* 2. Sub-Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2 overflow-x-auto">
        <button
          onClick={() => {
            setActiveTab('faculty');
            setSelectedFacultyForStudents(null);
          }}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'faculty' && !selectedFacultyForStudents
              ? 'bg-emerald-600 text-white shadow-2xs'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          Faculty Mentors ({deptFaculty.length})
        </button>

        <button
          onClick={() => {
            setActiveTab('unassigned');
            setSelectedFacultyForStudents(null);
          }}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1 ${
            activeTab === 'unassigned'
              ? 'bg-amber-600 text-white shadow-2xs'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          <span>Unassigned Students</span>
          {unassignedStudents.length > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-800 text-[10px]">
              {unassignedStudents.length}
            </span>
          )}
        </button>

        <button
          onClick={() => {
            setActiveTab('at_risk');
            setSelectedFacultyForStudents(null);
          }}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1 ${
            activeTab === 'at_risk'
              ? 'bg-rose-600 text-white shadow-2xs'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          <span>Students Requiring Support</span>
          {atRiskStudents.length > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-rose-100 text-rose-800 text-[10px]">
              {atRiskStudents.length}
            </span>
          )}
        </button>
      </div>

      {/* 3. Section: Faculty Mentors Cards */}
      {activeTab === 'faculty' && !selectedFacultyForStudents && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Department Faculty Members &amp; Mentee Allocation</h3>
            <button
              onClick={() => onAskAi(`Summarize faculty mentorship workload for ${hod?.departmentCode}`)}
              className="text-xs font-semibold text-emerald-700 hover:underline flex items-center gap-1"
            >
              <span>AI Workload Analysis</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {deptFaculty.map(f => {
              const assignedMentees = deptStudents.filter(s => s.mentorId === f.id);
              const pendingNotes = deptNotes.filter(n => n.mentorId === f.id && (n.status === 'follow_up_needed' || n.status === 'monitoring')).length;

              return (
                <div
                  key={f.id}
                  className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs hover:shadow-md transition-all space-y-3 flex flex-col justify-between"
                >
                  <div className="space-y-2">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold flex items-center justify-center shrink-0">
                        {f.name.charAt(0)}
                      </div>
                      <div>
                        <h4 className="font-bold text-slate-900 text-xs">{f.name}</h4>
                        <span className="text-[11px] text-slate-500 block">{f.designation || 'Faculty Member'}</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 text-xs">
                      <div className="p-2 rounded-lg bg-slate-50">
                        <span className="text-[10px] text-slate-400 uppercase font-semibold block">Mentees</span>
                        <span className="font-bold text-slate-900 text-sm mt-0.5 block">{assignedMentees.length}</span>
                      </div>
                      <div className="p-2 rounded-lg bg-slate-50">
                        <span className="text-[10px] text-slate-400 uppercase font-semibold block">Follow-ups</span>
                        <span className="font-bold text-amber-600 text-sm mt-0.5 block">{pendingNotes}</span>
                      </div>
                    </div>
                  </div>

                  <button
                    onClick={() => setSelectedFacultyForStudents(f)}
                    className="w-full py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold text-xs flex items-center justify-center gap-1 transition-colors"
                  >
                    <span>View Assigned Students ({assignedMentees.length})</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 3b. Detail Drilldown: Students under selected faculty */}
      {selectedFacultyForStudents && (
        <div className="space-y-4">
          <div className="flex items-center justify-between bg-slate-50 p-3 rounded-xl border border-slate-200">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setSelectedFacultyForStudents(null)}
                className="p-1 rounded-lg hover:bg-white text-slate-600 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div>
                <h4 className="font-bold text-slate-900 text-xs">
                  Students Assigned to {selectedFacultyForStudents.name}
                </h4>
                <p className="text-[11px] text-slate-500 font-mono">{selectedFacultyForStudents.email}</p>
              </div>
            </div>
            <button
              onClick={() => setSelectedFacultyForStudents(null)}
              className="text-xs text-emerald-700 font-bold hover:underline"
            >
              Back to Faculty List
            </button>
          </div>

          <div className="space-y-2">
            {deptStudents.filter(s => s.mentorId === selectedFacultyForStudents.id).length === 0 ? (
              <div className="p-8 text-center text-slate-400 text-xs bg-white rounded-2xl border border-slate-200">
                No students are currently assigned to this faculty member.
              </div>
            ) : (
              deptStudents
                .filter(s => s.mentorId === selectedFacultyForStudents.id)
                .map(stu => (
                  <div
                    key={stu.id}
                    className="p-3.5 bg-white rounded-xl border border-slate-200 flex items-center justify-between gap-3 shadow-2xs hover:bg-slate-50 transition-colors"
                  >
                    <div>
                      <span className="font-bold text-xs text-slate-900 block">{stu.name}</span>
                      <span className="text-[11px] text-slate-500 font-mono">
                        {stu.regId || 'USN'} • Year {stu.currentAcademicYear || (stu.semester ? Math.ceil(stu.semester / 2) : 1)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => onInspectMentee(stu)}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-bold transition-colors"
                      >
                        Inspect Ledger
                      </button>
                      <button
                        onClick={() => onAssignMentor(stu)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold transition-colors"
                      >
                        Reassign
                      </button>
                    </div>
                  </div>
                ))
            )}
          </div>
        </div>
      )}

      {/* 4. Section: Unassigned Students */}
      {activeTab === 'unassigned' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Students Pending Mentor Allocation</h3>
            <span className="text-xs text-slate-500">{unassignedStudents.length} students</span>
          </div>

          {unassignedStudents.length === 0 ? (
            <div className="p-8 text-center text-slate-500 text-xs bg-white rounded-2xl border border-slate-200">
              🎉 100% Mentorship Coverage! All department students are assigned to faculty mentors.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {unassignedStudents.map(stu => (
                <div
                  key={stu.id}
                  className="p-3.5 bg-white rounded-xl border border-slate-200 flex items-center justify-between gap-3 shadow-2xs"
                >
                  <div>
                    <span className="font-bold text-xs text-slate-900 block">{stu.name}</span>
                    <span className="text-[11px] text-slate-500 font-mono">
                      {stu.regId || 'USN'} • Year {stu.currentAcademicYear || (stu.semester ? Math.ceil(stu.semester / 2) : 1)} {stu.section ? `• Sec ${stu.section}` : ''}
                    </span>
                  </div>
                  <button
                    onClick={() => onAssignMentor(stu)}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-2xs transition-colors shrink-0"
                  >
                    Assign Mentor
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 5. Section: Students Requiring Support */}
      {activeTab === 'at_risk' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Department Students Below 75% Attendance</h3>
            <span className="text-xs text-rose-600 font-bold">{atRiskStudents.length} students flagged</span>
          </div>

          {atRiskStudents.length === 0 ? (
            <div className="p-8 text-center text-slate-500 text-xs bg-white rounded-2xl border border-slate-200">
              🟢 All department students are currently maintaining attendance at or above 75%.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {atRiskStudents.map(stu => {
                const assignedMentor = users.find(u => u.id === stu.mentorId);

                return (
                  <div
                    key={stu.id}
                    className="p-3.5 bg-white rounded-xl border border-rose-200 flex items-center justify-between gap-3 shadow-2xs"
                  >
                    <div>
                      <span className="font-bold text-xs text-slate-900 block">{stu.name}</span>
                      <span className="text-[11px] text-slate-500 font-mono">
                        {stu.regId || 'USN'} • Mentor: {assignedMentor?.name || 'Unassigned'}
                      </span>
                    </div>
                    <button
                      onClick={() => onInspectMentee(stu)}
                      className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-800 font-bold text-xs transition-colors shrink-0"
                    >
                      Inspect Ledger
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// =========================================================================
// VIEW 4: ADMIN INSTITUTIONAL MENTORSHIP MANAGEMENT VIEW
// =========================================================================
interface AdminViewProps {
  scopedContext: any;
  departments: DepartmentInfo[];
  users: UserProfile[];
  mentorNotes: MentorNote[];
  studentAttendance: StudentSubjectAttendance[];
  studentMarks: StudentSubjectMarks[];
  onInspectMentee: (student: UserProfile) => void;
  onAssignMentor: (student: UserProfile) => void;
  onAskAi: (query: string) => void;
}

const AdminMentorProgramView: React.FC<AdminViewProps> = ({
  scopedContext,
  departments,
  users,
  mentorNotes,
  studentAttendance,
  studentMarks,
  onInspectMentee,
  onAssignMentor,
  onAskAi
}) => {
  const admin = scopedContext.admin;
  if (!admin) return null;

  // Drilldown navigation state
  const [selectedDept, setSelectedDept] = useState<DepartmentInfo | null>(null);
  const [selectedFaculty, setSelectedFaculty] = useState<UserProfile | null>(null);
  const [deptSearchQuery, setDeptSearchQuery] = useState('');

  // Department statistics generator using real database users
  const deptStats = useMemo(() => {
    return departments.map(d => {
      const code = (d.code || '').toUpperCase().trim();
      const name = (d.name || '').toLowerCase().trim();

      const deptUsers = users.filter(u => {
        const uCode = (u.departmentCode || '').toUpperCase().trim();
        const uName = (u.department || '').toLowerCase().trim();
        return (code && uCode === code) || (name && uName === name);
      });

      const facultyList = deptUsers.filter(u => u.role === 'faculty' || u.role === 'hod');
      const studentList = deptUsers.filter(u => u.role === 'student');
      const assignedStudents = studentList.filter(s => Boolean(s.mentorId));
      const unassignedStudents = studentList.filter(s => !s.mentorId);
      const coveragePct = studentList.length > 0 ? Math.round((assignedStudents.length / studentList.length) * 100) : 0;

      return {
        dept: d,
        facultyCount: facultyList.length,
        studentCount: studentList.length,
        assignedCount: assignedStudents.length,
        unassignedCount: unassignedStudents.length,
        coveragePct,
        facultyList,
        studentList
      };
    });
  }, [departments, users]);

  const filteredDeptStats = useMemo(() => {
    return deptStats.filter(s =>
      !deptSearchQuery.trim() ||
      s.dept.name.toLowerCase().includes(deptSearchQuery.toLowerCase()) ||
      s.dept.code.toLowerCase().includes(deptSearchQuery.toLowerCase())
    );
  }, [deptStats, deptSearchQuery]);

  return (
    <div className="space-y-6">
      {/* 1. College-wide Metric Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs">
          <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block">Total Faculty Mentors</span>
          <span className="text-2xl font-black text-slate-900 mt-1 block">
            {users.filter(u => u.role === 'faculty' || u.role === 'hod').length}
          </span>
          <span className="text-[11px] text-slate-400">Across {departments.length} departments</span>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs">
          <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block">Total Students</span>
          <span className="text-2xl font-black text-emerald-700 mt-1 block">
            {users.filter(u => u.role === 'student').length}
          </span>
          <span className="text-[11px] text-slate-400">Enrolled student body</span>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs">
          <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block">Mentorship Coverage</span>
          <span className="text-2xl font-black text-indigo-700 mt-1 block">
            {users.filter(u => u.role === 'student').length > 0
              ? `${Math.round((users.filter(u => u.role === 'student' && Boolean(u.mentorId)).length / users.filter(u => u.role === 'student').length) * 100)}%`
              : '0%'}
          </span>
          <span className="text-[11px] text-slate-400">Institutional allocation</span>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs">
          <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block">Counseling Notes Logged</span>
          <span className="text-2xl font-black text-amber-600 mt-1 block">{mentorNotes.length}</span>
          <span className="text-[11px] text-slate-400">Recorded interactions</span>
        </div>
      </div>

      {/* 2. Breadcrumb Navigation Bar */}
      <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 bg-slate-50 p-3 rounded-xl border border-slate-200">
        <button
          onClick={() => {
            setSelectedDept(null);
            setSelectedFaculty(null);
          }}
          className={`hover:text-emerald-700 transition-colors ${!selectedDept ? 'text-emerald-700 font-bold' : ''}`}
        >
          All Departments
        </button>

        {selectedDept && (
          <>
            <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
            <button
              onClick={() => setSelectedFaculty(null)}
              className={`hover:text-emerald-700 transition-colors ${!selectedFaculty ? 'text-emerald-700 font-bold' : ''}`}
            >
              {selectedDept.name} ({selectedDept.code})
            </button>
          </>
        )}

        {selectedFaculty && (
          <>
            <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
            <span className="text-emerald-700 font-bold">{selectedFaculty.name}'s Mentees</span>
          </>
        )}
      </div>

      {/* LEVEL 1: ALL DEPARTMENTS AS PROFESSIONAL CLICKABLE BLOCK CARDS */}
      {!selectedDept && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Academic Departments &amp; Mentorship Stats</h3>
              <p className="text-xs text-slate-500">Click any department card to inspect faculty profiles and assigned mentees</p>
            </div>
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={deptSearchQuery}
                onChange={(e) => setDeptSearchQuery(e.target.value)}
                placeholder="Search departments..."
                className="bg-white border border-slate-200 rounded-xl pl-9 pr-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 w-full sm:w-60"
              />
            </div>
          </div>

          {filteredDeptStats.length === 0 ? (
            <div className="p-12 text-center text-slate-400 text-xs bg-white rounded-2xl border border-slate-200">
              No departments found matching your search.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredDeptStats.map(stat => (
                <div
                  key={stat.dept.id || stat.dept.code}
                  onClick={() => setSelectedDept(stat.dept)}
                  className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs hover:shadow-md hover:border-emerald-300 transition-all cursor-pointer group space-y-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-emerald-50 to-teal-100 border border-emerald-200 text-emerald-800 font-bold flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                        <Building2 className="w-5 h-5 text-emerald-700" />
                      </div>
                      <div>
                        <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 uppercase">
                          {stat.dept.code}
                        </span>
                        <h4 className="font-bold text-slate-900 text-sm mt-0.5 group-hover:text-emerald-700 transition-colors">
                          {stat.dept.name}
                        </h4>
                      </div>
                    </div>

                    <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-emerald-600 transition-colors shrink-0 mt-1" />
                  </div>

                  {/* Real Stats Grid */}
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                      <span className="text-[10px] text-slate-400 font-semibold uppercase block">Faculty</span>
                      <span className="font-bold text-slate-900 text-sm mt-0.5 block">{stat.facultyCount}</span>
                      <span className="text-[10px] text-slate-400">Teaching staff</span>
                    </div>

                    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                      <span className="text-[10px] text-slate-400 font-semibold uppercase block">Students</span>
                      <span className="font-bold text-slate-900 text-sm mt-0.5 block">{stat.studentCount}</span>
                      <span className="text-[10px] text-slate-400">{stat.assignedCount} assigned</span>
                    </div>
                  </div>

                  {/* Coverage Progress Bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-semibold">
                      <span className="text-slate-500">Mentorship Coverage</span>
                      <span className={stat.coveragePct >= 80 ? 'text-emerald-700' : 'text-amber-700'}>
                        {stat.coveragePct}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full transition-all duration-500"
                        style={{ width: `${stat.coveragePct}%` }}
                      />
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px]">
                    <span className="text-slate-500">HOD: {stat.dept.hodName || 'Assigned HOD'}</span>
                    <span className="font-bold text-emerald-700 group-hover:underline">Open Faculty &rarr;</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* LEVEL 2: DEPARTMENT FACULTY PROFILES AS INDIVIDUAL CARDS */}
      {selectedDept && !selectedFaculty && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {selectedDept.name} ({selectedDept.code}) &bull; Faculty Cohort
              </h3>
              <p className="text-xs text-slate-500">Click a faculty profile to view their assigned mentees</p>
            </div>
            <button
              onClick={() => setSelectedDept(null)}
              className="text-xs font-semibold text-emerald-700 hover:underline flex items-center gap-1"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>All Departments</span>
            </button>
          </div>

          {(() => {
            const code = (selectedDept.code || '').toUpperCase().trim();
            const name = (selectedDept.name || '').toLowerCase().trim();
            const deptFaculty = users.filter(u => {
              if (u.role !== 'faculty' && u.role !== 'hod') return false;
              const uCode = (u.departmentCode || '').toUpperCase().trim();
              const uName = (u.department || '').toLowerCase().trim();
              return (code && uCode === code) || (name && uName === name);
            });

            const deptStudents = users.filter(u => {
              if (u.role !== 'student') return false;
              const uCode = (u.departmentCode || '').toUpperCase().trim();
              const uName = (u.department || '').toLowerCase().trim();
              return (code && uCode === code) || (name && uName === name);
            });

            const unassignedInDept = deptStudents.filter(s => !s.mentorId);

            return (
              <div className="space-y-6">
                {deptFaculty.length === 0 ? (
                  <div className="p-12 text-center text-slate-400 text-xs bg-white rounded-2xl border border-slate-200">
                    No faculty members registered in {selectedDept.name} yet.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {deptFaculty.map(f => {
                      const assignedMentees = deptStudents.filter(s => s.mentorId === f.id);
                      const activeNotes = mentorNotes.filter(n => n.mentorId === f.id).length;

                      return (
                        <div
                          key={f.id}
                          className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs hover:shadow-md transition-all space-y-3 flex flex-col justify-between"
                        >
                          <div className="space-y-3">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-100 to-teal-100 text-emerald-800 font-bold flex items-center justify-center shrink-0">
                                {f.name.charAt(0)}
                              </div>
                              <div>
                                <h4 className="font-bold text-slate-900 text-xs">{f.name}</h4>
                                <span className="text-[11px] text-slate-500 font-mono block">{f.email}</span>
                                <span className="text-[10px] text-emerald-700 font-semibold">{f.designation || 'Faculty Advisor'}</span>
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-slate-100">
                              <div className="p-2 rounded-lg bg-slate-50">
                                <span className="text-[10px] text-slate-400 uppercase font-semibold block">Assigned Mentees</span>
                                <span className="font-black text-slate-900 text-sm mt-0.5 block">{assignedMentees.length}</span>
                              </div>
                              <div className="p-2 rounded-lg bg-slate-50">
                                <span className="text-[10px] text-slate-400 uppercase font-semibold block">Notes Authored</span>
                                <span className="font-black text-indigo-700 text-sm mt-0.5 block">{activeNotes}</span>
                              </div>
                            </div>
                          </div>

                          <button
                            onClick={() => setSelectedFaculty(f)}
                            className="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1 transition-colors shadow-2xs"
                          >
                            <span>View Assigned Mentees ({assignedMentees.length})</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Unassigned Students quick block */}
                {unassignedInDept.length > 0 && (
                  <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-2xl space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-amber-600" />
                        <h4 className="text-xs font-bold text-amber-900">
                          Unassigned Students in {selectedDept.name} ({unassignedInDept.length})
                        </h4>
                      </div>
                      <span className="text-[11px] text-amber-800">Assign to faculty mentors</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {unassignedInDept.slice(0, 6).map(stu => (
                        <div key={stu.id} className="p-2.5 bg-white rounded-xl border border-amber-200/80 flex items-center justify-between">
                          <div>
                            <span className="font-bold text-xs text-slate-900 block">{stu.name}</span>
                            <span className="text-[10px] text-slate-500 font-mono">{stu.regId || 'USN'}</span>
                          </div>
                          <button
                            onClick={() => onAssignMentor(stu)}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold shadow-2xs"
                          >
                            Assign
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* LEVEL 3: STUDENTS ASSIGNED TO A PARTICULAR MENTOR */}
      {selectedDept && selectedFaculty && (
        <div className="space-y-4">
          <div className="flex items-center justify-between bg-slate-50 p-3.5 rounded-xl border border-slate-200">
            <div className="flex items-center gap-3">
              <button
                onClick={() => setSelectedFaculty(null)}
                className="p-1 rounded-lg hover:bg-white text-slate-600 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div>
                <h4 className="font-bold text-slate-900 text-xs">
                  Mentees Assigned to {selectedFaculty.name}
                </h4>
                <p className="text-[11px] text-slate-500">
                  {selectedFaculty.designation || 'Faculty Advisor'} &bull; Department of {selectedDept.name}
                </p>
              </div>
            </div>
            <button
              onClick={() => setSelectedFaculty(null)}
              className="text-xs text-emerald-700 font-bold hover:underline"
            >
              Back to Faculty List
            </button>
          </div>

          {(() => {
            const assignedStudents = users.filter(u => u.role === 'student' && u.mentorId === selectedFaculty.id);

            if (assignedStudents.length === 0) {
              return (
                <div className="p-12 text-center text-slate-400 text-xs bg-white rounded-2xl border border-slate-200">
                  No students are currently assigned to {selectedFaculty.name}.
                </div>
              );
            }

            return (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {assignedStudents.map(stu => {
                  const att = studentAttendance.filter(a => a.studentId === stu.id || (stu.regId && a.usn === stu.regId));
                  const hasAtt = att.length > 0;
                  const totalCls = att.reduce((acc, a) => acc + (a.totalClasses || 0), 0);
                  const attCls = att.reduce((acc, a) => acc + (a.attendedClasses || 0), 0);
                  const avgAtt = hasAtt && totalCls > 0 ? Math.round((attCls / totalCls) * 100) : null;

                  const marks = studentMarks.filter(m => m.studentId === stu.id || (stu.regId && m.rollNumber === stu.regId));
                  const avgMark = marks.length > 0
                    ? Math.round(marks.reduce((acc, m) => acc + (m.total ?? 0), 0) / marks.length)
                    : null;

                  const p = stu.mentorshipProfile;
                  const notes = mentorNotes.filter(n => n.studentId === stu.id);

                  return (
                    <div
                      key={stu.id}
                      className="p-4 bg-white rounded-2xl border border-slate-200 shadow-2xs hover:shadow-md transition-all space-y-3 flex flex-col justify-between"
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between">
                          <div>
                            <h5 className="font-bold text-slate-900 text-xs">{stu.name}</h5>
                            <span className="text-[11px] font-mono text-slate-500 block">
                              {stu.regId || 'USN'} • Year {stu.currentAcademicYear || (stu.semester ? Math.ceil(stu.semester / 2) : 1)} {stu.section ? `• Sec ${stu.section}` : ''}
                            </span>
                          </div>
                          {avgAtt !== null ? (
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${avgAtt < 75 ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'}`}>
                              {avgAtt}% Attendance
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">
                              No attendance
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div className="p-2 rounded-lg bg-slate-50">
                            <span className="text-[10px] text-slate-400 uppercase font-semibold block">Assessment Avg</span>
                            <span className="font-bold text-slate-800 text-xs mt-0.5 block">
                              {avgMark !== null ? `${avgMark}%` : 'Pending'}
                            </span>
                          </div>
                          <div className="p-2 rounded-lg bg-slate-50">
                            <span className="text-[10px] text-slate-400 uppercase font-semibold block">Onboarding</span>
                            <span className={`font-bold text-xs mt-0.5 block ${p?.isOnboardingComplete ? 'text-teal-700' : 'text-slate-400'}`}>
                              {p?.isOnboardingComplete ? 'Completed' : 'Pending'}
                            </span>
                          </div>
                        </div>

                        {p?.isOnboardingComplete && p.preferredCareerPath && (
                          <div className="text-[11px] text-slate-600 bg-slate-50 p-2 rounded-lg">
                            <strong>Career Path:</strong> {p.preferredCareerPath}
                          </div>
                        )}
                      </div>

                      <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                        <button
                          onClick={() => onAssignMentor(stu)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-xs"
                        >
                          Reassign Mentor
                        </button>
                        <button
                          onClick={() => onInspectMentee(stu)}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-2xs"
                        >
                          Inspect Profile &amp; Records
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
};

// =========================================================================
// MODALS
// =========================================================================

// Modal 1: Ask My Mentor
interface AskMentorModalProps {
  student: UserProfile;
  mentor?: UserProfile;
  enrolledSubjects: any[];
  onClose: () => void;
  onSubmit: (data: { category: string; subjectId?: string; subjectName?: string; title: string; message: string; priority: string }) => Promise<void>;
}

const AskMentorModal: React.FC<AskMentorModalProps> = ({
  student,
  mentor,
  enrolledSubjects,
  onClose,
  onSubmit
}) => {
  const [category, setCategory] = useState<'academic' | 'exam' | 'lab' | 'admin'>('academic');
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !message.trim()) return;

    setIsSubmitting(true);
    try {
      const selectedSubject = enrolledSubjects.find(s => s.id === selectedSubjectId);
      await onSubmit({
        category,
        subjectId: selectedSubject?.id,
        subjectName: selectedSubject?.name,
        title,
        message,
        priority
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full shadow-xl overflow-hidden animate-in fade-in zoom-in-95">
        <div className="p-4 bg-emerald-50/80 border-b border-emerald-100 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center">
              <MessageCircle className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Ask Your Faculty Mentor</h3>
              <p className="text-[11px] text-slate-500">
                To: {mentor ? mentor.name : 'Assigned Mentor'} ({mentor?.department || 'Department'})
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600 rounded-lg">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Category</label>
            <div className="grid grid-cols-4 gap-2">
              {(['academic', 'exam', 'lab', 'admin'] as const).map(cat => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`py-1.5 rounded-lg border text-center font-medium capitalize transition-all ${
                    category === cat
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Related Subject (Optional)</label>
            <select
              value={selectedSubjectId}
              onChange={(e) => setSelectedSubjectId(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:border-emerald-500"
            >
              <option value="">-- General / No Specific Subject --</option>
              {enrolledSubjects.map(sub => (
                <option key={sub.id} value={sub.id}>{sub.name} ({sub.code})</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Subject / Question Summary *</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Guidance on recovering attendance in Unit 2"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Your Detailed Question / Concern *</label>
            <textarea
              required
              rows={4}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Explain your doubt, reason for absence, or what academic help you need..."
              className="w-full bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-800 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-100">
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-slate-500 text-[11px]">Priority:</span>
              {(['low', 'medium', 'high'] as const).map(p => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPriority(p)}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold capitalize ${
                    priority === p ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg text-slate-600 hover:bg-slate-100 font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting || !title.trim() || !message.trim()}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold disabled:opacity-50 transition-colors shadow-2xs"
              >
                {isSubmitting ? 'Sending...' : 'Send to Mentor'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

// Modal 2: Mentee Comprehensive Inspection Modal & Notes
interface MenteeDetailModalProps {
  mentee: UserProfile;
  currentViewerRole: UserRole;
  existingNotes: MentorNote[];
  allAttendance: StudentSubjectAttendance[];
  allMarks: StudentSubjectMarks[];
  onClose: () => void;
  onAddNote: (data: { note: string; concernType: any; status: MentorFollowUpStatus; actionPlan?: string }) => Promise<void>;
  onUpdateStatus: (noteId: string, status: MentorFollowUpStatus) => Promise<void>;
}

const MenteeDetailModal: React.FC<MenteeDetailModalProps> = ({
  mentee,
  currentViewerRole,
  existingNotes,
  allAttendance,
  allMarks,
  onClose,
  onAddNote,
  onUpdateStatus
}) => {
  const [activeTab, setActiveTab] = useState<'standing' | 'profile' | 'notes'>('standing');
  const [newNote, setNewNote] = useState('');
  const [actionPlan, setActionPlan] = useState('');
  const [concernType, setConcernType] = useState<any>('attendance');
  const [followUpStatus, setFollowUpStatus] = useState<MentorFollowUpStatus>('follow_up_needed');
  const [isSaving, setIsSaving] = useState(false);

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNote.trim()) return;

    setIsSaving(true);
    try {
      await onAddNote({
        note: newNote,
        concernType,
        status: followUpStatus,
        actionPlan
      });
      setNewNote('');
      setActionPlan('');
    } finally {
      setIsSaving(false);
    }
  };

  const hasAttendance = allAttendance.length > 0;
  const totalConducted = allAttendance.reduce((acc, a) => acc + (a.totalClasses || 0), 0);
  const totalAttended = allAttendance.reduce((acc, a) => acc + (a.attendedClasses || 0), 0);
  const avgAttendance = hasAttendance && totalConducted > 0 ? Math.round((totalAttended / totalConducted) * 100) : null;

  const p = mentee.mentorshipProfile;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white rounded-2xl border border-slate-200 max-w-3xl w-full shadow-2xl overflow-hidden max-h-[92vh] flex flex-col animate-in fade-in zoom-in-95">
        {/* Header */}
        <div className="p-4 sm:p-5 bg-gradient-to-r from-emerald-600 to-teal-600 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-white/20 backdrop-blur-xs text-white font-black text-lg flex items-center justify-center shadow-inner">
              {mentee.name.charAt(0)}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-white">{mentee.name}</h3>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-white/20 text-emerald-100">
                  {mentee.regId || 'USN'}
                </span>
              </div>
              <p className="text-xs text-emerald-100 mt-0.5">
                {mentee.department} &bull; Year {mentee.currentAcademicYear || (mentee.semester ? Math.ceil(mentee.semester / 2) : 1)} {mentee.section ? `&bull; Sec ${mentee.section}` : ''}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 text-white/80 hover:text-white rounded-lg hover:bg-white/10">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Sub-tabs */}
        <div className="bg-slate-50 border-b border-slate-200 px-4 py-2 flex items-center gap-2 text-xs font-semibold shrink-0">
          <button
            onClick={() => setActiveTab('standing')}
            className={`px-3 py-1.5 rounded-xl transition-all ${
              activeTab === 'standing' ? 'bg-white text-emerald-800 shadow-2xs font-bold border border-slate-200' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Academic Standing &amp; Ledger
          </button>
          <button
            onClick={() => setActiveTab('profile')}
            className={`px-3 py-1.5 rounded-xl transition-all ${
              activeTab === 'profile' ? 'bg-white text-emerald-800 shadow-2xs font-bold border border-slate-200' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Mentorship Goals &amp; Background
          </button>
          <button
            onClick={() => setActiveTab('notes')}
            className={`px-3 py-1.5 rounded-xl transition-all ${
              activeTab === 'notes' ? 'bg-white text-emerald-800 shadow-2xs font-bold border border-slate-200' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Counseling Notes ({existingNotes.length})
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-5 text-xs flex-1">

          {/* TAB 1: ACADEMIC STANDING & LEDGER */}
          {activeTab === 'standing' && (
            <div className="space-y-4">
              {/* Summary Stats */}
              <div className="grid grid-cols-3 gap-3">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="text-[10px] text-slate-400 font-semibold uppercase block">Attendance</span>
                  <span className={`text-xl font-black mt-1 block ${avgAttendance === null ? 'text-slate-500' : avgAttendance < 75 ? 'text-rose-600' : 'text-emerald-700'}`}>
                    {avgAttendance !== null ? `${avgAttendance}%` : 'Not logged'}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {avgAttendance === null ? 'No sessions' : avgAttendance < 75 ? 'Shortage Warning' : 'Safe / Eligible'}
                  </span>
                </div>

                <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="text-[10px] text-slate-400 font-semibold uppercase block">Enrolled Courses</span>
                  <span className="text-xl font-black text-slate-900 mt-1 block">{allAttendance.length}</span>
                  <span className="text-[10px] text-slate-500">Subjects Tracked</span>
                </div>

                <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="text-[10px] text-slate-400 font-semibold uppercase block">CIA Records</span>
                  <span className="text-xl font-black text-indigo-700 mt-1 block">{allMarks.length}</span>
                  <span className="text-[10px] text-slate-500">Marks published</span>
                </div>
              </div>

              {/* Subject-wise Attendance Table */}
              <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                <div className="p-3 bg-slate-50 border-b border-slate-200 font-bold text-slate-900 text-xs">
                  Subject-Wise Attendance Breakdown
                </div>
                {allAttendance.length === 0 ? (
                  <div className="p-6 text-center text-slate-400 text-xs italic">
                    No attendance records registered for this student yet.
                  </div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                      <tr>
                        <th className="py-2 px-3">Subject</th>
                        <th className="py-2 px-3">Attended</th>
                        <th className="py-2 px-3">Conducted</th>
                        <th className="py-2 px-3">Percentage</th>
                        <th className="py-2 px-3 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {allAttendance.map(sub => (
                        <tr key={sub.subjectId || sub.subjectCode} className="hover:bg-slate-50/60">
                          <td className="py-2.5 px-3 font-semibold text-slate-900">
                            {sub.subjectName}
                            <span className="block text-[10px] font-mono text-slate-400">{sub.subjectCode}</span>
                          </td>
                          <td className="py-2.5 px-3">{sub.attendedClasses}</td>
                          <td className="py-2.5 px-3">{sub.totalClasses}</td>
                          <td className="py-2.5 px-3 font-bold">
                            <span className={sub.percentage < 75 ? 'text-rose-600' : 'text-emerald-700'}>
                              {sub.percentage}%
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              sub.percentage >= 75 ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                            }`}>
                              {sub.percentage >= 75 ? 'Safe' : 'Shortage'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {/* Assessment Marks Table */}
              <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                <div className="p-3 bg-slate-50 border-b border-slate-200 font-bold text-slate-900 text-xs">
                  Continuous Internal Assessments (CIA) Marks
                </div>
                {allMarks.length === 0 ? (
                  <div className="p-6 text-center text-slate-400 text-xs italic">
                    No assessment marks have been officially published for this student yet.
                  </div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                      <tr>
                        <th className="py-2 px-3">Subject</th>
                        <th className="py-2 px-3">Minor 1</th>
                        <th className="py-2 px-3">Minor 2</th>
                        <th className="py-2 px-3">Mid Sem</th>
                        <th className="py-2 px-3">End Sem</th>
                        <th className="py-2 px-3 text-right">Total CIA</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {allMarks.map(m => (
                        <tr key={m.id || m.subjectCode} className="hover:bg-slate-50/60">
                          <td className="py-2.5 px-3 font-semibold text-slate-900">{m.subjectName}</td>
                          <td className="py-2.5 px-3">{m.minor1 !== null && m.minor1 !== undefined ? m.minor1 : '-'}</td>
                          <td className="py-2.5 px-3">{m.minor2 !== null && m.minor2 !== undefined ? m.minor2 : '-'}</td>
                          <td className="py-2.5 px-3">{m.midSem !== null && m.midSem !== undefined ? m.midSem : '-'}</td>
                          <td className="py-2.5 px-3">{m.endSem !== null && m.endSem !== undefined ? m.endSem : '-'}</td>
                          <td className="py-2.5 px-3 text-right font-black text-slate-900">
                            {m.total !== null && m.total !== undefined ? `${m.total}%` : '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: MENTORSHIP GOALS & BACKGROUND (STUDENT ONBOARDING) */}
          {activeTab === 'profile' && (
            <div className="space-y-4">
              {!p?.isOnboardingComplete ? (
                <div className="p-8 text-center text-slate-400 text-xs bg-slate-50 rounded-xl border border-slate-200">
                  <AlertCircle className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                  <p className="font-semibold text-slate-600">Mentorship Onboarding Pending</p>
                  <p className="text-slate-400 mt-1">This student has not yet submitted their personal mentorship profile.</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Academic Background */}
                  <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
                    <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider flex items-center gap-1.5">
                      <GraduationCap className="w-4 h-4 text-emerald-600" />
                      <span>Prior Academic Background</span>
                    </h4>
                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div>
                        <span className="text-[10px] text-slate-400 font-semibold block uppercase">10th Standard</span>
                        <span className="font-bold text-slate-900">{p.tenthBoard || 'CBSE'} • {p.tenthPercentage || 'N/A'}</span>
                        {p.tenthSchoolName && <span className="block text-[11px] text-slate-500">{p.tenthSchoolName}</span>}
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 font-semibold block uppercase">12th / Diploma</span>
                        <span className="font-bold text-slate-900">
                          {p.twelfthOrDiplomaType === '12th'
                            ? `${p.twelfthBoard || 'Board'} (${p.twelfthStream || 'Science'})`
                            : p.diplomaBranch || 'Diploma'} • {p.twelfthPercentage || 'N/A'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Career & Aspirations */}
                  <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
                    <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider flex items-center gap-1.5">
                      <Target className="w-4 h-4 text-emerald-600" />
                      <span>Career Path &amp; Academic Goals</span>
                    </h4>
                    <div className="space-y-2 text-xs">
                      <div>
                        <span className="text-[10px] text-slate-400 font-semibold uppercase block">Preferred Career Direction</span>
                        <span className="font-bold text-emerald-800 text-sm">{p.preferredCareerPath || 'Core Engineering'}</span>
                      </div>
                      {p.shortTermGoals && (
                        <div>
                          <span className="text-[10px] text-slate-400 font-semibold uppercase block">Short-Term Semester Goal</span>
                          <p className="text-slate-800">{p.shortTermGoals}</p>
                        </div>
                      )}
                      {p.longTermGoals && (
                        <div>
                          <span className="text-[10px] text-slate-400 font-semibold uppercase block">Long-Term Goal</span>
                          <p className="text-slate-800">{p.longTermGoals}</p>
                        </div>
                      )}
                      {p.skillsToDevelop && p.skillsToDevelop.length > 0 && (
                        <div>
                          <span className="text-[10px] text-slate-400 font-semibold uppercase block">Skills in Focus</span>
                          <span className="font-medium text-slate-700">{p.skillsToDevelop.join(', ')}</span>
                        </div>
                      )}
                      {p.academicChallenges && (
                        <div>
                          <span className="text-[10px] text-slate-400 font-semibold uppercase block">Declared Challenges</span>
                          <p className="text-amber-800 italic">{p.academicChallenges}</p>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Optional Well-being & Support Needs */}
                  {(p.supportRequirements || p.motivationLevel || p.learningDifficulties) && (
                    <div className="p-4 bg-emerald-50/50 rounded-xl border border-emerald-100 space-y-2 text-xs">
                      <h4 className="font-bold text-emerald-900 text-xs uppercase tracking-wider flex items-center gap-1.5">
                        <HeartHandshake className="w-4 h-4 text-emerald-700" />
                        <span>Support Requirements &amp; Well-Being</span>
                      </h4>
                      {p.supportRequirements && (
                        <p className="text-slate-800">
                          <strong>Requested Support:</strong> {p.supportRequirements}
                        </p>
                      )}
                      {p.motivationLevel && (
                        <p className="text-slate-700">
                          <strong>Self-Assessed Motivation:</strong> <span className="capitalize">{p.motivationLevel}</span>
                        </p>
                      )}
                      {p.learningDifficulties && (
                        <p className="text-slate-700">
                          <strong>Difficulties:</strong> {p.learningDifficulties}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: COUNSELING NOTES & LOGGING */}
          {activeTab === 'notes' && (
            <div className="space-y-4">
              {/* Form to log note */}
              <form onSubmit={handleCreateNote} className="p-4 bg-emerald-50/40 border border-emerald-100 rounded-xl space-y-3">
                <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
                  <Edit3 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Log Private Interaction / Counseling Note</span>
                </h4>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Concern Type</label>
                    <select
                      value={concernType}
                      onChange={(e) => setConcernType(e.target.value as any)}
                      className="w-full bg-white border border-slate-200 rounded-lg p-2 text-slate-800"
                    >
                      <option value="attendance">Attendance Shortage</option>
                      <option value="academic">Assessment Marks</option>
                      <option value="career">Career / Placements</option>
                      <option value="personal">Personal / Health</option>
                      <option value="general">General Check-in</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Follow-up Status</label>
                    <select
                      value={followUpStatus}
                      onChange={(e) => setFollowUpStatus(e.target.value as any)}
                      className="w-full bg-white border border-slate-200 rounded-lg p-2 text-slate-800"
                    >
                      <option value="follow_up_needed">Follow-up Needed</option>
                      <option value="contacted">Contacted / In Discussion</option>
                      <option value="monitoring">Monitoring Attendance</option>
                      <option value="resolved">Resolved</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Discussion &amp; Observations *</label>
                  <textarea
                    required
                    rows={2}
                    value={newNote}
                    onChange={(e) => setNewNote(e.target.value)}
                    placeholder="Enter discussion summary, reasons for absence, or student response..."
                    className="w-full bg-white border border-slate-200 rounded-lg p-2 text-slate-800"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Action Plan Agreed</label>
                  <input
                    type="text"
                    value={actionPlan}
                    onChange={(e) => setActionPlan(e.target.value)}
                    placeholder="e.g. 100% attendance target in next 10 days"
                    className="w-full bg-white border border-slate-200 rounded-lg p-2 text-slate-800"
                  />
                </div>

                <div className="text-right">
                  <button
                    type="submit"
                    disabled={isSaving || !newNote.trim()}
                    className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold disabled:opacity-50 transition-colors shadow-2xs"
                  >
                    {isSaving ? 'Saving...' : 'Save Private Note'}
                  </button>
                </div>
              </form>

              {/* Existing Notes History */}
              <div className="space-y-2">
                <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider">Prior Interaction Ledger</h4>
                {existingNotes.length === 0 ? (
                  <p className="text-slate-400 text-xs italic">No prior notes recorded for this student.</p>
                ) : (
                  existingNotes.map(n => (
                    <div key={n.id} className="p-3 bg-white border border-slate-200 rounded-xl space-y-1.5 shadow-2xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-900 capitalize text-xs">{n.concernType} Note</span>
                        <div className="flex items-center gap-2">
                          <select
                            value={n.status}
                            onChange={(e) => onUpdateStatus(n.id, e.target.value as any)}
                            className="text-[10px] font-bold rounded-lg border border-slate-200 px-2 py-0.5 bg-slate-50"
                          >
                            <option value="follow_up_needed">Follow-up Needed</option>
                            <option value="contacted">Contacted</option>
                            <option value="monitoring">Monitoring</option>
                            <option value="resolved">Resolved</option>
                          </select>
                          <span className="text-[10px] text-slate-400">{n.createdAt?.slice(0, 10)}</span>
                        </div>
                      </div>
                      <p className="text-slate-700 leading-relaxed text-xs">{n.note}</p>
                      {n.actionPlan && (
                        <div className="text-[11px] text-emerald-800 font-medium bg-emerald-50 p-1.5 rounded-md">
                          🎯 Action Plan: {n.actionPlan}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// Modal 3: Assign or Reassign Mentor
interface AssignMentorModalProps {
  student: UserProfile;
  facultyList: UserProfile[];
  onClose: () => void;
  onAssign: (facultyId: string) => Promise<void>;
}

const AssignMentorModal: React.FC<AssignMentorModalProps> = ({
  student,
  facultyList,
  onClose,
  onAssign
}) => {
  const currentMentorId = student.mentorId || '';
  const [selectedFacultyId, setSelectedFacultyId] = useState(
    facultyList.find(f => f.id !== currentMentorId)?.id || facultyList[0]?.id || ''
  );
  const [isAssigning, setIsAssigning] = useState(false);

  const isDuplicateAssignment = Boolean(currentMentorId && selectedFacultyId === currentMentorId);

  const handleAssign = async () => {
    if (!selectedFacultyId || isDuplicateAssignment) return;
    setIsAssigning(true);
    try {
      await onAssign(selectedFacultyId);
    } finally {
      setIsAssigning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full shadow-xl p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <UserPlus className="w-5 h-5 text-emerald-600" />
            <h3 className="text-sm font-bold text-slate-900">
              {currentMentorId ? 'Reassign Faculty Mentor' : 'Assign Faculty Mentor'}
            </h3>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-xs space-y-3">
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
            <span className="text-[10px] text-slate-400 uppercase font-semibold block">Student</span>
            <span className="font-bold text-slate-900 block mt-0.5">{student.name} ({student.regId || 'USN'})</span>
            <span className="text-[11px] text-slate-500">{student.department} &bull; Year {student.currentAcademicYear || 1}</span>
            {currentMentorId && (
              <span className="inline-block mt-1 text-[11px] text-emerald-800 font-medium">
                Current Mentor: {student.mentorName || 'Assigned'}
              </span>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Select Department Faculty Advisor
            </label>
            <select
              value={selectedFacultyId}
              onChange={(e) => setSelectedFacultyId(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-xs text-slate-900 focus:outline-none focus:border-emerald-500 font-medium"
            >
              {facultyList.map(f => (
                <option key={f.id} value={f.id}>
                  {f.name} ({f.designation || 'Faculty'}) {f.id === currentMentorId ? '— (Current Mentor)' : ''}
                </option>
              ))}
            </select>
          </div>

          {isDuplicateAssignment && (
            <p className="text-amber-700 font-medium text-[11px] bg-amber-50 p-2 rounded-lg border border-amber-200">
              ⚠️ This student is already assigned to {student.mentorName || 'this faculty mentor'}. Please select a different faculty member to reassign.
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100"
          >
            Cancel
          </button>
          <button
            onClick={handleAssign}
            disabled={isAssigning || !selectedFacultyId || isDuplicateAssignment}
            className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50 transition-colors shadow-2xs"
          >
            {isAssigning ? 'Saving Assignment...' : currentMentorId ? 'Confirm Reassignment' : 'Confirm Assignment'}
          </button>
        </div>
      </div>
    </div>
  );
};

// =========================================================================
// HELPER UTILITIES
// =========================================================================

function getRoleQuickActions(role: UserRole): string[] {
  switch (role) {
    case 'student':
      return [
        'How many more classes to reach 75%? 📊',
        'Check my marks and weak subjects 🎯',
        'What syllabus did I miss? ❓',
        'Make me a 7-day study plan 📅',
        'Explain DC Machine step by step 💡',
        'Who is my faculty mentor? 👨‍🏫'
      ];
    case 'faculty':
      return [
        'Which of my mentees have attendance below 75%? ⚠️',
        'Which assigned students need academic support? 👥',
        'Show subject-wise performance trends for my mentees 📉',
        'Summary of my assigned mentees 📝',
        'Pending mentorship follow-ups 🔔'
      ];
    case 'hod':
      return [
        'Department mentorship health summary 🏥',
        'Students with attendance shortage ⚠️',
        'Faculty mentorship workload comparison 👥',
        'Department unresolved student concerns 📋'
      ];
    case 'admin':
      return [
        'Institutional mentorship coverage summary 🏛️',
        'Department-wise mentor allocations & gaps 📊',
        'Campus-wide students below 75% attendance ⚠️',
        'Department comparison by student retention 🔍'
      ];
    default:
      return ['Academic summary'];
  }
}

function getRoleInitialGreeting(role: UserRole, user: UserProfile, context: any): string {
  if (role === 'student') {
    const student = context?.student;
    const attPct = student?.overallAttendancePct ?? 78;
    const isSafe = attPct >= 75;

    return `### Hi, ${user.name.split(' ')[0]} 👋
I'm your **personal digital mentor** inside AcademicCore.

### Your Current Standing:
- **Attendance**: **${attPct}%** (${isSafe ? '🟢 Exam Safe' : '🔴 Shortage Warning'})
- **Status**: Live data synchronized from your registered subjects.

### How I Can Guide You:
- 📊 **Attendance Calculation**: Ask *"How many more classes do I need to attend to reach 75%?"*
- 📚 **Missed Topics Catch-up**: Ask *"What syllabus did I miss?"*
- 🎯 **Assessment Improvement**: Identify weak subjects and make 7-day revision plans
- 💡 **Engineering Concepts**: Step-by-step explanations with formulas and examples
- 👨‍🏫 **Faculty Mentor Connection**: Coordinate questions with your assigned faculty advisor

**What would you like help with today?**`;
  }

  if (role === 'faculty') {
    const mentees = context?.faculty?.mentees || [];
    return `### Welcome, Professor ${user.name.split(' ')[0]} 🎓
I'm your **Faculty Mentorship Assistant**.

### Quick Cohort Snapshot:
- **Assigned Mentees**: ${mentees.length} explicitly assigned students
- **Scope**: Direct mentorship cohort records, attendance pacing & CIA scores

I can answer questions like:
- *"Which of my mentees have attendance below 75%?"*
- *"Which assigned students need academic support?"*
- *"Show subject-wise performance trends for my mentees"*

**How can I assist your counseling today?**`;
  }

  if (role === 'hod') {
    const dept = user.departmentCode || user.department;
    return `### Greetings, Dr. ${user.name.split(' ')[0]} (HOD - ${dept}) 🏛️
This is your **Department Mentorship Intelligence System**.

I analyze department-level attendance trends, faculty mentorship quotas, and students requiring intervention across ${dept}.

**Would you like this week's department mentorship health summary?**`;
  }

  return `### AcademicCore Institutional Mentorship Management
Monitoring faculty mentorship coverage, department allocations, and at-risk students across all academic branches.

**How can I assist your institutional oversight today?**`;
}

function formatMarkdownText(text: string): React.ReactNode {
  const lines = text.split('\n');
  return lines.map((line, index) => {
    if (line.startsWith('### ')) {
      return (
        <h4 key={index} className="font-bold text-slate-900 mt-2 mb-1 text-xs">
          {line.replace('### ', '')}
        </h4>
      );
    }
    if (line.startsWith('## ')) {
      return (
        <h3 key={index} className="font-bold text-slate-900 mt-2.5 mb-1 text-sm">
          {line.replace('## ', '')}
        </h3>
      );
    }
    if (line.startsWith('- ') || line.startsWith('* ')) {
      const content = line.substring(2);
      return (
        <div key={index} className="flex items-start gap-1.5 my-0.5 pl-1">
          <span className="text-emerald-600 font-bold">•</span>
          <span>{renderFormattedInline(content)}</span>
        </div>
      );
    }
    return (
      <p key={index} className="my-0.5">
        {renderFormattedInline(line)}
      </p>
    );
  });
}

function renderFormattedInline(str: string): React.ReactNode {
  const parts = str.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={i} className="font-bold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return part;
  });
}
