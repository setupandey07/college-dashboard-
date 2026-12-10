import React, { useState, useRef, useEffect, useDeferredValue, useMemo, useCallback } from 'react';
import {
  Bell,
  Sparkles,
  ChevronDown,
  UserCheck,
  Search,
  CheckCircle2,
  Shield,
  GraduationCap,
  Building2,
  Check,
  LogOut,
  RotateCcw,
  Eye,
  X,
  Trash2,
  ArrowRight
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAcademicData } from '../../context/AcademicDataContext';
import { UserRole } from '../../types';
import { filterQueriesForUser } from '../../lib/queryPrivacy';
import {
  CampusComplaint,
  OutingRequest,
  StudentLeaveRequest,
  WelfareEventProposal
} from '../../types';
import {
  getSearchableNavItemsForRole,
  matchesSearchTokens,
  RankableSearchResult,
  rankSearchResults
} from '../../lib/globalSearch';
import {
  subscribeActiveCheckedOutOutings,
  subscribeAllOutings,
  subscribeStudentOutings
} from '../../services/firestore/outings';
import { subscribeAllComplaints, subscribeStudentComplaints } from '../../services/firestore/complaints';
import {
  subscribeAllLeaveRequests,
  subscribeDepartmentLeaveRequests,
  subscribeStudentLeaveRequests
} from '../../services/firestore/leaves';
import { subscribeAllWelfareProposals, subscribeStudentWelfareProposals } from '../../services/firestore/welfare';
import { NavTab } from './Sidebar';

export interface GlobalNavigateOptions {
  subjectId?: string;
  searchQuery?: string;
  recordId?: string;
}

