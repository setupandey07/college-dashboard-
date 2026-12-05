import React, { useState, useEffect, useMemo } from 'react';
import {
  Megaphone,
  Plus,
  Pin,
  FileText,
  Calendar,
  Search,
  Download,
  X,
  Edit2,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Paperclip,
  Clock,
  CheckCheck,
  Building2,
  Eye,
  ShieldAlert,
  Sparkles,
  Filter,
  Check,
  ArrowRight,
  Bell,
  AlertTriangle,
  RotateCcw
} from 'lucide-react';
import { useAcademicData } from '../../context/AcademicDataContext';
import { useAuth } from '../../context/AuthContext';
import { Announcement } from '../../types';
import {
  filterAnnouncementsForUser,
  getReadCircularIds,
  markCircularRead,
  markAllCircularsRead,
  downloadCircularAttachment
} from '../../lib/announcementUtils';

type ActiveSection = 'all' | 'important' | 'new';

export const AnnouncementsModule: React.FC = () => {
  const { currentRole, currentUser } = useAuth();
  const {
    announcements,
    noticeNotifications,
    markNoticeNotificationsAsRead,
    createAnnouncement,
    updateAnnouncement,
    deleteAnnouncement,
    purgeAllDemoData,
    departments,
    loadingState
  } = useAcademicData();

  const canManage = currentRole === 'admin' || currentRole === 'hod';

  // Section tabs: All Notices, Important Messages, New Circulars
  const [activeSection, setActiveSection] = useState<ActiveSection>('all');

  // Search & Filter controls
  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [filterDepartment, setFilterDepartment] = useState<string>('all');
  const [filterDate, setFilterDate] = useState<string>('');
  const [filterAudience, setFilterAudience] = useState<string>('all');
  const [filterReadStatus, setFilterReadStatus] = useState<'all' | 'unread' | 'read'>('all');

  // Modals & view state
  const [selectedCircular, setSelectedCircular] = useState<Announcement | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingAnnouncement, setEditingAnnouncement] = useState<Announcement | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Form State
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [category, setCategory] = useState<Announcement['category']>('academic');
  const [priority, setPriority] = useState<'urgent' | 'high' | 'normal' | 'low'>('normal');
  const [targetAudience, setTargetAudience] = useState<Announcement['targetAudience']>('all');
  const [department, setDepartment] = useState('All Departments');
  const [validUntil, setValidUntil] = useState('');
  const [isPinned, setIsPinned] = useState(false);
  const [attachmentName, setAttachmentName] = useState('');

  // Synchronized read tracking with localStorage and Firestore notifications
  const [readIds, setReadIds] = useState<Set<string>>(() => {
    const fromStorage = getReadCircularIds(currentUser?.id);
    noticeNotifications.forEach(n => {
      if (n.isRead && n.relatedEntityId) {
        fromStorage.add(n.relatedEntityId);
      }
    });
    return fromStorage;
  });

  useEffect(() => {
    const set = getReadCircularIds(currentUser?.id);
    noticeNotifications.forEach(n => {
      if (n.isRead && n.relatedEntityId) {
        set.add(n.relatedEntityId);
      }
    });
    setReadIds(set);
  }, [currentUser?.id, noticeNotifications]);

  // Check if opened with intent to publish (e.g. from Admin Dashboard)
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash === '#publish') {
      openCreateModal();
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  const openCreateModal = () => {
    setEditingAnnouncement(null);
    setTitle('');
    setContent('');
    setCategory('academic');
    setPriority('normal');
    setTargetAudience('all');
    setDepartment('All Departments');
    setValidUntil('');
    setIsPinned(false);
    setAttachmentName('');
    setIsModalOpen(true);
  };

  const openEditModal = (anc: Announcement) => {
    setEditingAnnouncement(anc);
    setTitle(anc.title);
    setContent(anc.content);
    setCategory(anc.category);
    setPriority(anc.priority || (anc.category === 'urgent' ? 'urgent' : anc.category === 'exam' ? 'high' : 'normal'));
    setTargetAudience(anc.targetAudience);
    setDepartment(anc.department || 'All Departments');
    setValidUntil(anc.validUntil || anc.deadline || '');
    setIsPinned(anc.isPinned || false);
    setAttachmentName(anc.attachmentName || '');
    setIsModalOpen(true);
  };

  const showNotification = (type: 'success' | 'error', message: string) => {
    setNotification({ type, message });
    setTimeout(() => setNotification(null), 4000);
  };

  const handleMarkAsRead = async (id: string) => {
    if (!currentUser?.id) return;
    markCircularRead(currentUser.id, id);
    setReadIds(prev => new Set([...prev, id]));

    // Match corresponding notification and persist isRead: true in Firestore
    const matchingNotif = noticeNotifications.find(
      n => n.relatedEntityId === id || n.id === `notif-anc-${id}-${currentUser.id}`
    );
    const notifId = matchingNotif?.id || `notif-anc-${id}-${currentUser.id}`;
    try {
      await markNoticeNotificationsAsRead([notifId]);
    } catch (_) {}
  };

  const handleMarkAllAsRead = async () => {
    if (!currentUser?.id) return;
    const allIds = userCirculars.map(c => c.id);
    markAllCircularsRead(currentUser.id, allIds);
    setReadIds(new Set(allIds));
    try {
      await markNoticeNotificationsAsRead();
    } catch (_) {}
    showNotification('success', 'All notices and circulars marked as read.');
  };

  const openDetailModal = (anc: Announcement) => {
    setSelectedCircular(anc);
    handleMarkAsRead(anc.id);
  };

  const handleDownloadAttachment = (anc: Announcement) => {
    downloadCircularAttachment(anc);
    handleMarkAsRead(anc.id);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) {
      showNotification('error', 'Please provide both title and circular content.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (editingAnnouncement) {
        await updateAnnouncement(editingAnnouncement.id, {
          title: title.trim(),
          content: content.trim(),
          category,
          priority,
          targetAudience,
          department: department === 'All Departments' ? undefined : department,
          validUntil: validUntil.trim() || undefined,
          deadline: validUntil.trim() || undefined,
          isPinned,
          attachmentName: attachmentName.trim() || undefined
        });
        showNotification('success', 'Circular updated successfully.');
      } else {
        await createAnnouncement({
          title: title.trim(),
          content: content.trim(),
          category,
          priority,
          targetAudience,
          department: department === 'All Departments' ? undefined : department,
          validUntil: validUntil.trim() || undefined,
          deadline: validUntil.trim() || undefined,
          authorName: currentUser.name,
          authorRole: currentUser.designation || currentUser.role.toUpperCase(),
          authorId: currentUser.id,
          isPinned,
          attachmentName: attachmentName.trim() || undefined
        });
        showNotification('success', 'Circular published to official notice board.');
      }
      setIsModalOpen(false);
    } catch (err: any) {
      showNotification('error', err?.message || 'Failed to save circular.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleTogglePin = async (anc: Announcement) => {
    try {
      await updateAnnouncement(anc.id, { isPinned: !anc.isPinned });
      showNotification('success', anc.isPinned ? 'Circular unpinned.' : 'Circular pinned to top.');
    } catch (err: any) {
      showNotification('error', 'Failed to update pin status.');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteAnnouncement(id);
      setDeleteConfirmId(null);
      if (selectedCircular?.id === id) {
        setSelectedCircular(null);
      }
      showNotification('success', 'Circular deleted from notice board.');
    } catch (err: any) {
      showNotification('error', 'Failed to delete circular.');
    }
  };

  // 1. Role and department relevance isolation
  const userCirculars = useMemo(() => {
    return filterAnnouncementsForUser(announcements, currentUser, currentRole);
  }, [announcements, currentUser, currentRole]);

  // Counts for section indicators
  const totalCount = userCirculars.length;
  const importantCirculars = useMemo(() => {
    return userCirculars.filter(
      a => a.category === 'urgent' || a.priority === 'urgent' || a.priority === 'high' || a.isPinned
    );
  }, [userCirculars]);
  const importantCount = importantCirculars.length;
  const unreadCount = useMemo(() => {
    return userCirculars.filter(a => !readIds.has(a.id)).length;
  }, [userCirculars, readIds]);

  // Spotlight notice: Most recent unread or urgent notice
  const spotlightNotice = useMemo(() => {
    return (
      userCirculars.find(a => a.category === 'urgent' || a.priority === 'urgent') ||
      userCirculars.find(a => a.isPinned) ||
      null
    );
  }, [userCirculars]);

  // 2. Filtered list based on activeSection + search + multi-filters
  const filteredAnnouncements = useMemo(() => {
    return userCirculars.filter(a => {
      const isRead = readIds.has(a.id);
      const isImportant = a.category === 'urgent' || a.priority === 'urgent' || a.priority === 'high' || a.isPinned;

      // Section filtering
      if (activeSection === 'important' && !isImportant) return false;
      if (activeSection === 'new' && isRead) return false;

      // Audience filter
      if (filterAudience !== 'all' && a.targetAudience !== filterAudience && a.targetAudience !== 'all') {
        return false;
      }

      // Category filter
      if (filterCategory !== 'all' && a.category !== filterCategory) {
        return false;
      }

      // Department filter
      if (filterDepartment !== 'all') {
        const circDept = (a.department || a.departmentCode || '').toLowerCase();
        const targetDept = filterDepartment.toLowerCase();
        if (circDept !== 'all' && circDept !== 'all departments' && !circDept.includes(targetDept)) {
          return false;
        }
      }

      // Date filter
      if (filterDate && a.date !== filterDate) {
        return false;
      }

      // Read status sub-filter
      if (filterReadStatus === 'unread' && isRead) return false;
      if (filterReadStatus === 'read' && !isRead) return false;

      // Search keyword
      if (search.trim()) {
        const query = search.toLowerCase();
        const matchTitle = a.title.toLowerCase().includes(query);
        const matchContent = a.content.toLowerCase().includes(query);
        const matchAuthor = a.authorName.toLowerCase().includes(query);
        const matchDept = (a.department || '').toLowerCase().includes(query);
        if (!matchTitle && !matchContent && !matchAuthor && !matchDept) {
          return false;
        }
      }

      return true;
    });
  }, [
    userCirculars,
    activeSection,
    filterAudience,
    filterCategory,
    filterDepartment,
    filterDate,
    filterReadStatus,
    search,
    readIds
  ]);

  const resetAllFilters = () => {
    setSearch('');
    setFilterCategory('all');
    setFilterDepartment('all');
    setFilterDate('');
    setFilterAudience('all');
    setFilterReadStatus('all');
  };

  const getPriorityBadge = (p?: string, category?: string) => {
    const effPriority = p || (category === 'urgent' ? 'urgent' : category === 'exam' ? 'high' : 'normal');
    switch (effPriority) {
      case 'urgent':
        return (
          <span className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-extrabold bg-red-100 text-red-800 border border-red-300">
            <AlertTriangle className="w-3 h-3 text-red-600" />
            URGENT
          </span>
        );
      case 'high':
        return (
          <span className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
            HIGH PRIORITY
          </span>
        );
      case 'low':
        return (
          <span className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
            LOW PRIORITY
          </span>
        );
      default:
        return (
          <span className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
            NORMAL
          </span>
        );
    }
  };

  return (
    <div className="space-y-5">
      {/* Toast Notification */}
      {notification && (
        <div
          className={`p-3.5 rounded-lg text-xs font-semibold flex items-center justify-between shadow-md transition-all animate-in fade-in ${
            notification.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
              : 'bg-red-50 text-red-800 border border-red-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            )}
            <span>{notification.message}</span>
          </div>
          <button
            onClick={() => setNotification(null)}
            className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Header / Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-lg border border-[#E2E8F0] shadow-2xs">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-lg bg-indigo-50 text-[#4F46E5] border border-indigo-200 flex items-center justify-center shrink-0">
            <Megaphone className="w-5 h-5 text-[#4F46E5]" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base sm:text-lg font-bold text-[#0F172A]">
                Official Notices & Circulars
              </h1>
              {unreadCount > 0 && (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-red-100 text-red-700 border border-red-300 animate-pulse flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-red-600" />
                  {unreadCount} Unread
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {currentRole === 'faculty' && `Official faculty and department notices for ${currentUser?.department || 'Academic Faculty'}`}
              {currentRole === 'lab_assistant' && `Laboratory operations and technical circulars for ${currentUser?.department || 'Lab Facility'}`}
              {currentRole === 'student' && `Academic, exam, and student notices for ${currentUser?.department || 'Department'}`}
              {(currentRole === 'admin' || currentRole === 'hod') && 'Academic senate circulars, administrative orders, and department notices'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
          {unreadCount > 0 && (
            <button
              onClick={handleMarkAllAsRead}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-semibold text-xs transition-colors cursor-pointer"
              title="Mark all notifications and circulars as read"
            >
              <CheckCheck className="w-4 h-4 text-emerald-600" />
              <span>Mark All Read</span>
            </button>
          )}

          {!canManage && (
            <span className="px-2.5 py-2 rounded-md bg-slate-100 text-slate-600 border border-slate-200 text-xs font-semibold flex items-center gap-1.5">
              <Eye className="w-3.5 h-3.5 text-slate-500" />
              <span>Official View (Read-Only)</span>
            </span>
          )}

          {canManage && (
            <>
              {currentRole === 'admin' && announcements.length > 0 && (
                <button
                  onClick={async () => {
                    const res = await purgeAllDemoData();
                    showNotification('success', `Database cleansed: ${res.purgedTotal} demo records deleted.`);
                  }}
                  className="text-xs text-red-600 hover:text-red-700 font-semibold px-2.5 py-2 rounded bg-red-50 hover:bg-red-100 border border-red-200 transition-colors cursor-pointer"
                >
                  Purge Demo Circulars
                </button>
              )}

              <button
                onClick={openCreateModal}
                className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#0F172A] hover:bg-slate-800 text-white font-semibold text-xs shadow-xs transition-all active:scale-95 cursor-pointer"
              >
                <Plus className="w-4 h-4 text-amber-400" />
                Publish Notice
              </button>
            </>
          )}
        </div>
      </div>

      {/* Section Selector Tabs: Important Messages | New Circulars | All Notices */}
      <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-2 overflow-x-auto">
        <button
          onClick={() => setActiveSection('all')}
          className={`flex items-center gap-2 px-4 py-2 rounded-md font-semibold text-xs transition-all cursor-pointer whitespace-nowrap ${
            activeSection === 'all'
              ? 'bg-[#0F172A] text-white shadow-xs'
              : 'bg-white hover:bg-slate-100 text-slate-700 border border-[#E2E8F0]'
          }`}
        >
          <Megaphone className="w-3.5 h-3.5" />
          <span>All Notices</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] ${
              activeSection === 'all' ? 'bg-slate-700 text-slate-200' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {totalCount}
          </span>
        </button>

        <button
          onClick={() => setActiveSection('important')}
          className={`flex items-center gap-2 px-4 py-2 rounded-md font-semibold text-xs transition-all cursor-pointer whitespace-nowrap ${
            activeSection === 'important'
              ? 'bg-red-700 text-white shadow-xs'
              : 'bg-white hover:bg-red-50 text-red-800 border border-red-200'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
          <span>Important Messages</span>
          {importantCount > 0 && (
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                activeSection === 'important' ? 'bg-red-900 text-red-100' : 'bg-red-100 text-red-800'
              }`}
            >
              {importantCount}
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveSection('new')}
          className={`flex items-center gap-2 px-4 py-2 rounded-md font-semibold text-xs transition-all cursor-pointer whitespace-nowrap ${
            activeSection === 'new'
              ? 'bg-emerald-700 text-white shadow-xs'
              : 'bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-200'
          }`}
        >
          <Bell className="w-3.5 h-3.5 text-emerald-400" />
          <span>New Circulars</span>
          {unreadCount > 0 && (
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                activeSection === 'new' ? 'bg-emerald-900 text-emerald-100' : 'bg-emerald-100 text-emerald-800 animate-pulse'
              }`}
            >
              {unreadCount}
            </span>
          )}
        </button>
      </div>

      {/* Top Spotlight Banner for Urgent Notice (shown on 'all' view when urgent notices exist) */}
      {activeSection === 'all' && spotlightNotice && (
        <div className="bg-gradient-to-r from-red-50 via-amber-50 to-white rounded-lg border-2 border-red-200 p-4 sm:p-5 shadow-2xs relative overflow-hidden">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-red-600 text-white flex items-center justify-center shrink-0 shadow-xs mt-0.5">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2 py-0.5 rounded text-[10px] font-extrabold uppercase tracking-wider bg-red-600 text-white shadow-2xs">
                    Spotlight Announcement
                  </span>
                  {getPriorityBadge(spotlightNotice.priority, spotlightNotice.category)}
                  {!readIds.has(spotlightNotice.id) && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                      Unread
                    </span>
                  )}
                </div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900 mt-1">
                  {spotlightNotice.title}
                </h2>
                <p className="text-xs text-slate-600 mt-1 line-clamp-2 leading-relaxed">
                  {spotlightNotice.content}
                </p>
                <div className="flex items-center gap-3 text-[11px] text-slate-500 mt-2">
                  <span>
                    By <strong className="text-slate-800">{spotlightNotice.authorName}</strong> ({spotlightNotice.authorRole})
                  </span>
                  <span>•</span>
                  <span>{spotlightNotice.date}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 self-start sm:self-center shrink-0">
              <button
                onClick={() => openDetailModal(spotlightNotice)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-red-600 hover:bg-red-700 text-white font-semibold text-xs shadow-xs transition-colors cursor-pointer"
              >
                <span>Read Full Notice</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="flex flex-col gap-3 bg-white p-3.5 rounded-lg border border-[#E2E8F0] text-xs shadow-2xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              placeholder="Search notices by title, keyword, issuing authority, or department..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full text-xs pl-8 pr-3 py-1.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#4F46E5]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Category Filter */}
            <div className="flex items-center gap-1">
              <span className="text-slate-400 font-medium">Category:</span>
              <select
                value={filterCategory}
                onChange={e => setFilterCategory(e.target.value)}
                className="text-xs px-2 py-1 rounded border border-[#E2E8F0] bg-[#F8FAFC] text-slate-700"
              >
                <option value="all">All Categories</option>
                <option value="academic">Academic</option>
                <option value="urgent">Urgent</option>
                <option value="exam">Examination</option>
                <option value="circular">Administrative</option>
                <option value="event">Campus Event</option>
              </select>
            </div>

            {/* Department Filter */}
            <div className="flex items-center gap-1">
              <span className="text-slate-400 font-medium">Department:</span>
              <select
                value={filterDepartment}
                onChange={e => setFilterDepartment(e.target.value)}
                className="text-xs px-2 py-1 rounded border border-[#E2E8F0] bg-[#F8FAFC] text-slate-700 max-w-[150px]"
              >
                <option value="all">All Departments</option>
                {departments.map(d => (
                  <option key={d.id} value={d.name}>
                    {d.code} - {d.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Date Filter */}
            <div className="flex items-center gap-1">
              <span className="text-slate-400 font-medium">Date:</span>
              <input
                type="date"
                value={filterDate}
                onChange={e => setFilterDate(e.target.value)}
                className="text-xs px-2 py-0.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] text-slate-700"
              />
            </div>

            {/* Reset Filters */}
            {(search || filterCategory !== 'all' || filterDepartment !== 'all' || filterDate || filterReadStatus !== 'all') && (
              <button
                onClick={resetAllFilters}
                className="flex items-center gap-1 px-2.5 py-1 rounded text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 transition-colors cursor-pointer text-xs font-semibold"
                title="Reset all search filters"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Loading Skeleton */}
      {loadingState.announcements && announcements.length === 0 ? (
        <div className="space-y-3">
          {[1, 2, 3].map(i => (
            <div key={i} className="bg-white rounded-lg border border-slate-200 p-5 animate-pulse space-y-3">
              <div className="flex justify-between items-center">
                <div className="h-4 bg-slate-200 rounded w-1/4" />
                <div className="h-3 bg-slate-100 rounded w-20" />
              </div>
              <div className="h-5 bg-slate-200 rounded w-3/4" />
              <div className="h-3 bg-slate-100 rounded w-full" />
              <div className="h-3 bg-slate-100 rounded w-2/3" />
            </div>
          ))}
        </div>
      ) : filteredAnnouncements.length === 0 ? (
        /* Empty State */
        <div className="bg-white rounded-lg border border-[#E2E8F0] p-10 sm:p-14 text-center shadow-xs">
          <div className="w-16 h-16 mx-auto rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mb-4">
            <Megaphone className="w-8 h-8 text-slate-400" />
          </div>
          {userCirculars.length === 0 ? (
            <>
              <h2 className="text-base font-bold text-[#0F172A] mb-1">
                No Notices Published For Your Role / Department
              </h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed mb-5">
                The institutional notice board currently has no circulars published for your role ({currentRole.replace('_', ' ')}) and department. Newly broadcast official notices will appear here automatically.
              </p>
              {canManage && (
                <button
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#0F172A] hover:bg-slate-800 text-white font-semibold text-xs shadow-xs transition-all active:scale-95 cursor-pointer"
                >
                  <Plus className="w-4 h-4 text-amber-400" />
                  Publish First Notice
                </button>
              )}
            </>
          ) : activeSection === 'important' && importantCount === 0 ? (
            <>
              <h2 className="text-sm font-bold text-[#0F172A] mb-1">
                No Urgent or High Priority Messages
              </h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto mb-3">
                There are no active urgent alerts or high-priority senate notifications at this time.
              </p>
              <button
                onClick={() => setActiveSection('all')}
                className="px-3.5 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                View All Notices ({totalCount})
              </button>
            </>
          ) : activeSection === 'new' && unreadCount === 0 ? (
            <>
              <div className="w-12 h-12 mx-auto rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mb-3">
                <CheckCircle2 className="w-6 h-6 text-emerald-600" />
              </div>
              <h2 className="text-sm font-bold text-[#0F172A] mb-1">
                You're All Caught Up!
              </h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto mb-3">
                All notices and circulars for your department and role have been marked as read.
              </p>
              <button
                onClick={() => setActiveSection('all')}
                className="px-3.5 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                View Notice History
              </button>
            </>
          ) : (
            <>
              <h2 className="text-sm font-bold text-[#0F172A] mb-1">
                No Circulars Match Selected Filters
              </h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto mb-3">
                No notices found matching the current keyword, category, date, or department filter.
              </p>
              <button
                onClick={resetAllFilters}
                className="px-3.5 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                Reset All Filters
              </button>
            </>
          )}
        </div>
      ) : (
        /* Notices Cards List */
        <div className="space-y-3.5">
          {filteredAnnouncements.map(anc => {
            const isRead = readIds.has(anc.id);
            const validityText = anc.validUntil || anc.deadline;
            const isUrgent = anc.category === 'urgent' || anc.priority === 'urgent';

            return (
              <div
                key={anc.id}
                onClick={() => openDetailModal(anc)}
                className={`bg-white rounded-lg border p-4 sm:p-5 shadow-2xs hover:shadow-md transition-all text-xs relative cursor-pointer group ${
                  !isRead
                    ? 'border-emerald-400 ring-2 ring-emerald-200/50 bg-emerald-50/10'
                    : isUrgent
                    ? 'border-red-300 bg-red-50/10'
                    : anc.isPinned
                    ? 'border-indigo-300 bg-indigo-50/10'
                    : 'border-[#E2E8F0] hover:border-slate-300'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    {/* Read / Unread Indicator */}
                    {!isRead ? (
                      <span className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-300">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />
                        NEW
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium text-slate-400 bg-slate-50 border border-slate-200">
                        <CheckCheck className="w-3 h-3 text-emerald-600" />
                        Read
                      </span>
                    )}

                    {/* Priority Badge */}
                    {getPriorityBadge(anc.priority, anc.category)}

                    {anc.isPinned && (
                      <span className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                        <Pin className="w-3 h-3 text-[#4F46E5]" /> Pinned Notice
                      </span>
                    )}

                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                        anc.category === 'urgent'
                          ? 'bg-red-50 text-red-800 border border-red-200'
                          : anc.category === 'exam'
                          ? 'bg-amber-50 text-amber-800 border border-amber-200'
                          : anc.category === 'event'
                          ? 'bg-purple-50 text-purple-800 border border-purple-200'
                          : 'bg-slate-100 text-slate-700 border border-slate-200'
                      }`}
                    >
                      {anc.category}
                    </span>

                    <span className="text-[10px] font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded uppercase">
                      Audience: {anc.targetAudience}
                    </span>

                    {anc.department && (
                      <span className="flex items-center gap-1 text-[10px] font-medium text-slate-700 bg-slate-50 px-2 py-0.5 rounded border border-slate-200">
                        <Building2 className="w-3 h-3 text-slate-400" />
                        {anc.department}
                      </span>
                    )}

                    {validityText && (
                      <span className="flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                        <Clock className="w-3 h-3 text-amber-600" />
                        Valid Until: {validityText}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 text-[11px] text-slate-400">
                    <div className="flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      <span>{anc.date}</span>
                    </div>

                    {/* Admin/HOD Actions: Pin, Edit, Delete */}
                    {canManage && (
                      <div className="flex items-center gap-1 ml-2 border-l border-slate-200 pl-2">
                        <button
                          onClick={e => {
                            e.stopPropagation();
                            handleTogglePin(anc);
                          }}
                          className={`p-1 rounded transition-colors ${
                            anc.isPinned
                              ? 'text-indigo-600 hover:bg-indigo-50'
                              : 'text-slate-400 hover:text-indigo-600 hover:bg-slate-100'
                          }`}
                          title={anc.isPinned ? 'Unpin Circular' : 'Pin to Top'}
                        >
                          <Pin className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={e => {
                            e.stopPropagation();
                            openEditModal(anc);
                          }}
                          className="p-1 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded transition-colors cursor-pointer"
                          title="Edit Circular"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={e => {
                            e.stopPropagation();
                            setDeleteConfirmId(anc.id);
                          }}
                          className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors cursor-pointer"
                          title="Delete Circular"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <h2 className="text-sm sm:text-base font-bold text-[#0F172A] mt-1 group-hover:text-[#4F46E5] transition-colors">
                  {anc.title}
                </h2>
                <p className="text-slate-600 mt-2 leading-relaxed text-xs sm:text-sm line-clamp-3">
                  {anc.content}
                </p>

                <div className="mt-4 pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-500">
                    Issued by: <strong className="text-slate-800 font-semibold">{anc.authorName}</strong> ({anc.authorRole})
                  </span>

                  <div className="flex items-center gap-2 self-start sm:self-auto">
                    {(anc.attachmentName || anc.attachmentUrl) && (
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          handleDownloadAttachment(anc);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#F8FAFC] hover:bg-indigo-50 hover:border-indigo-300 text-slate-800 hover:text-[#4F46E5] font-medium text-xs border border-[#E2E8F0] transition-colors cursor-pointer group"
                      >
                        <FileText className="w-3.5 h-3.5 text-[#4F46E5]" />
                        <span>{anc.attachmentName || 'Official_Document.pdf'}</span>
                        <Download className="w-3 h-3 text-slate-400 group-hover:text-[#4F46E5] ml-1" />
                      </button>
                    )}

                    <span className="text-[#4F46E5] group-hover:translate-x-0.5 transition-transform flex items-center gap-1 font-semibold text-xs ml-1">
                      Read Details <ArrowRight className="w-3 h-3" />
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Complete Details Modal */}
      {selectedCircular && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl max-w-2xl w-full p-6 sm:p-7 shadow-2xl border border-slate-200 my-8 animate-in fade-in zoom-in-95">
            {/* Header */}
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-mono font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                    REF: NIT/ACAD/CIRCULAR/{selectedCircular.id}
                  </span>
                  {getPriorityBadge(selectedCircular.priority, selectedCircular.category)}
                  <span className="text-[10px] font-bold uppercase tracking-wider bg-slate-100 text-slate-700 px-2 py-0.5 rounded border border-slate-200">
                    {selectedCircular.category}
                  </span>
                  <span className="text-[10px] font-bold uppercase tracking-wider bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded border border-indigo-200">
                    Scope: {selectedCircular.targetAudience}
                  </span>
                </div>
                <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-snug">
                  {selectedCircular.title}
                </h2>
              </div>
              <button
                onClick={() => setSelectedCircular(null)}
                className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Metadata Bar */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 py-3 border-b border-slate-100 text-xs text-slate-600 bg-slate-50/70 -mx-6 sm:-mx-7 px-6 sm:px-7">
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">Issuing Authority</span>
                <strong className="text-slate-800">{selectedCircular.authorName}</strong>
                <span className="text-[11px] text-slate-500 block">{selectedCircular.authorRole}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">Publication Date</span>
                <span className="text-slate-700 font-medium">{selectedCircular.date}</span>
                {selectedCircular.department && (
                  <span className="text-[11px] text-slate-500 block">Dept: {selectedCircular.department}</span>
                )}
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">Validity / Deadline</span>
                <span className="text-slate-700 font-medium">
                  {selectedCircular.validUntil || selectedCircular.deadline || 'Standard Institutional Validity'}
                </span>
              </div>
            </div>

            {/* Complete Content Body */}
            <div className="py-5">
              <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">
                Official Circular Text
              </h3>
              <div className="text-slate-800 text-sm leading-relaxed whitespace-pre-line bg-slate-50/40 p-4 rounded-lg border border-slate-100">
                {selectedCircular.content}
              </div>
            </div>

            {/* Attachment Section */}
            {(selectedCircular.attachmentName || selectedCircular.attachmentUrl) && (
              <div className="mb-5 p-3.5 rounded-lg bg-indigo-50/50 border border-indigo-100 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-indigo-100 text-[#4F46E5] flex items-center justify-center shrink-0">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-slate-800">
                      {selectedCircular.attachmentName || 'Official_Circular_Gazette.pdf'}
                    </h4>
                    <p className="text-[11px] text-slate-500">Official Senate Signed Document</p>
                  </div>
                </div>
                <button
                  onClick={() => handleDownloadAttachment(selectedCircular)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#4F46E5] hover:bg-indigo-700 text-white font-semibold text-xs transition-colors cursor-pointer shadow-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Document</span>
                </button>
              </div>
            )}

            {/* Modal Actions */}
            <div className="flex items-center justify-between pt-4 border-t border-slate-200">
              <div className="flex items-center gap-1.5 text-xs text-emerald-700 font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Marked as Read</span>
              </div>

              <div className="flex items-center gap-2">
                {canManage && (
                  <button
                    onClick={() => {
                      const cur = selectedCircular;
                      setSelectedCircular(null);
                      openEditModal(cur);
                    }}
                    className="px-3.5 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs transition-colors cursor-pointer"
                  >
                    Edit Notice
                  </button>
                )}
                <button
                  onClick={() => setSelectedCircular(null)}
                  className="px-4 py-2 rounded-md bg-[#0F172A] hover:bg-slate-800 text-white font-semibold text-xs transition-colors cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-lg max-w-lg w-full p-5 sm:p-6 shadow-xl border border-[#E2E8F0] my-8 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between pb-3 border-b border-[#E2E8F0]">
              <div className="flex items-center gap-2">
                <Megaphone className="w-4 h-4 text-[#4F46E5]" />
                <h2 className="text-sm font-bold text-[#0F172A] uppercase tracking-wider">
                  {editingAnnouncement ? 'Edit Official Circular' : 'Publish Senate Notification'}
                </h2>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-4 space-y-3.5 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Circular Heading <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Schedule for End Semester Examinations & Submission of Internal Marks"
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#4F46E5]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Priority</label>
                  <select
                    value={priority}
                    onChange={e => setPriority(e.target.value as any)}
                    className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#4F46E5]"
                  >
                    <option value="normal">Normal Priority</option>
                    <option value="urgent">Urgent Statutory Alert</option>
                    <option value="high">High Priority</option>
                    <option value="low">Low Priority</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Category</label>
                  <select
                    value={category}
                    onChange={e => setCategory(e.target.value as any)}
                    className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#4F46E5]"
                  >
                    <option value="academic">Academic Circular</option>
                    <option value="urgent">Urgent Statutory Notice</option>
                    <option value="exam">Examination Notice</option>
                    <option value="circular">Administrative Notice</option>
                    <option value="event">Campus Event / Hackathon</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Target Audience</label>
                  <select
                    value={targetAudience}
                    onChange={e => setTargetAudience(e.target.value as any)}
                    className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#4F46E5]"
                  >
                    <option value="all">Entire Campus (All Members)</option>
                    <option value="students">Undergraduate Students</option>
                    <option value="faculty">Faculty & Department Chairs</option>
                    <option value="lab">Lab Instructors & Technical Staff</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Applicable Department</label>
                  <select
                    value={department}
                    onChange={e => setDepartment(e.target.value)}
                    className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#4F46E5]"
                  >
                    <option value="All Departments">All Departments (Institutional)</option>
                    {departments.map(d => (
                      <option key={d.id} value={d.name}>
                        {d.name} ({d.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Circular Content <span className="text-red-500">*</span>
                </label>
                <textarea
                  rows={5}
                  required
                  placeholder="Provide circular text, schedule dates, instructions, or venue details..."
                  value={content}
                  onChange={e => setContent(e.target.value)}
                  className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#4F46E5]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Attached Document Name (Optional)
                  </label>
                  <div className="relative">
                    <Paperclip className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      placeholder="e.g. Senate_Gazette_2026.pdf"
                      value={attachmentName}
                      onChange={e => setAttachmentName(e.target.value)}
                      className="w-full text-xs pl-8 pr-3 py-1.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#4F46E5]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Notice Validity / Submission Deadline (Optional)
                  </label>
                  <div className="relative">
                    <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                    <input
                      type="date"
                      value={validUntil}
                      onChange={e => setValidUntil(e.target.value)}
                      className="w-full text-xs pl-8 pr-3 py-1.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#4F46E5]"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="pinCheck"
                  checked={isPinned}
                  onChange={e => setIsPinned(e.target.checked)}
                  className="rounded text-[#4F46E5] focus:ring-[#4F46E5] w-3.5 h-3.5 cursor-pointer"
                />
                <label htmlFor="pinCheck" className="font-semibold text-slate-700 cursor-pointer text-xs">
                  Pin to Top of Official Notice Board
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0]">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  disabled={isSubmitting}
                  className="px-4 py-2 rounded-md text-slate-700 hover:bg-slate-100 font-medium transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 rounded-md bg-[#0F172A] hover:bg-slate-800 text-white font-semibold flex items-center gap-1.5 shadow-xs transition-all active:scale-95 cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting ? (
                    'Publishing...'
                  ) : editingAnnouncement ? (
                    'Save Changes'
                  ) : (
                    <>
                      <Plus className="w-3.5 h-3.5 text-amber-400" />
                      Broadcast Notice
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmId && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg max-w-sm w-full p-5 shadow-xl border border-[#E2E8F0] animate-in fade-in zoom-in-95">
            <div className="w-10 h-10 rounded-full bg-red-50 text-red-600 flex items-center justify-center mb-3">
              <Trash2 className="w-5 h-5 text-red-600" />
            </div>
            <h3 className="text-sm font-bold text-slate-900">
              Delete Circular?
            </h3>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Are you sure you want to remove this circular? It will be removed immediately from all student and faculty notice boards.
            </p>
            <div className="flex justify-end gap-2 mt-4">
              <button
                onClick={() => setDeleteConfirmId(null)}
                className="px-3 py-1.5 rounded-md text-slate-700 hover:bg-slate-100 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => handleDelete(deleteConfirmId)}
                className="px-3.5 py-1.5 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-semibold shadow-xs cursor-pointer"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
