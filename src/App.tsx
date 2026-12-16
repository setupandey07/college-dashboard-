import React, { useState, useEffect, lazy, Suspense } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AcademicDataProvider } from './context/AcademicDataContext';
import { GlobalNavigateOptions, Header } from './components/layout/Header';
import { Sidebar, NavTab } from './components/layout/Sidebar';
import { RoleSwitcherBanner } from './components/common/RoleSwitcherBanner';
import { FirebaseRulesBanner } from './components/common/FirebaseRulesBanner';
import { AppErrorBoundary } from './components/common/AppErrorBoundary';
import { LoginPage } from './components/auth/LoginPage';
import { VerifyingScreen } from './components/auth/VerifyingScreen';
import { UrgentNoticeModal } from './components/common/UrgentNoticeModal';
import { UserRole } from './types';
import { getDefaultLandingTabForRole } from './lib/roleResolution';
import { ROLE_ALLOWED_TABS, SearchSeedProps } from './lib/globalSearch';
import { Loader2, ShieldAlert } from 'lucide-react';

// Lazy-loaded onboarding & dashboards
const CompleteProfilePage = lazy(() =>
  import('./components/auth/CompleteProfilePage').then((m) => ({ default: m.CompleteProfilePage }))
);
const AdminDashboard = lazy(() =>
  import('./components/dashboard/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);
const HodDashboard = lazy(() =>
  import('./components/dashboard/HodDashboard').then((m) => ({ default: m.HodDashboard }))
);
const FacultyDashboard = lazy(() =>
  import('./components/dashboard/FacultyDashboard').then((m) => ({ default: m.FacultyDashboard }))
);
const LabAssistantDashboard = lazy(() =>
  import('./components/dashboard/LabAssistantDashboard').then((m) => ({ default: m.LabAssistantDashboard }))
);
const StudentDashboard = lazy(() =>
  import('./components/dashboard/StudentDashboard').then((m) => ({ default: m.StudentDashboard }))
);
const CaretakerDashboard = lazy(() =>
  import('./components/dashboard/CaretakerDashboard').then((m) => ({ default: m.CaretakerDashboard }))
);

// Lazy-loaded feature modules & floating AI companion
const AttendanceModule = lazy(() =>
  import('./components/modules/AttendanceModule').then((m) => ({ default: m.AttendanceModule }))
);
const MarksModule = lazy(() =>
  import('./components/modules/MarksModule').then((m) => ({ default: m.MarksModule }))
);
const SyllabusModule = lazy(() =>
  import('./components/modules/SyllabusModule').then((m) => ({ default: m.SyllabusModule }))
);
const WorkloadModule = lazy(() =>
  import('./components/modules/WorkloadModule').then((m) => ({ default: m.WorkloadModule }))
);
const DepartmentsModule = lazy(() =>
  import('./components/modules/DepartmentsModule').then((m) => ({ default: m.DepartmentsModule }))
);
const UsersModule = lazy(() =>
  import('./components/modules/UsersModule').then((m) => ({ default: m.UsersModule }))
);
const QueriesModule = lazy(() =>
  import('./components/modules/QueriesModule').then((m) => ({ default: m.QueriesModule }))
);
const InnovationHubModule = lazy(() =>
  import('./components/modules/InnovationHubModule').then((m) => ({ default: m.InnovationHubModule }))
);
const ReportsModule = lazy(() =>
  import('./components/modules/ReportsModule').then((m) => ({ default: m.ReportsModule }))
);
const AnnouncementsModule = lazy(() =>
  import('./components/modules/AnnouncementsModule').then((m) => ({ default: m.AnnouncementsModule }))
);
const LabOperationsModule = lazy(() =>
  import('./components/modules/LabOperationsModule').then((m) => ({ default: m.LabOperationsModule }))
);
const MasterNotesModule = lazy(() =>
  import('./components/modules/MasterNotesModule').then((m) => ({ default: m.MasterNotesModule }))
);
const ProfileModule = lazy(() =>
  import('./components/modules/ProfileModule').then((m) => ({ default: m.ProfileModule }))
);
const FloatingStudyCompanion = lazy(() =>
  import('./components/companion/FloatingStudyCompanion').then((m) => ({ default: m.FloatingStudyCompanion }))
);
const ClassroomsModule = lazy(() =>
  import('./components/modules/ClassroomsModule').then((m) => ({ default: m.ClassroomsModule }))
);
const MentorInsightModule = lazy(() =>
  import('./components/modules/MentorInsightModule').then((m) => ({ default: m.MentorInsightModule }))
);
const AllocatedCoursesModule = lazy(() =>
  import('./components/modules/AllocatedCoursesModule').then((m) => ({ default: m.AllocatedCoursesModule }))
);
const OutingModule = lazy(() =>
  import('./components/modules/OutingModule').then((m) => ({ default: m.OutingModule }))
);
const CaretakerOutingPanel = lazy(() =>
  import('./components/modules/CaretakerOutingPanel').then((m) => ({ default: m.CaretakerOutingPanel }))
);
const GateScannerPanel = lazy(() =>
  import('./components/modules/GateScannerPanel').then((m) => ({ default: m.GateScannerPanel }))
);
const ComplaintsModule = lazy(() =>
  import('./components/modules/ComplaintsModule').then((m) => ({ default: m.ComplaintsModule }))
);
const ComplaintResolutionPanel = lazy(() =>
  import('./components/modules/ComplaintResolutionPanel').then((m) => ({ default: m.ComplaintResolutionPanel }))
);
const LeaveModule = lazy(() =>
  import('./components/modules/LeaveModule').then((m) => ({ default: m.LeaveModule }))
);
const LeaveApprovalPanel = lazy(() =>
  import('./components/modules/LeaveApprovalPanel').then((m) => ({ default: m.LeaveApprovalPanel }))
);
const WelfareProposalModule = lazy(() =>
  import('./components/modules/WelfareProposalModule').then((m) => ({ default: m.WelfareProposalModule }))
);
const WelfareApprovalPanel = lazy(() =>
  import('./components/modules/WelfareApprovalPanel').then((m) => ({ default: m.WelfareApprovalPanel }))
);

const ModuleLoadingFallback: React.FC<{ fullScreen?: boolean }> = ({ fullScreen = false }) => (
  <div
    className={
      fullScreen
        ? 'min-h-screen bg-[#F4F8F5] flex items-center justify-center p-6'
        : 'bg-white/80 border border-slate-200/80 rounded-2xl p-10 flex items-center justify-center gap-3 text-slate-600 shadow-xs'
    }
  >
    <Loader2 className="w-5 h-5 animate-spin text-emerald-700" />
    <span className="text-sm font-semibold">Loading module...</span>
  </div>
);

const AccessRestrictedNotice: React.FC<{ message: string }> = ({ message }) => (
  <div className="bg-white p-8 rounded-2xl border border-red-200 text-center space-y-3 m-6 shadow-xs">
    <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
      <ShieldAlert className="w-6 h-6" />
    </div>
    <h2 className="text-base font-bold text-slate-900">Access Restricted</h2>
    <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">{message}</p>
  </div>
);

const DevFacultyGeminiTestPage = import.meta.env.DEV
  ? React.lazy(() =>
      import('./components/dev/FacultyGeminiTestPage').then((m) => ({
        default: m.FacultyGeminiTestPage,
      }))
    )
  : null;

const AppContent: React.FC = () => {
  const { authState, effectiveRole, actualRole, currentUser, firebaseUser } = useAuth();
  const [currentTab, setCurrentTab] = useState<NavTab>('dashboard');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [syllabusSubjectId, setSyllabusSubjectId] = useState<string | undefined>(undefined);
  const [allocatedCourseSubjectId, setAllocatedCourseSubjectId] = useState<string | undefined>(undefined);
  const [moduleSearchSeed, setModuleSearchSeed] = useState<{
    tab: NavTab;
    query: string;
    key: number;
  } | null>(null);

  const handleNavigate = (tab: NavTab, options?: GlobalNavigateOptions) => {
    if (tab === 'syllabus') {
      setSyllabusSubjectId(options?.subjectId);
    } else if (tab === 'allocated_courses') {
      setAllocatedCourseSubjectId(options?.subjectId);
    }

    if (options?.searchQuery && options.searchQuery.trim()) {
      setModuleSearchSeed({
        tab,
        query: options.searchQuery.trim(),
        key: Date.now()
      });
    } else if (moduleSearchSeed && moduleSearchSeed.tab !== tab) {
      setModuleSearchSeed(null);
    }

    setCurrentTab(tab);
  };

  const seedProps = (tab: NavTab): SearchSeedProps =>
    moduleSearchSeed && moduleSearchSeed.tab === tab
      ? { initialSearchQuery: moduleSearchSeed.query, searchSeedKey: moduleSearchSeed.key }
      : {};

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

  // Reset active tab cleanly when authenticated user identity changes (prevent stale tab leakage)
  useEffect(() => {
    setModuleSearchSeed(null);
    setCurrentTab(getDefaultLandingTabForRole(effectiveRole));
  }, [firebaseUser?.uid, actualRole]);

  // Tab permissions validation when role changes (e.g. Admin visiting Student view)
  useEffect(() => {
    if (!effectiveRole) {
      setCurrentTab('dashboard');
      return;
    }

    const allowed = ROLE_ALLOWED_TABS[effectiveRole] || [];
    if (!allowed.includes(currentTab)) {
      if ((effectiveRole === 'admin' || effectiveRole === 'hod') && (currentTab === 'attendance' || currentTab === 'marks')) {
        setCurrentTab('reports');
      } else {
        setCurrentTab(getDefaultLandingTabForRole(effectiveRole));
      }
    }
  }, [effectiveRole, currentTab]);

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

  if (authState === 'UNAUTHENTICATED' || authState === 'ACCESS_DENIED' || !effectiveRole) {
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
    return (
      <Suspense fallback={<ModuleLoadingFallback fullScreen />}>
        <CompleteProfilePage />
      </Suspense>
    );
  }

  // Dev-only isolated Gemini Document Intelligence test utility (/dev/ai-test)
  if (
    import.meta.env.DEV &&
    DevFacultyGeminiTestPage &&
    typeof window !== 'undefined' &&
    window.location.pathname === '/dev/ai-test'
  ) {
    return (
      <React.Suspense
        fallback={
          <VerifyingScreen
            message="Loading Dev AI Test Utility..."
            subMessage="Initializing isolated syllabus intelligence test view..."
          />
        }
      >
        <DevFacultyGeminiTestPage />
      </React.Suspense>
    );
  }

  // 3. Authorized View: Render role-specific dashboard when tab is 'dashboard' (fail-closed)
  const renderDashboard = () => {
    switch (effectiveRole) {
      case 'admin':
        if (actualRole !== 'admin') {
          return (
            <AccessRestrictedNotice message="Administrator dashboard access is restricted to verified institutional administrators only." />
          );
        }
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
        return <GateScannerPanel {...seedProps('gate-scanner')} />;
      default:
        return (
          <AccessRestrictedNotice message="Unable to resolve an authorized dashboard for this account role." />
        );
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
        return <AttendanceModule {...seedProps('attendance')} />;
      case 'marks':
        return <MarksModule />;
      case 'notes':
        return <MasterNotesModule {...seedProps('notes')} />;
      case 'syllabus':
        return (
          <SyllabusModule
            initialSubjectId={syllabusSubjectId}
            key={syllabusSubjectId || 'default-syllabus'}
            {...seedProps('syllabus')}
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
        if (effectiveRole !== 'admin' && effectiveRole !== 'hod') {
          return (
            <AccessRestrictedNotice message="Users & Student Identity Directory is reserved for Department Heads and Institutional Administrators only." />
          );
        }
        return <UsersModule {...seedProps('users')} />;
      case 'queries':
        return <QueriesModule {...seedProps('queries')} />;
      case 'innovation':
        return <InnovationHubModule />;
      case 'reports':
        if (effectiveRole !== 'admin' && effectiveRole !== 'hod') {
          return (
            <AccessRestrictedNotice message="Institutional Reports & Analytics are reserved for authorized Department Heads and Institutional Administrators only." />
          );
        }
        return <ReportsModule />;
      case 'announcements':
        return <AnnouncementsModule {...seedProps('announcements')} />;
      case 'lab_ops':
        return <LabOperationsModule />;
      case 'mentor_insight':
        return <MentorInsightModule />;
      case 'outing':
        return <OutingModule {...seedProps('outing')} />;
      case 'outing-approvals':
        if (effectiveRole !== 'caretaker' && actualRole !== 'admin') {
          return (
            <AccessRestrictedNotice message="Hostel Outing Approvals & Online Signature Issuance are reserved for authorized Hostel Caretakers only." />
          );
        }
        return <CaretakerOutingPanel {...seedProps('outing-approvals')} />;
      case 'gate-scanner':
        if (effectiveRole !== 'security_guard' && actualRole !== 'admin') {
          return (
            <AccessRestrictedNotice message="Main Gate QR Scanner & Entry/Exit Logs are reserved for authorized Security Guards and Administrators." />
          );
        }
        return <GateScannerPanel {...seedProps('gate-scanner')} />;
      case 'complaints':
        return <ComplaintsModule {...seedProps('complaints')} />;
      case 'complaint-desk':
        if (effectiveRole !== 'admin' && effectiveRole !== 'hod') {
          return (
            <AccessRestrictedNotice message="The Campus Complaint Resolution Desk is reserved for authorized Department Heads and Institutional Administrators only." />
          );
        }
        return <ComplaintResolutionPanel {...seedProps('complaint-desk')} />;
      case 'medical-od-leave':
        return <LeaveModule {...seedProps('medical-od-leave')} />;
      case 'leave-approvals':
        if (effectiveRole !== 'faculty' && effectiveRole !== 'hod' && effectiveRole !== 'admin') {
          return (
            <AccessRestrictedNotice message="Medical & OD Leave Approvals are reserved for Faculty, Department Heads, and Institutional Administrators." />
          );
        }
        return <LeaveApprovalPanel {...seedProps('leave-approvals')} />;
      case 'student-welfare':
        return <WelfareProposalModule {...seedProps('student-welfare')} />;
      case 'welfare-approvals':
        if (effectiveRole !== 'associate_dean' && effectiveRole !== 'hod' && actualRole !== 'admin') {
          return (
            <AccessRestrictedNotice message="Student Welfare event approvals, budget sanctions, and campus venue scheduling are reserved for the Associate Dean (Student Welfare), HODs, and Administrators." />
          );
        }
        return <WelfareApprovalPanel {...seedProps('welfare-approvals')} />;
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
          onSelectTab={(tab, options) => handleNavigate(tab, options)}
          onOpenAiAssistant={
            effectiveRole &&
            ['student', 'faculty', 'hod', 'lab_assistant', 'admin'].includes(effectiveRole)
              ? () => window.dispatchEvent(new Event('open-study-companion'))
              : undefined
          }
          onNavigateToProfile={() => setCurrentTab('profile')}
          onOpenMobileMenu={() => setIsMobileMenuOpen(true)}
        />

        {/* Dynamic Page Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-7 max-w-7xl w-full mx-auto">
          <FirebaseRulesBanner />
          <AppErrorBoundary
            key={`${effectiveRole || 'anon'}-${currentTab}`}
            scopeLabel={currentTab}
            onReset={() => setCurrentTab(getDefaultLandingTabForRole(effectiveRole))}
          >
            <Suspense fallback={<ModuleLoadingFallback />}>
              {renderContent()}
            </Suspense>
          </AppErrorBoundary>
        </main>
      </div>

      {/* Floating AI Study Companion (Academic & Oversight Roles Only) */}
      {effectiveRole &&
        ['student', 'faculty', 'hod', 'lab_assistant', 'admin'].includes(effectiveRole) && (
          <Suspense fallback={null}>
            <FloatingStudyCompanion />
          </Suspense>
        )}

      {/* Urgent Circular Pop-up Modal for other users */}
      <UrgentNoticeModal onNavigateToAnnouncements={() => setCurrentTab('announcements')} />
    </div>
  );
};

export default function App() {
  return (
    <AppErrorBoundary scopeLabel="AcademicCore" fullScreen resetLabel="Reload Application">
      <AuthProvider>
        <AcademicDataProvider>
          <AppContent />
        </AcademicDataProvider>
      </AuthProvider>
    </AppErrorBoundary>
  );
}