interface HeaderProps {
  currentTab: string;
  onSelectTab?: (tab: NavTab, options?: GlobalNavigateOptions) => void;
  onOpenAiAssistant?: () => void;
  onNavigateToProfile: () => void;
  onOpenMobileMenu: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  currentTab,
  onSelectTab,
  onOpenAiAssistant,
  onNavigateToProfile,
  onOpenMobileMenu
}) => {
  const {
    currentUser,
    firebaseUser,
    actualRole,
    effectiveRole,
    currentRole,
    setRole,
    returnToAdmin,
    logout,
    isDevRoleSwitcherActive,
    isSimulatingRole
  } = useAuth();
  const {
    announcements,
    queries,
    users,
    subjects,
    departments,
    notifications,
    noticeNotifications,
    unreadNotificationCount,
    markNotificationRead,
    markAllNotificationsRead,
    markNoticeNotificationsAsRead,
    deleteNotification,
    clearAllNotifications
  } = useAcademicData();
  const [showNotifications, setShowNotifications] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showRoleMenu, setShowRoleMenu] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [hasActivatedRecordSearch, setHasActivatedRecordSearch] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const [roleOutings, setRoleOutings] = useState<OutingRequest[]>([]);
  const [roleActiveCheckedOut, setRoleActiveCheckedOut] = useState<OutingRequest[]>([]);
  const [roleComplaints, setRoleComplaints] = useState<CampusComplaint[]>([]);
  const [roleLeaves, setRoleLeaves] = useState<StudentLeaveRequest[]>([]);
  const [roleProposals, setRoleProposals] = useState<WelfareEventProposal[]>([]);

  const roleMenuRef = useRef<HTMLDivElement>(null);
  const notifMenuRef = useRef<HTMLDivElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const activeSearchRole = effectiveRole || currentRole;

  // Activate lazy role-scoped record subscriptions once user opens or types >= 2 chars in search
  useEffect(() => {
    if (!hasActivatedRecordSearch && deferredSearchQuery.trim().length >= 2) {
      setHasActivatedRecordSearch(true);
    }
  }, [deferredSearchQuery, hasActivatedRecordSearch]);

  useEffect(() => {
    setRoleOutings([]);
    setRoleActiveCheckedOut([]);
    setRoleComplaints([]);
    setRoleLeaves([]);
    setRoleProposals([]);
    setHighlightedIndex(0);
  }, [activeSearchRole, firebaseUser?.uid]);

  useEffect(() => {
    if (!hasActivatedRecordSearch || !firebaseUser?.uid) return;
    const uid = firebaseUser.uid;
    const deptCode = (currentUser?.departmentCode || '').trim().toUpperCase();
    const unsubs: Array<() => void> = [];

    if (activeSearchRole === 'student') {
      unsubs.push(subscribeStudentOutings(uid, setRoleOutings, () => {}));
      unsubs.push(subscribeStudentComplaints(uid, setRoleComplaints, () => {}));
      unsubs.push(subscribeStudentLeaveRequests(uid, setRoleLeaves, () => {}));
      unsubs.push(subscribeStudentWelfareProposals(uid, setRoleProposals, () => {}));
    } else if (activeSearchRole === 'caretaker') {
      unsubs.push(subscribeAllOutings(setRoleOutings, () => {}));
    } else if (activeSearchRole === 'security_guard') {
      unsubs.push(subscribeActiveCheckedOutOutings(setRoleActiveCheckedOut, () => {}));
    } else if (activeSearchRole === 'faculty') {
      if (deptCode && deptCode !== 'UNASSIGNED') {
        unsubs.push(subscribeDepartmentLeaveRequests(deptCode, setRoleLeaves, () => {}));
      }
    } else if (activeSearchRole === 'hod') {
      unsubs.push(subscribeAllComplaints(setRoleComplaints, () => {}));
      if (deptCode && deptCode !== 'UNASSIGNED') {
        unsubs.push(subscribeDepartmentLeaveRequests(deptCode, setRoleLeaves, () => {}));
      }
      unsubs.push(subscribeAllWelfareProposals(setRoleProposals, () => {}));
    } else if (activeSearchRole === 'associate_dean') {
      unsubs.push(subscribeAllWelfareProposals(setRoleProposals, () => {}));
    } else if (activeSearchRole === 'admin' && actualRole === 'admin') {
      unsubs.push(subscribeAllOutings(setRoleOutings, () => {}));
      unsubs.push(subscribeAllComplaints(setRoleComplaints, () => {}));
      unsubs.push(subscribeAllLeaveRequests(setRoleLeaves, () => {}));
      unsubs.push(subscribeAllWelfareProposals(setRoleProposals, () => {}));
    }

    return () => {
      unsubs.forEach((u) => {
        try {
          u();
        } catch {
          // ignore unsubscribe failure
        }
      });
    };
  }, [hasActivatedRecordSearch, activeSearchRole, actualRole, firebaseUser?.uid, currentUser?.departmentCode]);

  // Global Cmd+K / Ctrl+K shortcut to focus Header Search
  useEffect(() => {
    const handleGlobalKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen(true);
        setHasActivatedRecordSearch(true);
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', handleGlobalKey);
    return () => window.removeEventListener('keydown', handleGlobalKey);
  }, []);

  // Close popups on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (roleMenuRef.current && !roleMenuRef.current.contains(e.target as Node)) {
        setShowRoleMenu(false);
      }
      if (notifMenuRef.current && !notifMenuRef.current.contains(e.target as Node)) {
        setShowNotifications(false);
      }
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setShowProfileMenu(false);
      }
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setIsSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const searchResults = useMemo<RankableSearchResult[]>(() => {
    const q = deferredSearchQuery.trim();
    const navItems = getSearchableNavItemsForRole(activeSearchRole);
    const navResults: RankableSearchResult[] = navItems.map((nav) => ({
      id: `nav-${nav.id}`,
      tab: nav.id,
      category: 'module',
      title: nav.title,
      subtitle: nav.description,
      keywords: [nav.id, ...nav.keywords]
    }));

    if (!q) {
      return navResults.slice(0, 7);
    }

    const candidates: RankableSearchResult[] = navResults.filter((item) =>
      matchesSearchTokens(q, [item.title, item.subtitle, ...(item.keywords || [])])
    );

    if (q.length >= 2) {
      // Announcements visible across all authenticated roles
      announcements.forEach((a) => {
        if (matchesSearchTokens(q, [a.title, a.content, a.authorName, a.departmentCode, a.department, a.category])) {
          candidates.push({
            id: `anc-${a.id}`,
            tab: 'announcements',
            category: 'record',
            title: a.title,
            subtitle: `Circular • ${a.authorName} (${a.date})`,
            searchQuery: a.title,
            recordId: a.id
          });
        }
      });

      // Course / Subject matches for academic roles
      if (['student', 'faculty', 'lab_assistant', 'hod', 'admin'].includes(activeSearchRole)) {
        subjects.forEach((s) => {
          if (matchesSearchTokens(q, [s.code, s.name, s.departmentCode, s.facultyName])) {
            candidates.push({
              id: `sub-${s.id}`,
              tab: 'syllabus',
              category: 'record',
              title: `${s.code} — ${s.name}`,
              subtitle: `Syllabus • ${s.departmentCode || 'Course'} (Sem ${s.semester || '-'})`,
              code: s.code,
              searchQuery: s.code,
              recordId: s.id
            });
          }
        });
      }

      // Role-scoped records
      if (activeSearchRole === 'student') {
        roleOutings.forEach((o) => {
          if (matchesSearchTokens(q, [o.passCode, o.destinationCity, o.reason, o.status])) {
            candidates.push({
              id: `out-${o.id}`,
              tab: 'outing',
              category: 'record',
              title: `${o.destinationCity} (${o.passCode || o.status.toUpperCase()})`,
              subtitle: `Outing • ${o.departureDateTime?.slice(0, 10) || ''}`,
              code: o.passCode,
              searchQuery: o.passCode || o.destinationCity,
              recordId: o.id
            });
          }
        });
        roleComplaints.forEach((c) => {
          if (matchesSearchTokens(q, [c.ticketCode, c.title, c.location, c.category, c.status])) {
            candidates.push({
              id: `cmp-${c.id}`,
              tab: 'complaints',
              category: 'record',
              title: c.title,
              subtitle: `Complaint ${c.ticketCode} • ${c.location}`,
              code: c.ticketCode,
              searchQuery: c.ticketCode,
              recordId: c.id
            });
          }
        });
        roleLeaves.forEach((l) => {
          if (matchesSearchTokens(q, [l.leaveCode, l.title, l.issuerOrOrganizer, l.category, ...(l.affectedCourseCodes || [])])) {
            candidates.push({
              id: `lve-${l.id}`,
              tab: 'medical-od-leave',
              category: 'record',
              title: l.title,
              subtitle: `Leave ${l.leaveCode} • ${l.fromDate} → ${l.toDate}`,
              code: l.leaveCode,
              searchQuery: l.leaveCode,
              recordId: l.id
            });
          }
        });
        roleProposals.forEach((p) => {
          if (matchesSearchTokens(q, [p.proposalCode, p.eventTitle, p.clubOrCouncilName, p.venue])) {
            candidates.push({
              id: `wel-${p.id}`,
              tab: 'student-welfare',
              category: 'record',
              title: p.eventTitle,
              subtitle: `Proposal ${p.proposalCode} • ${p.clubOrCouncilName}`,
              code: p.proposalCode,
              searchQuery: p.proposalCode,
              recordId: p.id
            });
          }
        });
      }

      if (activeSearchRole === 'caretaker' || (activeSearchRole === 'admin' && actualRole === 'admin')) {
        roleOutings.forEach((o) => {
          if (matchesSearchTokens(q, [o.passCode, o.studentName, o.usn, o.destinationCity, o.hostelBlock])) {
            candidates.push({
              id: `out-adm-${o.id}`,
              tab: 'outing-approvals',
              category: 'record',
              title: `${o.studentName} (${o.usn}) — ${o.destinationCity}`,
              subtitle: `Outing ${o.passCode || o.status} • Hostel ${o.hostelBlock}`,
              code: o.passCode || o.usn,
              searchQuery: o.passCode || o.usn || o.studentName,
              recordId: o.id
            });
          }
        });
      }

      if (activeSearchRole === 'security_guard' || (activeSearchRole === 'admin' && actualRole === 'admin')) {
        // Quick lookup jump into Main Gate Scanner
        candidates.push({
          id: `gate-verify-${q}`,
          tab: 'gate-scanner',
          category: 'record',
          title: `Verify Pass "${q.toUpperCase()}" in Main Gate Scanner`,
          subtitle: 'Pre-fill Gate Pass Code / QR Lookup',
          code: q.toUpperCase(),
          searchQuery: q.toUpperCase()
        });
        roleActiveCheckedOut.forEach((o) => {
          if (matchesSearchTokens(q, [o.passCode, o.studentName, o.usn, o.hostelBlock, o.destinationCity])) {
            candidates.push({
              id: `gate-out-${o.id}`,
              tab: 'gate-scanner',
              category: 'record',
              title: `${o.studentName} (${o.usn}) — Checked Out`,
              subtitle: `Pass ${o.passCode || 'N/A'} • Hostel ${o.hostelBlock}`,
              code: o.passCode || o.usn,
              searchQuery: o.passCode || o.usn,
              recordId: o.id
            });
          }
        });
      }

      if (activeSearchRole === 'faculty' || activeSearchRole === 'hod' || (activeSearchRole === 'admin' && actualRole === 'admin')) {
        roleLeaves.forEach((l) => {
          if (matchesSearchTokens(q, [l.leaveCode, l.studentName, l.usn, l.issuerOrOrganizer, l.status, ...(l.affectedCourseCodes || [])])) {
            candidates.push({
              id: `lve-rev-${l.id}`,
              tab: 'leave-approvals',
              category: 'record',
              title: `${l.studentName} (${l.usn}) — ${l.title}`,
              subtitle: `Leave ${l.leaveCode} • ${l.status.replace('_', ' ')}`,
              code: l.leaveCode,
              searchQuery: l.leaveCode || l.usn,
              recordId: l.id
            });
          }
        });
      }

      if (activeSearchRole === 'hod' || (activeSearchRole === 'admin' && actualRole === 'admin')) {
        roleComplaints.forEach((c) => {
          const searchableFields = c.isAnonymous
            ? [c.ticketCode, c.title, c.location, c.category, c.status]
            : [c.ticketCode, c.title, c.location, c.studentName, c.usn, c.category];
          if (matchesSearchTokens(q, searchableFields)) {
            candidates.push({
              id: `cmp-desk-${c.id}`,
              tab: 'complaint-desk',
              category: 'record',
              title: `${c.ticketCode} — ${c.title}`,
              subtitle: `Complaint • ${c.location} (${c.status})`,
              code: c.ticketCode,
              searchQuery: c.ticketCode,
              recordId: c.id
            });
          }
        });
      }

      if (activeSearchRole === 'associate_dean' || activeSearchRole === 'hod' || (activeSearchRole === 'admin' && actualRole === 'admin')) {
        roleProposals.forEach((p) => {
          if (matchesSearchTokens(q, [p.proposalCode, p.eventTitle, p.clubOrCouncilName, p.venue, p.submittedByName, p.usn])) {
            candidates.push({
              id: `wel-app-${p.id}`,
              tab: 'welfare-approvals',
              category: 'record',
              title: `${p.proposalCode} — ${p.eventTitle}`,
              subtitle: `${p.clubOrCouncilName} • ${p.venue.replace(/_/g, ' ')}`,
              code: p.proposalCode,
              searchQuery: p.proposalCode || p.eventTitle,
              recordId: p.id
            });
          }
        });
      }

      if (activeSearchRole === 'admin' || activeSearchRole === 'hod') {
        const hodDept = (currentUser?.departmentCode || '').trim().toUpperCase();
        users.forEach((u) => {
          if (activeSearchRole === 'hod' && hodDept && (u.departmentCode || '').trim().toUpperCase() !== hodDept) {
            return;
          }
          if (matchesSearchTokens(q, [u.name, u.regId, u.email, u.departmentCode, u.role])) {
            candidates.push({
              id: `usr-${u.id}`,
              tab: 'users',
              category: 'record',
              title: `${u.name}${u.regId ? ` (${u.regId})` : ''}`,
              subtitle: `Directory • ${u.role.toUpperCase()} • ${u.departmentCode || u.department || ''}`,
              code: u.regId,
              searchQuery: u.regId || u.name,
              recordId: u.id
            });
          }
        });

        departments.forEach((d) => {
          if (matchesSearchTokens(q, [d.code, d.name])) {
            candidates.push({
              id: `dept-${d.id}`,
              tab: 'departments',
              category: 'record',
              title: `${d.code} — ${d.name}`,
              subtitle: 'Academic Department',
              code: d.code,
              searchQuery: d.code,
              recordId: d.id
            });
          }
        });
      }
    }

    return rankSearchResults(q, candidates).slice(0, 12);
  }, [
    deferredSearchQuery,
    activeSearchRole,
    actualRole,
    announcements,
    subjects,
    departments,
    users,
    currentUser?.departmentCode,
    roleOutings,
    roleActiveCheckedOut,
    roleComplaints,
    roleLeaves,
    roleProposals
  ]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [deferredSearchQuery, activeSearchRole]);

  const handleSelectSearchResult = useCallback(
    (result: RankableSearchResult) => {
      setIsSearchOpen(false);
      onSelectTab?.(result.tab, {
        ...(result.tab === 'syllabus' && result.recordId ? { subjectId: result.recordId } : {}),
        ...(result.searchQuery ? { searchQuery: result.searchQuery } : {}),
        ...(result.recordId ? { recordId: result.recordId } : {})
      });
      searchInputRef.current?.blur();
    },
    [onSelectTab]
  );

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setIsSearchOpen(false);
      searchInputRef.current?.blur();
      return;
    }

    if (!isSearchOpen && (e.key === 'ArrowDown' || e.key === 'Enter')) {
      setIsSearchOpen(true);
      setHasActivatedRecordSearch(true);
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (searchResults.length > 0) {
        setHighlightedIndex((prev) => (prev + 1) % searchResults.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (searchResults.length > 0) {
        setHighlightedIndex((prev) => (prev - 1 + searchResults.length) % searchResults.length);
      }
    } else if (e.key === 'Enter' && searchResults.length > 0) {
      e.preventDefault();
      const target = searchResults[highlightedIndex] || searchResults[0];
      if (target) {
        handleSelectSearchResult(target);
      }
    }
  };

  const rolesList: { role: UserRole; title: string; subtitle: string; icon: string }[] = [
    { role: 'admin', title: 'Admin', subtitle: 'Academic Affairs & Governance', icon: '🏛️' },
    { role: 'associate_dean', title: 'Associate Dean (SW)', subtitle: 'Club Events, Grants & Venue Booking', icon: '🎭' },
    { role: 'hod', title: 'HOD', subtitle: 'Department Head Portal', icon: '🎓' },
    { role: 'faculty', title: 'Faculty', subtitle: 'Teaching & Course Evaluation', icon: '📚' },
    { role: 'lab_assistant', title: 'Lab Assistant', subtitle: 'Laboratory & Hardware In-Charge', icon: '🔬' },
    { role: 'caretaker', title: 'Hostel Caretaker', subtitle: 'Gate Pass & Outing Verification', icon: '🛂' },
    { role: 'security_guard', title: 'Security Guard', subtitle: 'Main Gate QR & Entry/Exit Log', icon: '🛡️' },
    { role: 'student', title: 'Student', subtitle: 'Enrolled Undergraduate Student', icon: '🎒' }
  ];

  const currentRoleMeta = rolesList.find(r => r.role === currentRole) || rolesList[0];

  const userVisibleQueries = filterQueriesForUser(queries, currentUser, currentRole);
  const pendingQueriesCount = userVisibleQueries.filter(q => q.status === 'open' || q.status === 'in_progress').length;
  const recentNotifications = announcements.slice(0, 4);

  const getInitials = (name: string) => {
    const parts = name.replace(/^Dr\.\s*|^Prof\.\s*|^Mr\.\s*/i, '').trim().split(' ');
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return (name[0] + (name[1] || '')).toUpperCase();
  };

  const getBreadcrumb = () => {
    switch (currentRole) {
      case 'admin':
        return 'NIT Academic Governance / Office of the Dean';
      case 'associate_dean':
        return 'Student Welfare Governance / Associate Dean Portal';
      case 'hod':
        return `${currentUser.department && currentUser.department !== 'Unassigned Department' ? currentUser.department : 'Academic Department'} / HOD Portal`;
      case 'faculty':
        return `Faculty of Engineering / ${currentUser.department && currentUser.department !== 'Unassigned Department' ? currentUser.department : 'Department'}`;
      case 'lab_assistant':
        return 'Central Computing Facility / Advanced Systems Lab';
      case 'caretaker':
        return 'Hostel Administration / Non-Local Outing & Gate Pass Portal';
      case 'security_guard':
        return 'Main Gate Security / Entry & Exit Verification Portal';
      case 'student': {
        const dept = currentUser.departmentCode && currentUser.departmentCode !== 'UNASSIGNED' ? currentUser.departmentCode : 'Undergraduate';
        const sem = currentUser.semester && currentUser.semester > 0 ? ` (Sem ${currentUser.semester})` : '';
        return `Undergraduate Academic Portal / B.Tech ${dept}${sem}`;
      }
      default:
        return 'National Institute of Technology / AcademicCore';
    }
  };

  const getPageTitle = () => {
    switch (currentTab) {
      case 'dashboard':
        return 'Academic Administration Dashboard';
      case 'allocated_courses':
        return 'Allocated Courses & Teaching Load';
      case 'attendance':
        return 'Attendance & Class Photo Evidence Registry';
      case 'marks':
        return 'Internal Assessment Marks & Grade Registry';
      case 'reports':
        return 'Reports & Analytics';
      case 'notes':
        return 'Master Notes & Academic Batches Repository';
      case 'syllabus':
        return 'Syllabus Adherence & Contact Hours Audit';
      case 'workload':
        return 'Faculty Workload & Credit Allocation Matrix';
      case 'departments':
        return 'Academic Departments & Program Directory';
      case 'users':
        return 'Institutional Identity & User Directory';
      case 'queries':
        return 'Grievance Redressal & Academic Queries';
      case 'complaints':
        return 'Student Complaints & Campus Problem Helpdesk';
      case 'complaint-desk':
        return 'Campus Complaint Resolution Desk';
      case 'medical-od-leave':
        return 'Medical & On-Duty (OD) Leave Management';
      case 'leave-approvals':
        return 'Medical & On-Duty Leave Approvals';
      case 'innovation':
        return 'Innovation Cell, R&D & Incubation Hub';
      case 'announcements':
        return 'Official Circulars & Senate Notifications';
      case 'lab_ops':
        return 'Laboratory Operations & Equipment Health';
      case 'mentor_insight':
        return 'Mentorship & Holistic Student Insight';
      case 'outing':
        return 'Non-Local Hostel Outing & Gate Pass';
      case 'outing-approvals':
        return 'Hostel Outing Approvals & Digital Signatures';
      case 'gate-scanner':
        return 'Main Gate QR Scanner & Entry/Exit Log';
      case 'student-welfare':
        return 'Clubs, Cultural Events & Campus Venue Booking';
      case 'welfare-approvals':
        return 'Student Welfare, Club Events & Venue Sanction';
      case 'profile':
        return 'Official Academic Credential Profile';
      default:
        return 'Academic Management System';
    }
  };

  return (
    <header className="sticky top-0 z-30 bg-white border-b border-[#D9E6DE]">
      <div className="px-4 sm:px-6 py-2.5 flex items-center justify-between gap-4">
        {/* Left: Mobile Toggle & Global SaaS Search Bar matching reference */}
        <div className="flex items-center gap-3 flex-1 max-w-xl">
          <button
            onClick={onOpenMobileMenu}
            className="md:hidden p-2 text-[#3D6052] hover:text-[#14382C] hover:bg-[#EBF3EE] rounded-lg border border-[#D9E6DE]"
            aria-label="Toggle Navigation"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>

          {/* Interactive Role-Scoped Global Search Bar [⌘K / Ctrl+K] */}
          <div className="relative w-full" ref={searchContainerRef}>
            <Search className="w-4 h-4 text-[#6F8B7F] absolute left-3.5 top-3 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              role="combobox"
              aria-expanded={isSearchOpen}
              aria-autocomplete="list"
              placeholder="Search modules, USN, pass codes, tickets... (Ctrl+K)"
              value={searchQuery}
              onFocus={() => {
                setIsSearchOpen(true);
                setHasActivatedRecordSearch(true);
              }}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setIsSearchOpen(true);
              }}
              onKeyDown={handleSearchKeyDown}
              className="w-full text-xs pl-10 pr-20 py-2.5 bg-[#F4F8F6] border border-[#D9E6DE] rounded-xl focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#1B8B67] focus:border-[#1B8B67] text-[#14382C] placeholder-[#6F8B7F] transition-all"
            />
            <div className="absolute right-2.5 top-2 flex items-center gap-1.5">
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setHighlightedIndex(0);
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Clear global search"
                  className="p-1 rounded-md text-[#6F8B7F] hover:text-[#14382C] hover:bg-[#EBF3EE] transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <div className="hidden sm:flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#EBF3EE] border border-[#D0E2D6] text-[10px] font-semibold text-[#4D6D61]">
                <span>⌘</span>
                <span>K</span>
              </div>
            </div>

            {isSearchOpen && (
              <div
                role="listbox"
                className="absolute left-0 right-0 mt-2 bg-white border border-[#D9E6DE] rounded-2xl shadow-xl overflow-hidden z-50"
              >
                <div className="px-3.5 py-2 border-b border-[#EAF0EC] bg-[#F7FBF8] flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[#527568]">
                  <span>
                    {searchQuery.trim()
                      ? `Search Results (${searchResults.length})`
                      : 'Quick Navigation (Role Scoped)'}
                  </span>
                  <span className="font-normal normal-case text-[#6F8B7F]">
                    ↑↓ navigate • Enter open • Esc close
                  </span>
                </div>

                {searchResults.length === 0 ? (
                  <div className="p-6 text-center space-y-2">
                    <p className="text-xs font-semibold text-[#14382C]">
                      No matching modules or records for &ldquo;{searchQuery.trim()}&rdquo;
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        searchInputRef.current?.focus();
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#F4F8F6] border border-[#D9E6DE] text-[11px] font-semibold text-[#14382C] hover:bg-[#EBF3EE] cursor-pointer"
                    >
                      <X className="w-3 h-3" /> Clear Search
                    </button>
                  </div>
                ) : (
                  <div className="max-h-80 overflow-y-auto divide-y divide-[#F0F5F1]">
                    {searchResults.map((res, idx) => {
                      const active = idx === highlightedIndex;
                      return (
                        <button
                          key={res.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onMouseEnter={() => setHighlightedIndex(idx)}
                          onClick={() => handleSelectSearchResult(res)}
                          className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                            active ? 'bg-[#EAF5EF]' : 'hover:bg-[#F7FBF8]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span
                                className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded border ${
                                  res.category === 'record'
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : 'bg-slate-100 text-slate-700 border-slate-200'
                                }`}
                              >
                                {res.category === 'record' ? 'Record' : 'Page'}
                              </span>
                              <p className="text-xs font-bold text-[#14382C] truncate">{res.title}</p>
                            </div>
                            <p className="text-[11px] text-[#527568] truncate mt-0.5">{res.subtitle}</p>
                          </div>
                          <ArrowRight className="w-3.5 h-3.5 text-[#1B8B67] shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Controls: Live Pill, Role Selector, Notifications, AI Copilot, Profile */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {/* Live Status Pill: ● Live • AY 2026-27 */}
          <div className="hidden lg:flex items-center gap-2 text-xs text-[#1B6E52] bg-[#EAF5EF] border border-[#CDE5D7] px-3 py-1.5 rounded-full font-semibold">
            <span className="w-2 h-2 rounded-full bg-[#10B981] animate-pulse" />
            <span className="text-[11px]">Live • AY 2026–27</span>
          </div>

          {/* Role Selector Button & Dropdown matching reference */}
          {isDevRoleSwitcherActive && (
            <div className="relative" ref={roleMenuRef}>
              <button
                onClick={() => setShowRoleMenu(!showRoleMenu)}
                className={`flex items-center gap-2 px-3 py-1.5 border rounded-xl text-xs transition-all cursor-pointer ${
                  currentRole !== 'admin'
                    ? 'bg-[#FEF3C7] hover:bg-[#FDE68A] border-[#F59E0B]/40 text-[#92400E]'
                    : 'bg-white hover:bg-[#F4F8F6] border-[#D9E6DE] text-[#14382C]'
                }`}
                title="Switch active role view"
              >
                {currentRole !== 'admin' ? (
                  <Eye className="w-3.5 h-3.5 text-amber-600 animate-pulse" />
                ) : (
                  <Shield className="w-3.5 h-3.5 text-[#1B8B67]" />
                )}
                <div className="text-left hidden sm:block">
                  <span className={`text-[9px] uppercase font-bold block leading-none ${
                    currentRole !== 'admin' ? 'text-amber-800' : 'text-[#6F8B7F]'
                  }`}>
                    {currentRole !== 'admin' ? 'Visiting' : 'ROLE'}
                  </span>
                  <span className="font-bold leading-tight capitalize text-[#14382C] text-xs">
                    {currentRoleMeta.title}
                  </span>
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-[#6F8B7F]" />
              </button>

              {showRoleMenu && (
                <div className="absolute right-0 mt-2 w-72 bg-white border border-[#D9E6DE] rounded-2xl shadow-xl py-2 z-50 animate-in fade-in duration-100">
                  <div className="px-4 py-2 border-b border-[#EAF0EC]">
                    <div className="flex items-center justify-between">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#6F8B7F]">
                        Role Switcher
                      </p>
                      <span className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-[#EAF5EF] text-[#166E52] border border-[#CDE5D7]">
                        Active
                      </span>
                    </div>
                    <p className="text-[11px] text-[#4D6D61] mt-0.5">
                      Switch between roles to manage different sections
                    </p>
                  </div>

                  {currentRole !== 'admin' && (
                    <div className="p-2 border-b border-[#EAF0EC] bg-[#FEF3C7]/40">
                      <button
                        onClick={() => {
                          returnToAdmin();
                          setShowRoleMenu(false);
                        }}
                        className="w-full px-3 py-2 rounded-xl text-left flex items-center gap-2 bg-[#D97706] hover:bg-[#B45309] text-white font-bold text-xs transition-colors shadow-xs"
                      >
                        <RotateCcw className="w-3.5 h-3.5 text-white" />
                        <span>Return to Admin Mode</span>
                      </button>
                    </div>
                  )}

                  <div className="py-1">
                    {rolesList.map(r => {
                      const isSelected = currentRole === r.role;
                      return (
                        <button
                          key={r.role}
                          onClick={() => {
                            setRole(r.role);
                            setShowRoleMenu(false);
                          }}
                          className={`w-full px-4 py-2 text-left flex items-center justify-between text-xs hover:bg-[#F4F8F6] transition-colors ${
                            isSelected ? 'bg-[#EAF5EF] font-bold text-[#166E52]' : 'text-[#14382C]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5">
                            <span className="text-sm">{r.icon}</span>
                            <div>
                              <p className="font-bold leading-tight">{r.title}</p>
                              <p className="text-[10px] text-[#6F8B7F]">{r.subtitle}</p>
                            </div>
                          </div>
                          {isSelected && <Check className="w-4 h-4 text-[#1B8B67] shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Smart Notification Bell -> Navigates directly to dedicated Notices & Circulars page */}
          <div className="relative">
            {(() => {
              const hasUrgentAlert = noticeNotifications.some(n => !n.isRead && (n.type === 'alert' || n.priority === 'urgent'));
              return (
                <button
                  onClick={async () => {
                    // 1. Immediately mark currently unread notice notifications as read in Firebase
                    if (unreadNotificationCount > 0) {
                      await markNoticeNotificationsAsRead();
                    }
                    // 2. Navigate directly to the dedicated Notices & Circulars page
                    if (onSelectTab) {
                      onSelectTab('announcements');
                    }
                  }}
                  className={`relative p-2.5 rounded-xl transition-all border cursor-pointer ${
                    hasUrgentAlert
                      ? 'bg-red-50 text-red-600 border-red-300 ring-2 ring-red-400/40 animate-pulse'
                      : 'text-[#4D6D61] hover:text-[#14382C] hover:bg-[#F4F8F6] border-transparent hover:border-[#D9E6DE]'
                  }`}
                  aria-label="Notices & Circulars"
                  title={
                    hasUrgentAlert
                      ? 'Urgent Notice Received! Click to view Notices & Circulars'
                      : unreadNotificationCount > 0
                      ? `${unreadNotificationCount} unread notices. Click to view Notices & Circulars`
                      : 'Notices & Official Circulars'
                  }
                >
                  <Bell className="w-4 h-4" />
                  {unreadNotificationCount > 0 && (
                    <span className={`absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 text-white rounded-full text-[9px] font-bold flex items-center justify-center shadow-xs ${
                      hasUrgentAlert ? 'bg-red-600 animate-bounce' : 'bg-[#EF4444]'
                    }`}>
                      {unreadNotificationCount > 9 ? '9+' : unreadNotificationCount}
                    </span>
                  )}
                </button>
              );
            })()}
          </div>

          {/* User Profile Dropdown matching reference */}
          <div className="relative" ref={profileMenuRef}>
            <button
              onClick={() => setShowProfileMenu(!showProfileMenu)}
              className="flex items-center gap-2.5 p-1 rounded-xl hover:bg-[#F4F8F6] transition-colors border border-transparent hover:border-[#D9E6DE] cursor-pointer"
            >
              <div className="w-8 h-8 rounded-full bg-[#0E2920] text-white flex items-center justify-center font-bold text-xs shrink-0 tracking-wider shadow-xs">
                {getInitials(currentUser.name)}
              </div>
              <div className="hidden sm:block text-left max-w-[130px]">
                <p className="text-xs font-bold text-[#14382C] truncate leading-tight">
                  {currentUser.name}
                </p>
                <p className="text-[10px] text-[#6F8B7F] font-medium truncate capitalize">
                  {isSimulatingRole ? `Preview: ${currentRole}` : (currentUser.designation || currentUser.role)}
                </p>
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-[#6F8B7F]" />
            </button>

            {showProfileMenu && (
              <div className="absolute right-0 mt-2 w-68 bg-white border border-[#D9E6DE] rounded-2xl shadow-xl py-2 z-50 animate-in fade-in duration-100">
                <div className="px-4 py-2.5 border-b border-[#EAF0EC]">
                  <p className="text-xs font-bold text-[#14382C]">{currentUser.name}</p>
                  <p className="text-[11px] text-[#6F8B7F] truncate">{currentUser.email}</p>
                  <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#EAF5EF] text-[#166E52] font-semibold border border-[#CDE5D7] uppercase">
                      {currentUser.role.replace('_', ' ')}
                    </span>
                    {isSimulatingRole && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E] font-bold border border-[#FDE68A] uppercase">
                        Preview: {currentRole}
                      </span>
                    )}
                    <span className="text-[10px] text-[#6F8B7F] font-mono">
                      {currentUser.regId}
                    </span>
                  </div>
                </div>

                <div className="py-1">
                  {isSimulatingRole && (
                    <button
                      onClick={() => {
                        setShowProfileMenu(false);
                        returnToAdmin();
                      }}
                      className="w-full px-4 py-2 text-xs text-left font-semibold text-[#92400E] bg-[#FEF3C7]/60 hover:bg-[#FEF3C7] flex items-center gap-2 border-b border-[#FDE68A] transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-[#B45309]" />
                      Exit Simulation → Admin View
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setShowProfileMenu(false);
                      onNavigateToProfile();
                    }}
                    className="w-full px-4 py-2 text-xs text-left font-medium text-[#14382C] hover:bg-[#F4F8F6] flex items-center gap-2 cursor-pointer"
                  >
                    <UserCheck className="w-3.5 h-3.5 text-[#6F8B7F]" />
                    Official Academic Profile
                  </button>
                  <button
                    onClick={() => {
                      setShowProfileMenu(false);
                      logout();
                    }}
                    className="w-full px-4 py-2 text-xs text-left font-medium text-red-600 hover:bg-red-50 flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5 text-red-500" />
                    Sign Out
                  </button>
                </div>

                <div className="border-t border-[#EAF0EC] pt-2 px-4 pb-1">
                  <span className="text-[10px] text-[#1B6E52] font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981]" />
                    Institutional Identity Verified
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
