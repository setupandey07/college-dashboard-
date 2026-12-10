import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AcademicDataProvider } from './context/AcademicDataContext';
import { Header } from './components/layout/Header';
import { Sidebar, NavTab } from './components/layout/Sidebar';
import { RoleSwitcherBanner } from './components/common/RoleSwitcherBanner';
import { FirebaseRulesBanner } from './components/common/FirebaseRulesBanner';
import { LoginPage } from './components/auth/LoginPage';
import { VerifyingScreen } from './components/auth/VerifyingScreen';
import { CompleteProfilePage } from './components/auth/CompleteProfilePage';
import { UserRole } from './types';
import { ShieldAlert } from 'lucide-react';

// Dashboards
import { AdminDashboard } from './components/dashboard/AdminDashboard';
import { HodDashboard } from './components/dashboard/HodDashboard';
import { FacultyDashboard } from './components/dashboard/FacultyDashboard';
import { LabAssistantDashboard } from './components/dashboard/LabAssistantDashboard';
import { StudentDashboard } from './components/dashboard/StudentDashboard';

// Modules
import { AttendanceModule } from './components/modules/AttendanceModule';
import { MarksModule } from './components/modules/MarksModule';
import { SyllabusModule } from './components/modules/SyllabusModule';
import { WorkloadModule } from './components/modules/WorkloadModule';
import { DepartmentsModule } from './components/modules/DepartmentsModule';
import { UsersModule } from './components/modules/UsersModule';
import { QueriesModule } from './components/modules/QueriesModule';
import { InnovationHubModule } from './components/modules/InnovationHubModule';
import { ReportsModule } from './components/modules/ReportsModule';
import { AnnouncementsModule } from './components/modules/AnnouncementsModule';
import { LabOperationsModule } from './components/modules/LabOperationsModule';
import { MasterNotesModule } from './components/modules/MasterNotesModule';
import { ProfileModule } from './components/modules/ProfileModule';
import { FloatingStudyCompanion } from './components/companion/FloatingStudyCompanion';
import { ClassroomsModule } from './components/modules/ClassroomsModule';
import { MentorInsightModule } from './components/modules/MentorInsightModule';
import { AllocatedCoursesModule } from './components/modules/AllocatedCoursesModule';
import { OutingModule } from './components/modules/OutingModule';
import { CaretakerDashboard } from './components/dashboard/CaretakerDashboard';
import { CaretakerOutingPanel } from './components/modules/CaretakerOutingPanel';
import { GateScannerPanel } from './components/modules/GateScannerPanel';
import { ComplaintsModule } from './components/modules/ComplaintsModule';
import { ComplaintResolutionPanel } from './components/modules/ComplaintResolutionPanel';
import { LeaveModule } from './components/modules/LeaveModule';
import { LeaveApprovalPanel } from './components/modules/LeaveApprovalPanel';
import { WelfareProposalModule } from './components/modules/WelfareProposalModule';
import { WelfareApprovalPanel } from './components/modules/WelfareApprovalPanel';
import { UrgentNoticeModal } from './components/common/UrgentNoticeModal';

