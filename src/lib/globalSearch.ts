import { UserRole } from '../types';

export interface SearchSeedProps {
  initialSearchQuery?: string;
  searchSeedKey?: number;
}

export type NavTab =
  | 'dashboard'
  | 'allocated_courses'
  | 'classrooms'
  | 'attendance'
  | 'marks'
  | 'notes'
  | 'syllabus'
  | 'workload'
  | 'departments'
  | 'users'
  | 'queries'
  | 'complaints'
  | 'complaint-desk'
  | 'medical-od-leave'
  | 'leave-approvals'
  | 'innovation'
  | 'reports'
  | 'announcements'
  | 'lab_ops'
  | 'mentor_insight'
  | 'outing'
  | 'outing-approvals'
  | 'gate-scanner'
  | 'student-welfare'
  | 'welfare-approvals'
  | 'profile';

export const ROLE_ALLOWED_TABS: Record<UserRole, readonly NavTab[]> = {
  admin: [
    'dashboard',
    'outing-approvals',
    'gate-scanner',
    'complaint-desk',
    'leave-approvals',
    'welfare-approvals',
    'classrooms',
    'notes',
    'syllabus',
    'workload',
    'departments',
    'users',
    'queries',
    'innovation',
    'mentor_insight',
    'reports',
    'announcements',
    'lab_ops',
    'profile'
  ],
  associate_dean: ['welfare-approvals', 'announcements', 'profile'],
  hod: [
    'dashboard',
    'complaint-desk',
    'leave-approvals',
    'welfare-approvals',
    'classrooms',
    'notes',
    'syllabus',
    'workload',
    'departments',
    'users',
    'queries',
    'innovation',
    'mentor_insight',
    'reports',
    'announcements',
    'lab_ops',
    'profile'
  ],
  faculty: [
    'dashboard',
    'allocated_courses',
    'classrooms',
    'attendance',
    'marks',
    'notes',
    'syllabus',
    'workload',
    'leave-approvals',
    'queries',
    'innovation',
    'mentor_insight',
    'announcements',
    'lab_ops',
    'profile'
  ],
  lab_assistant: [
    'dashboard',
    'allocated_courses',
    'classrooms',
    'attendance',
    'notes',
    'syllabus',
    'lab_ops',
    'queries',
    'innovation',
    'mentor_insight',
    'announcements',
    'profile'
  ],
  student: [
    'dashboard',
    'classrooms',
    'attendance',
    'marks',
    'notes',
    'syllabus',
    'outing',
    'complaints',
    'medical-od-leave',
    'student-welfare',
    'queries',
    'innovation',
    'mentor_insight',
    'announcements',
    'profile'
  ],
  caretaker: ['dashboard', 'outing-approvals', 'announcements', 'profile'],
  security_guard: ['gate-scanner', 'announcements', 'profile']
};

export interface SearchableNavItem {
  id: NavTab;
  title: string;
  description: string;
  keywords: string[];
}

