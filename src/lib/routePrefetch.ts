import { UserRole } from '../types';

const prefetchedKeys = new Set<string>();

const TAB_PREFETCHERS: Record<string, () => Promise<unknown>> = {
  allocated_courses: () => import('../components/modules/AllocatedCoursesModule'),
  classrooms: () => import('../components/modules/ClassroomsModule'),
  attendance: () => import('../components/modules/AttendanceModule'),
  marks: () => import('../components/modules/MarksModule'),
  notes: () => import('../components/modules/MasterNotesModule'),
  syllabus: () => import('../components/modules/SyllabusModule'),
  workload: () => import('../components/modules/WorkloadModule'),
  departments: () => import('../components/modules/DepartmentsModule'),
  users: () => import('../components/modules/UsersModule'),
  queries: () => import('../components/modules/QueriesModule'),
  innovation: () => import('../components/modules/InnovationHubModule'),
  reports: () => import('../components/modules/ReportsModule'),
  announcements: () => import('../components/modules/AnnouncementsModule'),
  lab_ops: () => import('../components/modules/LabOperationsModule'),
  mentor_insight: () => import('../components/modules/MentorInsightModule'),
  outing: () => import('../components/modules/OutingModule'),
  'outing-approvals': () => import('../components/modules/CaretakerOutingPanel'),
  'gate-scanner': () => import('../components/modules/GateScannerPanel'),
  complaints: () => import('../components/modules/ComplaintsModule'),
  'complaint-desk': () => import('../components/modules/ComplaintResolutionPanel'),
  'medical-od-leave': () => import('../components/modules/LeaveModule'),
  'leave-approvals': () => import('../components/modules/LeaveApprovalPanel'),
  'student-welfare': () => import('../components/modules/WelfareProposalModule'),
  'welfare-approvals': () => import('../components/modules/WelfareApprovalPanel'),
  profile: () => import('../components/modules/ProfileModule')
};

const DASHBOARD_PREFETCHERS: Partial<Record<UserRole, () => Promise<unknown>>> = {
  admin: () => import('../components/dashboard/AdminDashboard'),
  hod: () => import('../components/dashboard/HodDashboard'),
  faculty: () => import('../components/dashboard/FacultyDashboard'),
  lab_assistant: () => import('../components/dashboard/LabAssistantDashboard'),
  student: () => import('../components/dashboard/StudentDashboard'),
  caretaker: () => import('../components/dashboard/CaretakerDashboard'),
  security_guard: () => import('../components/modules/GateScannerPanel'),
  associate_dean: () => import('../components/modules/WelfareApprovalPanel')
};

/**
 * Prefetches the lazy-loaded JS chunk for a sidebar navigation route on hover/focus.
 * Each route chunk is requested at most once and failures never affect UI interaction.
 */
export function prefetchRouteChunk(tab: string, role?: UserRole | null): void {
  const key = tab === 'dashboard' && role ? `dashboard:${role}` : tab;
  if (prefetchedKeys.has(key)) return;

  const loader =
    tab === 'dashboard' && role
      ? DASHBOARD_PREFETCHERS[role]
      : TAB_PREFETCHERS[tab];

  if (!loader) return;
  prefetchedKeys.add(key);

  try {
    void Promise.resolve(loader()).catch(() => {
      prefetchedKeys.delete(key);
    });
  } catch {
    prefetchedKeys.delete(key);
  }
}