const AppContent: React.FC = () => {
  const { authState, currentRole, actualRole, currentUser } = useAuth();
  const [currentTab, setCurrentTab] = useState<NavTab>('dashboard');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [syllabusSubjectId, setSyllabusSubjectId] = useState<string | undefined>(undefined);
  const [allocatedCourseSubjectId, setAllocatedCourseSubjectId] = useState<string | undefined>(undefined);

  const handleNavigate = (tab: NavTab, options?: { subjectId?: string }) => {
    if (tab === 'syllabus') {
      setSyllabusSubjectId(options?.subjectId);
    } else if (tab === 'allocated_courses') {
      setAllocatedCourseSubjectId(options?.subjectId);
    }
    setCurrentTab(tab);
  };

  // 1. Direct URL Protection & Synchronization
  useEffect(() => {
    if (authState !== 'AUTHORIZED') return;

    const handleUrlProtection = () => {
      if (typeof window === 'undefined') return;
      const path = (window.location.pathname || '/').toLowerCase();

      // Role path map
      const rolePrefixes: Record<string, UserRole> = {
        '/admin': 'admin',
        '/student': 'student',
        '/faculty': 'faculty',
        '/hod': 'hod',
        '/lab': 'lab_assistant',
        '/caretaker': 'caretaker',
        '/security': 'security_guard',
        '/security_guard': 'security_guard',
        '/associate_dean': 'associate_dean',
        '/welfare': 'associate_dean',
        '/dean': 'associate_dean'
      };

      for (const [prefix, role] of Object.entries(rolePrefixes)) {
        if (path === prefix || path.startsWith(`${prefix}/`)) {
          // If user's actual database role does not match this route and user is not admin
          if (actualRole !== 'admin' && actualRole !== role) {
            console.warn(`[RouteGuard] Direct access restricted: ${path} not allowed for actual role ${actualRole}`);
            const destination = `/${actualRole}`;
            if (window.history.pushState) {
              window.history.pushState({}, '', destination);
            }
          }
          break;
        }
      }
    };

    handleUrlProtection();
    window.addEventListener('popstate', handleUrlProtection);
    return () => window.removeEventListener('popstate', handleUrlProtection);
  }, [authState, actualRole]);

  // Tab permissions validation when role changes (e.g. Admin visiting Student view)
  useEffect(() => {
    const roleAllowedTabs: Record<UserRole, NavTab[]> = {
      admin: ['dashboard', 'outing-approvals', 'gate-scanner', 'complaint-desk', 'leave-approvals', 'welfare-approvals', 'classrooms', 'notes', 'syllabus', 'workload', 'departments', 'users', 'queries', 'innovation', 'mentor_insight', 'reports', 'announcements', 'lab_ops', 'profile'],
      associate_dean: ['welfare-approvals', 'announcements', 'profile'],
      hod: ['dashboard', 'complaint-desk', 'leave-approvals', 'welfare-approvals', 'classrooms', 'notes', 'syllabus', 'workload', 'departments', 'users', 'queries', 'innovation', 'mentor_insight', 'reports', 'announcements', 'lab_ops', 'profile'],
      faculty: ['dashboard', 'allocated_courses', 'classrooms', 'attendance', 'marks', 'notes', 'syllabus', 'workload', 'leave-approvals', 'queries', 'innovation', 'mentor_insight', 'announcements', 'lab_ops', 'profile'],
      lab_assistant: ['dashboard', 'allocated_courses', 'classrooms', 'attendance', 'notes', 'syllabus', 'lab_ops', 'queries', 'innovation', 'mentor_insight', 'announcements', 'profile'],
      student: ['dashboard', 'classrooms', 'attendance', 'marks', 'notes', 'syllabus', 'outing', 'complaints', 'medical-od-leave', 'student-welfare', 'queries', 'innovation', 'mentor_insight', 'announcements', 'profile'],
      caretaker: ['dashboard', 'outing-approvals', 'announcements', 'profile'],
      security_guard: ['gate-scanner', 'announcements', 'profile']
    };

    const allowed = roleAllowedTabs[currentRole] || [];
    if (!allowed.includes(currentTab)) {
      if ((currentRole === 'admin' || currentRole === 'hod') && (currentTab === 'attendance' || currentTab === 'marks')) {
        setCurrentTab('reports');
      } else {
        setCurrentTab(
          currentRole === 'security_guard'
            ? 'gate-scanner'
            : currentRole === 'associate_dean'
            ? 'welfare-approvals'
            : 'dashboard'
        );
      }
    }
  }, [currentRole, currentTab]);

  // 2. Authentication Gates (Zero dashboard flash)
  if (authState === 'INITIAL_LOADING') {
    return (
      <VerifyingScreen
        message="Connecting to AcademicCore..."
        subMessage="Initializing secure session and checking institutional configuration..."
      />
    );
  }

  if (authState === 'SIGNING_IN' || authState === 'VERIFYING_PROFILE') {
    return (
      <VerifyingScreen
        message="Verifying your AcademicCore account..."
        subMessage="Checking institutional credentials and resolving authoritative role permissions..."
      />
    );
  }

  if (authState === 'UNAUTHENTICATED' || authState === 'ACCESS_DENIED') {
    return <LoginPage />;
  }

  // 2.5 First-Time Profile Completion & Subject Onboarding Gate
  // Incomplete profiles or faculty/lab assistants without completed initial subject onboarding are gated
  const isFacultyOrLab =
    actualRole === 'faculty' ||
    actualRole === 'lab_assistant' ||
    currentUser?.role === 'faculty' ||
    currentUser?.role === 'lab_assistant';

  const needsSubjectOnboarding = Boolean(isFacultyOrLab && !currentUser?.hasCompletedSubjectOnboarding);
  const isProfileExplicitlyComplete = Boolean(
    currentUser?.profileCompleted === true || currentUser?.isProfileComplete === true
  );

  if (currentUser && actualRole !== 'admin' && ((!isProfileExplicitlyComplete && currentUser.isProfileComplete === false) || needsSubjectOnboarding)) {
    return <CompleteProfilePage />;
  }

  // 3. Authorized View: Render role-specific dashboard when tab is 'dashboard'
  const renderDashboard = () => {
    switch (currentRole) {
      case 'admin':
        return <AdminDashboard onNavigate={setCurrentTab} />;
      case 'associate_dean':
        return <WelfareApprovalPanel />;
      case 'hod':
        return <HodDashboard onNavigate={setCurrentTab} />;
      case 'faculty':
        return (
          <FacultyDashboard
            onNavigate={handleNavigate}
            onOpenAiAssistant={() => window.dispatchEvent(new Event('open-study-companion'))}
          />
        );
      case 'lab_assistant':
        return <LabAssistantDashboard onNavigate={setCurrentTab} />;
      case 'student':
        return (
          <StudentDashboard
            onNavigate={setCurrentTab}
            onOpenAiAssistant={() => window.dispatchEvent(new Event('open-study-companion'))}
          />
        );
      case 'caretaker':
        return <CaretakerDashboard onNavigate={setCurrentTab} />;
      case 'security_guard':
        return <GateScannerPanel />;
      default:
        return <AdminDashboard onNavigate={setCurrentTab} />;
    }
  };

  // Render main content based on selected tab
  const renderContent = () => {
    switch (currentTab) {
      case 'dashboard':
        return renderDashboard();
      case 'allocated_courses':
        return (
          <AllocatedCoursesModule
            initialSubjectId={allocatedCourseSubjectId}
            onNavigate={handleNavigate}
          />
        );
      case 'classrooms':
        return (
          <ClassroomsModule
            onNavigateToSyllabus={(subId) => {
              setSyllabusSubjectId(subId);
              setCurrentTab('syllabus');
            }}
          />
        );
      case 'attendance':
        return <AttendanceModule />;
      case 'marks':
        return <MarksModule />;
      case 'notes':
        return <MasterNotesModule />;
      case 'syllabus':
        return (
          <SyllabusModule
            initialSubjectId={syllabusSubjectId}
            key={syllabusSubjectId || 'default-syllabus'}
          />
        );
      case 'workload':
        return <WorkloadModule />;
      case 'departments':
        return (
          <DepartmentsModule
            onNavigateToSyllabus={(subId) => {
              setSyllabusSubjectId(subId);
              setCurrentTab('syllabus');
            }}
          />
        );
      case 'users':
        return <UsersModule />;
      case 'queries':
        return <QueriesModule />;
      case 'innovation':
        return <InnovationHubModule />;
      case 'reports':
        if (currentRole !== 'admin' && currentRole !== 'hod') {
          return (
            <div className="bg-white p-8 rounded-2xl border border-red-200 text-center space-y-3 m-6 shadow-xs">
              <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <h2 className="text-base font-bold text-slate-900">Access Restricted</h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                Institutional Reports & Analytics are reserved for authorized Department Heads and Institutional Administrators only.
              </p>
            </div>
          );
        }
        return <ReportsModule />;
      case 'announcements':
        return <AnnouncementsModule />;
      case 'lab_ops':
        return <LabOperationsModule />;
      case 'mentor_insight':
        return <MentorInsightModule />;
      case 'outing':
        return <OutingModule />;
      case 'outing-approvals':
        if (currentRole !== 'caretaker' && actualRole !== 'admin') {
          return (
            <div className="bg-white p-8 rounded-2xl border border-red-200 text-center space-y-3 m-6 shadow-xs">
              <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <h2 className="text-base font-bold text-slate-900">Access Restricted</h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                Hostel Outing Approvals &amp; Online Signature Issuance are reserved for authorized Hostel Caretakers only.
              </p>
            </div>
          );
        }
        return <CaretakerOutingPanel />;
      case 'gate-scanner':
        if (currentRole !== 'security_guard' && actualRole !== 'admin') {
          return (
            <div className="bg-white p-8 rounded-2xl border border-red-200 text-center space-y-3 m-6 shadow-xs">
              <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <h2 className="text-base font-bold text-slate-900">Access Restricted</h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                Main Gate QR Scanner &amp; Entry/Exit Logs are reserved for authorized Security Guards and Administrators.
              </p>
            </div>
          );
        }
        return <GateScannerPanel />;
      case 'complaints':
        return <ComplaintsModule />;
      case 'complaint-desk':
        if (currentRole !== 'admin' && currentRole !== 'hod') {
          return (
            <div className="bg-white p-8 rounded-2xl border border-red-200 text-center space-y-3 m-6 shadow-xs">
              <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <h2 className="text-base font-bold text-slate-900">Access Restricted</h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                The Campus Complaint Resolution Desk is reserved for authorized Department Heads and Institutional Administrators only.
              </p>
            </div>
          );
        }
        return <ComplaintResolutionPanel />;
      case 'medical-od-leave':
        return <LeaveModule />;
      case 'leave-approvals':
        if (currentRole !== 'faculty' && currentRole !== 'hod' && currentRole !== 'admin') {
          return (
            <div className="bg-white p-8 rounded-2xl border border-red-200 text-center space-y-3 m-6 shadow-xs">
              <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <h2 className="text-base font-bold text-slate-900">Access Restricted</h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                Medical &amp; OD Leave Approvals are reserved for Faculty, Department Heads, and Institutional Administrators.
              </p>
            </div>
          );
        }
        return <LeaveApprovalPanel />;
      case 'student-welfare':
        return <WelfareProposalModule />;
      case 'welfare-approvals':
        if (currentRole !== 'associate_dean' && currentRole !== 'hod' && actualRole !== 'admin') {
          return (
            <div className="bg-white p-8 rounded-2xl border border-red-200 text-center space-y-3 m-6 shadow-xs">
              <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <h2 className="text-base font-bold text-slate-900">Access Restricted</h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                Student Welfare event approvals, budget sanctions, and campus venue scheduling are reserved for the Associate Dean (Student Welfare), HODs, and Administrators.
              </p>
            </div>
          );
        }
        return <WelfareApprovalPanel />;
      case 'profile':
        return <ProfileModule />;
      default:
        return renderDashboard();
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F8F5] flex text-[#14382C]">
      {/* Light Mint-Sage Institutional Sidebar */}
      <Sidebar
        currentTab={currentTab}
        onSelectTab={(tab) => handleNavigate(tab)}
        isMobileOpen={isMobileMenuOpen}
        onCloseMobile={() => setIsMobileMenuOpen(false)}
      />

      {/* Main Right Content Section */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Dev Simulator Role Switcher Banner */}
        <RoleSwitcherBanner />

        {/* Institutional Header */}
        <Header
          currentTab={currentTab}
          onSelectTab={(tab) => handleNavigate(tab)}
          onOpenAiAssistant={() => window.dispatchEvent(new Event('open-study-companion'))}
          onNavigateToProfile={() => setCurrentTab('profile')}
          onOpenMobileMenu={() => setIsMobileMenuOpen(true)}
        />

        {/* Dynamic Page Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-7 max-w-7xl w-full mx-auto">
          <FirebaseRulesBanner />
          {renderContent()}
        </main>
      </div>

      {/* Floating AI Study Companion (Bottom-Right) */}
      <FloatingStudyCompanion />

      {/* Urgent Circular Pop-up Modal for other users */}
      <UrgentNoticeModal onNavigateToAnnouncements={() => setCurrentTab('announcements')} />
    </div>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <AcademicDataProvider>
        <AppContent />
      </AcademicDataProvider>
    </AuthProvider>
  );
}