const ALL_NAV_ITEMS: SearchableNavItem[] = [
  {
    id: 'dashboard',
    title: 'Dashboard',
    description: 'Home overview, KPIs & role workspace',
    keywords: ['home', 'overview', 'summary', 'kpi']
  },
  {
    id: 'gate-scanner',
    title: 'Main Gate Scanner',
    description: 'Verify gate passes, QR codes & entry/exit logs',
    keywords: ['security', 'qr', 'barcode', 'check-in', 'check-out', 'main gate', 'nitap-gp', 'ncg']
  },
  {
    id: 'outing',
    title: 'Non-Local Outing',
    description: 'Apply for hostel outing & view digitally signed gate passes',
    keywords: ['non-local-outing', 'gate pass', 'hostel', 'outing', 'caretaker', 'ncg', 'nitap-gp']
  },
  {
    id: 'outing-approvals',
    title: 'Outing & Gate Pass Approvals',
    description: 'Review student outings, verify parent consent & issue signed passes',
    keywords: ['caretaker', 'gate pass', 'hostel', 'outing', 'signature', 'approve', 'ncg']
  },
  {
    id: 'complaints',
    title: 'Complaints & Helpdesk',
    description: 'Raise hostel/campus complaints or anonymous safety reports',
    keywords: ['complaints-helpdesk', 'complaint', 'grievance', 'anonymous', 'helpdesk', 'sla', 'cmp', 'mess', 'wifi']
  },
  {
    id: 'complaint-desk',
    title: 'Complaint Resolution Desk',
    description: 'Triage campus tickets, SLA overdue items & safety escalations',
    keywords: ['complaint', 'grievance', 'anonymous', 'helpdesk', 'sla', 'overdue', 'cmp', 'triage']
  },
  {
    id: 'medical-od-leave',
    title: 'Medical & OD Leave',
    description: 'Submit medical prescriptions or On-Duty event leave requests',
    keywords: ['medical', 'od', 'on duty', 'leave', 'attendance', 'hackathon', 'sports', 'lve']
  },
  {
    id: 'leave-approvals',
    title: 'Leave & OD Approvals',
    description: 'Faculty recommendation and HOD/Admin medical & OD leave approval',
    keywords: ['medical', 'od', 'on duty', 'leave', 'attendance', 'condonation', 'lve']
  },
  {
    id: 'student-welfare',
    title: 'Clubs & Venue Booking',
    description: 'Submit club fest proposals, budgets & book campus venues',
    keywords: ['club', 'fest', 'auditorium', 'venue', 'budget', 'dean', 'wel', 'seminar', 'lawn']
  },
  {
    id: 'welfare-approvals',
    title: 'Student Welfare & Events',
    description: 'Sanction club budgets, check venue clashes & approve events',
    keywords: ['club', 'fest', 'auditorium', 'venue', 'budget', 'dean', 'associate dean', 'wel']
  },
  {
    id: 'allocated_courses',
    title: 'Allocated Courses',
    description: 'Teaching load, assigned subjects & classroom schedule',
    keywords: ['courses', 'subjects', 'teaching', 'faculty']
  },
  {
    id: 'classrooms',
    title: 'Classrooms & Cohorts',
    description: 'Department sections, student rosters & mapped subjects',
    keywords: ['classroom', 'section', 'roster', 'students']
  },
  {
    id: 'attendance',
    title: 'Attendance & Photo Assist',
    description: 'Mark lecture attendance, face recognition & shortage tracking',
    keywords: ['attendance', 'biometric', 'face', 'shortage', '75%', 'absent', 'present']
  },
  {
    id: 'marks',
    title: 'Marks & Internal CIA',
    description: 'Assessment scores, CIA marks & student grades',
    keywords: ['marks', 'cia', 'grades', 'scores', 'exam']
  },
  {
    id: 'notes',
    title: 'Master Notes & Batches',
    description: 'Repository of unit lecture notes & academic batches',
    keywords: ['notes', 'pdf', 'materials', 'batches', 'resources']
  },
  {
    id: 'syllabus',
    title: 'Syllabus Adherence',
    description: 'Track syllabus units, topics & contact hours coverage',
    keywords: ['syllabus', 'curriculum', 'units', 'topics', 'hours']
  },
  {
    id: 'workload',
    title: 'Faculty Workload',
    description: 'Weekly contact hours & credit matrix',
    keywords: ['workload', 'hours', 'credits', 'schedule']
  },
  {
    id: 'departments',
    title: 'Departments Directory',
    description: 'Academic branches, programs & department structure',
    keywords: ['department', 'branch', 'cse', 'eee', 'ece', 'mech', 'civil']
  },
  {
    id: 'users',
    title: 'Users & Identity Directory',
    description: 'Manage students, faculty, HODs, guards, caretakers & deans',
    keywords: ['users', 'directory', 'student', 'faculty', 'staff', 'usn', 'roll']
  },
  {
    id: 'queries',
    title: 'Queries & Grievances',
    description: 'Academic doubts, re-evaluation & mentor communication tickets',
    keywords: ['query', 'ticket', 'doubt', 'grievance', 'support']
  },
  {
    id: 'innovation',
    title: 'Innovation & Research',
    description: 'Campus R&D projects & technical challenges',
    keywords: ['innovation', 'research', 'incubation', 'project']
  },
  {
    id: 'mentor_insight',
    title: 'Mentor Insight',
    description: 'Mentorship guidance & holistic academic progress',
    keywords: ['mentor', 'insight', 'counselling', 'risk']
  },
  {
    id: 'reports',
    title: 'Reports & Analytics',
    description: 'Institutional attendance & assessment audits',
    keywords: ['reports', 'analytics', 'audit', 'export', 'naac']
  },
  {
    id: 'announcements',
    title: 'Circulars & Notices',
    description: 'Official institutional announcements & urgent circulars',
    keywords: ['announcements', 'circulars', 'notices', 'urgent', 'pinned']
  },
  {
    id: 'lab_ops',
    title: 'Lab Operations',
    description: 'Laboratory equipment health & session inventory',
    keywords: ['lab', 'equipment', 'hardware', 'maintenance']
  },
  {
    id: 'profile',
    title: 'Official Profile',
    description: 'Account details, student face recognition & credentials',
    keywords: ['profile', 'face recognition', 'biometric', 'account', 'credentials']
  }
];

export function normalizeSearchQuery(q: string): string {
  return (q || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Multi-word token matching across arbitrary fields (e.g. "cse auditorium" or "525077 medical").
 */
export function matchesSearchTokens(
  query: string,
  fields: Array<string | number | null | undefined>
): boolean {
  const normalizedQuery = normalizeSearchQuery(query);
  if (!normalizedQuery) return true;

  const tokens = normalizedQuery.split(' ').filter(Boolean);
  if (tokens.length === 0) return true;

  const haystack = fields
    .filter((f) => f !== null && f !== undefined && String(f).trim() !== '')
    .map((f) => String(f).toLowerCase())
    .join(' ');

  if (!haystack) return false;
  return tokens.every((token) => haystack.includes(token));
}

/**
 * Returns only navigation modules authorized for the active effectiveRole.
 */
export function getSearchableNavItemsForRole(role: UserRole | null | undefined): SearchableNavItem[] {
  if (!role) return [];
  const allowedSet = new Set<NavTab>(ROLE_ALLOWED_TABS[role] || []);
  return ALL_NAV_ITEMS.filter((item) => allowedSet.has(item.id));
}

export interface RankableSearchResult {
  id: string;
  tab: NavTab;
  category: 'module' | 'record';
  title: string;
  subtitle: string;
  code?: string;
  keywords?: string[];
  searchQuery?: string;
  recordId?: string;
}

/**
 * Scores and sorts search results prioritizing exact codes/USNs, then title prefix, then title/fields, then keywords.
 */
export function rankSearchResults<T extends RankableSearchResult>(query: string, items: T[]): T[] {
  const norm = normalizeSearchQuery(query);
  if (!norm) return items;

  const tokens = norm.split(' ').filter(Boolean);

  const scoreItem = (item: T): number => {
    let score = 0;
    const code = (item.code || '').trim().toLowerCase();
    const title = (item.title || '').trim().toLowerCase();
    const subtitle = (item.subtitle || '').trim().toLowerCase();
    const keywords = (item.keywords || []).map((k) => k.toLowerCase()).join(' ');

    if (code) {
      if (code === norm) score += 1000;
      else if (code.startsWith(norm)) score += 600;
      else if (tokens.every((t) => code.includes(t))) score += 450;
    }

    if (title === norm) score += 400;
    else if (title.startsWith(norm)) score += 250;
    else if (tokens.every((t) => title.includes(t))) score += 140;

    if (tokens.every((t) => subtitle.includes(t))) score += 80;
    if (tokens.some((t) => keywords.includes(t))) score += 30;

    // Slight boost for specific matching records over generic section tabs when query is long
    if (item.category === 'record' && score >= 80) {
      score += 15;
    }
    return score;
  };

  return [...items]
    .map((item) => ({ item, score: scoreItem(item) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title))
    .map(({ item }) => item);
}
