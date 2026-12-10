import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  BookOpen,
  Calendar,
  Layers,
  CheckCircle2,
  AlertTriangle,
  Plus,
  Trash2,
  Sparkles,
  Search,
  ShieldCheck,
  Check,
  Building2,
  Clock,
  Award
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAcademicData } from '../../context/AcademicDataContext';
import { Subject, FacultyTeachingAssignment, SectionFacultyAssignment } from '../../types';
import { getDerivedAcademicYear, normalizeSectionCode } from '../../lib/subjectSync';
import { ACADEMIC_SECTIONS, AcademicSectionLabel, formatAcademicSectionLabel } from '../../lib/academicConstants';

interface FacultySubjectSelectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

interface EditableAssignment {
  id: string; // internal tracking key
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  semester: number;
  academicYear: string;
  section: AcademicSectionLabel;
  isPreAssigned?: boolean;
}

export const FacultySubjectSelectionModal: React.FC<FacultySubjectSelectionModalProps> = ({
  isOpen,
  onClose,
  onSaved
}) => {
  const { currentUser, updateCurrentUserProfile } = useAuth();
  const {
    departments,
    subjects,
    sections,
    updateSubject,
    createSection
  } = useAcademicData();

  const [searchQuery, setSearchQuery] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Active faculty department resolution
  const userDeptCode = (currentUser?.departmentCode && currentUser.departmentCode !== 'UNASSIGNED')
    ? currentUser.departmentCode.toUpperCase().trim()
    : 'EEE';
  const userDept = departments.find(d => d.code.toUpperCase() === userDeptCode);
  const userDeptName = userDept?.name || currentUser?.department || `${userDeptCode} Department`;

  // Department-scoped available subjects from Firebase database
  const departmentSubjects = useMemo(() => {
    return (subjects || []).filter(s => {
      const subDeptCode = (s.departmentCode || '').toUpperCase().trim();
      const subDeptName = (s.department || '').toLowerCase().trim();
      return (
        (userDeptCode && subDeptCode === userDeptCode) ||
        (userDeptName && (subDeptName === userDeptName.toLowerCase() || subDeptName.includes(userDeptCode.toLowerCase())))
      );
    });
  }, [subjects, userDeptCode, userDeptName]);

  // Filtered by search
  const filteredSubjects = useMemo(() => {
    if (!searchQuery.trim()) return departmentSubjects;
    const q = searchQuery.toLowerCase().trim();
    return departmentSubjects.filter(
      s => s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q)
    );
  }, [departmentSubjects, searchQuery]);

  // Initialize editable assignments from existing user profile / subjects
  const [assignments, setAssignments] = useState<EditableAssignment[]>([]);

  useEffect(() => {
    if (!isOpen) return;

    const initialList: EditableAssignment[] = [];
    const seenKeys = new Set<string>();

    // 1. From saved teachingAssignments array if present
    if (Array.isArray(currentUser?.teachingAssignments) && currentUser.teachingAssignments.length > 0) {
      currentUser.teachingAssignments.forEach((ta, idx) => {
        const sec = ta.section === 'Section B' ? 'Section B' : 'Section A';
        const key = `${ta.subjectId || ta.subjectCode}_${ta.semester}_${sec}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          const matchedSub = subjects.find(s => s.id === ta.subjectId || s.code === ta.subjectCode);
          initialList.push({
            id: `ta-${idx}-${Date.now()}`,
            subjectId: matchedSub?.id || ta.subjectId,
            subjectCode: matchedSub?.code || ta.subjectCode,
            subjectName: matchedSub?.name || ta.subjectName,
            semester: ta.semester || 3,
            academicYear: ta.academicYear || getDerivedAcademicYear(ta.semester || 3).yearLabel,
            section: sec,
            isPreAssigned: ta.isApproved
          });
        }
      });
    }

    // 2. Ingest any subjects where faculty is directly assigned in Firebase subject records or assignedSubjectIds
    departmentSubjects.forEach((sub, sIdx) => {
      const isDirectFaculty = sub.facultyId === currentUser?.id;
      const isAssignedId = currentUser?.assignedSubjectIds?.includes(sub.id) || currentUser?.assignedSubjectId === sub.id;

      // Check sectionFaculty map
      if (sub.sectionFaculty) {
        Object.entries(sub.sectionFaculty).forEach(([secKey, assignment]) => {
          if (assignment?.facultyId === currentUser?.id) {
            const sec = secKey.includes('B') ? 'Section B' : 'Section A';
            const sem = sub.semester || 3;
            const key = `${sub.id}_${sem}_${sec}`;
            if (!seenKeys.has(key)) {
              seenKeys.add(key);
              initialList.push({
                id: `sf-${sub.id}-${sec}-${sIdx}`,
                subjectId: sub.id,
                subjectCode: sub.code,
                subjectName: sub.name,
                semester: sem,
                academicYear: sub.academicYear || getDerivedAcademicYear(sem).yearLabel,
                section: sec,
                isPreAssigned: true
              });
            }
          }
        });
      }

      // If directly assigned to subject without specific section, add default section
      if ((isDirectFaculty || isAssignedId) && !Array.from(seenKeys).some(k => k.startsWith(`${sub.id}_`))) {
        const sem = sub.semester || 3;
        const defaultSec = currentUser?.assignedSection === 'Section B' ? 'Section B' : 'Section A';
        const key = `${sub.id}_${sem}_${defaultSec}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          initialList.push({
            id: `direct-${sub.id}-${sIdx}`,
            subjectId: sub.id,
            subjectCode: sub.code,
            subjectName: sub.name,
            semester: sem,
            academicYear: sub.academicYear || getDerivedAcademicYear(sem).yearLabel,
            section: defaultSec,
            isPreAssigned: true
          });
        }
      }
    });

    setAssignments(initialList);
    setNotification(null);
  }, [isOpen, currentUser, departmentSubjects, subjects]);

  // Form state for adding a new teaching assignment
  const [newSubjectId, setNewSubjectId] = useState<string>('');
  const [newSemester, setNewSemester] = useState<number>(3);
  const [newSectionMode, setNewSectionMode] = useState<'A' | 'B' | 'BOTH'>('A');

  // Preselect first subject if not set
  useEffect(() => {
    if (!newSubjectId && departmentSubjects.length > 0) {
      setNewSubjectId(departmentSubjects[0].id);
      if (departmentSubjects[0].semester) {
        setNewSemester(departmentSubjects[0].semester);
      }
    }
  }, [departmentSubjects, newSubjectId]);

  const handleSelectSubjectChange = (subId: string) => {
    setNewSubjectId(subId);
    const sub = departmentSubjects.find(s => s.id === subId);
    if (sub?.semester) {
      setNewSemester(sub.semester);
    }
  };

  const handleAddAssignment = () => {
    const targetSub = departmentSubjects.find(s => s.id === newSubjectId);
    if (!targetSub) {
      setNotification({ type: 'error', message: 'Please select a valid subject from your department.' });
      return;
    }

    const sectionsToAdd: ('Section A' | 'Section B')[] =
      newSectionMode === 'BOTH' ? ['Section A', 'Section B'] : [newSectionMode === 'B' ? 'Section B' : 'Section A'];

    let addedCount = 0;
    const newItems = [...assignments];

    sectionsToAdd.forEach(sec => {
      const exists = newItems.some(
        a => a.subjectId === targetSub.id && a.semester === newSemester && a.section === sec
      );
      if (!exists) {
        newItems.push({
          id: `alloc-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
          subjectId: targetSub.id,
          subjectCode: targetSub.code,
          subjectName: targetSub.name,
          semester: newSemester,
          academicYear: getDerivedAcademicYear(newSemester).yearLabel,
          section: sec
        });
        addedCount++;
      }
    });

    if (addedCount === 0) {
      setNotification({
        type: 'error',
        message: 'This subject allocation already exists in your list.'
      });
      return;
    }

    setAssignments(newItems);
    setNotification({
      type: 'success',
      message: `Added ${targetSub.code} (${newSectionMode === 'BOTH' ? 'Section A & B' : `Section ${newSectionMode}`}) to your teaching list.`
    });
  };

  const handleRemoveAssignment = (id: string) => {
    setAssignments(prev => prev.filter(a => a.id !== id));
  };

  const handleSaveAll = async () => {
    if (assignments.length === 0) {
      setNotification({
        type: 'error',
        message: 'Please select at least one teaching subject allocation before saving.'
      });
      return;
    }

    setIsSubmitting(true);
    setNotification(null);

    try {
      // 1. Prepare structured teaching assignments for UserProfile
      const teachingAssignments: FacultyTeachingAssignment[] = assignments.map(a => ({
        subjectId: a.subjectId,
        subjectCode: a.subjectCode,
        subjectName: a.subjectName,
        departmentCode: userDeptCode,
        semester: a.semester,
        academicYear: a.academicYear,
        section: a.section,
        isApproved: true,
        assignedAt: new Date().toISOString()
      }));

      const uniqueSubjectIds = Array.from(new Set(assignments.map(a => a.subjectId)));
      const uniqueSubjectNames = Array.from(new Set(assignments.map(a => a.subjectName)));
      const uniqueSubjectCodes = Array.from(new Set(assignments.map(a => a.subjectCode)));

      // 2. Persist assignments to UserProfile in Firestore
      await updateCurrentUserProfile({
        teachingAssignments,
        assignedSubjectIds: uniqueSubjectIds,
        assignedSubjectNames: uniqueSubjectNames,
        assignedSubjectCodes: uniqueSubjectCodes,
        assignedSubjectId: uniqueSubjectIds[0] || '',
        assignedSubjectName: uniqueSubjectNames[0] || '',
        assignedSubjectCode: uniqueSubjectCodes[0] || '',
        assignedSection: assignments[0]?.section || 'Section A',
        assignedYear: assignments[0]?.academicYear || '2nd Year',
        hasCompletedSubjectOnboarding: true
      });

      // 3. Update sectionFaculty map on each subject in Firestore database
      for (const subId of uniqueSubjectIds) {
        const sub = subjects.find(s => s.id === subId);
        if (!sub) continue;

        const subAssignments = assignments.filter(a => a.subjectId === subId);
        const updatedSectionFaculty: Record<string, SectionFacultyAssignment> = {
          ...(sub.sectionFaculty || {})
        };

        subAssignments.forEach(a => {
          const normSec = normalizeSectionCode(a.section);
          updatedSectionFaculty[normSec] = {
            facultyId: currentUser.id,
            facultyName: currentUser.name
          };
          updatedSectionFaculty[a.section] = {
            facultyId: currentUser.id,
            facultyName: currentUser.name
          };
        });

        const subjectUpdates: Partial<Subject> = {
          sectionFaculty: updatedSectionFaculty
        };

        // If subject has no primary faculty or was unassigned, assign this faculty as primary
        if (!sub.facultyId || sub.facultyId === 'u-fac-1' || sub.facultyName === 'Unassigned' || sub.facultyId === currentUser.id) {
          subjectUpdates.facultyId = currentUser.id;
          subjectUpdates.facultyName = currentUser.name;
        }

        try {
          await updateSubject(sub.id, subjectUpdates);
        } catch (subErr) {
          console.warn(`[FacultySubjectSelectionModal] Notice updating subject ${sub.id}:`, subErr);
        }
      }

      // 4. Ensure active classroom section records exist in Firestore for each unique classroom
      for (const a of assignments) {
        const yearNum = Math.ceil(a.semester / 2);
        const normSec = normalizeSectionCode(a.section);
        const expectedSecId = `sec-${userDeptCode.toLowerCase()}-${yearNum}yr-${normSec.toLowerCase()}`;

        const existingSec = (sections || []).find(
          s => s.id === expectedSecId ||
            (s.departmentCode?.toUpperCase() === userDeptCode && s.yearNumber === yearNum && normalizeSectionCode(s.sectionName) === normSec)
        );

        if (!existingSec) {
          try {
            await createSection({
              id: expectedSecId,
              departmentId: userDept?.id || `dept-${userDeptCode.toLowerCase()}`,
              departmentCode: userDeptCode,
              departmentName: userDeptName,
              academicYear: a.academicYear,
              yearNumber: yearNum,
              sectionName: a.section,
              roomNumber: `Hall ${yearNum}01`,
              capacity: 60,
              status: 'active'
            });
          } catch (secErr) {
            console.warn(`[FacultySubjectSelectionModal] Section ${expectedSecId} registration:`, secErr);
          }
        }
      }

      setNotification({
        type: 'success',
        message: `Successfully saved ${assignments.length} teaching subject allocation(s). Your dashboard and classrooms are now configured!`
      });

      if (onSaved) onSaved();

      setTimeout(() => {
        onClose();
      }, 1200);
    } catch (err: any) {
      console.error('[FacultySubjectSelectionModal] Error committing allocations:', err);
      setNotification({
        type: 'error',
        message: err?.message || 'Failed to persist teaching assignments. Please try again.'
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl border border-[#D9E6DE] shadow-xl w-full max-w-3xl overflow-hidden my-auto flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="p-5 border-b border-[#E8F0EB] bg-[#F7FAF8] flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#1B8B67] text-white flex items-center justify-center shadow-xs">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-[#14382C]">
                  My Teaching Subjects & Classrooms
                </h2>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#E0F3E8] text-[#1B8B67] border border-[#C6E4D2]">
                  {userDeptCode} Department
                </span>
              </div>
              <p className="text-xs text-[#527568] mt-0.5">
                Select the courses and sections you teach. Your dashboard classrooms, attendance, and marks will synchronize automatically.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-[#EAEFEA] text-slate-400 hover:text-slate-600 flex items-center justify-center cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 overflow-y-auto space-y-5 custom-scrollbar flex-1">
          {/* Status Notification */}
          {notification && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 animate-in fade-in ${
                notification.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {notification.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              )}
              <span className="font-medium leading-relaxed">{notification.message}</span>
            </div>
          )}

          {/* Add Subject Allocation Card */}
          <div className="bg-[#F8FAF9] p-4 rounded-xl border border-[#DCEBE2] space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#14382C] uppercase tracking-wider flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5 text-[#1B8B67]" />
                Add Teaching Subject Allocation
              </span>
              <span className="text-[11px] text-[#527568]">
                {departmentSubjects.length} courses in {userDeptCode}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              {/* Subject Selector */}
              <div className="sm:col-span-6">
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Course Subject *
                </label>
                <select
                  value={newSubjectId}
                  onChange={e => handleSelectSubjectChange(e.target.value)}
                  className="w-full p-2.5 rounded-lg border border-[#CBD5E1] bg-white text-slate-900 font-semibold text-xs focus:outline-none focus:ring-2 focus:ring-[#1B8B67]"
                >
                  {departmentSubjects.length === 0 ? (
                    <option value="">No subjects found for {userDeptCode}</option>
                  ) : (
                    departmentSubjects.map(sub => (
                      <option key={sub.id} value={sub.id}>
                        {sub.code} — {sub.name} (Sem {sub.semester || 3})
                      </option>
                    ))
                  )}
                </select>
              </div>

              {/* Semester Selector */}
              <div className="sm:col-span-3">
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-bold text-slate-700">
                    Semester *
                  </label>
                  <span className="text-[10px] font-bold text-[#1B8B67]">
                    {getDerivedAcademicYear(newSemester).yearLabel}
                  </span>
                </div>
                <select
                  value={newSemester}
                  onChange={e => setNewSemester(Number(e.target.value))}
                  className="w-full p-2.5 rounded-lg border border-[#CBD5E1] bg-white text-slate-900 font-semibold text-xs focus:outline-none focus:ring-2 focus:ring-[#1B8B67]"
                >
                  <option value={1}>Semester 1 (1st Yr)</option>
                  <option value={2}>Semester 2 (1st Yr)</option>
                  <option value={3}>Semester 3 (2nd Yr)</option>
                  <option value={4}>Semester 4 (2nd Yr)</option>
                  <option value={5}>Semester 5 (3rd Yr)</option>
                  <option value={6}>Semester 6 (3rd Yr)</option>
                  <option value={7}>Semester 7 (4th Yr)</option>
                  <option value={8}>Semester 8 (4th Yr)</option>
                </select>
              </div>

              {/* Section Selector */}
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Section *
                </label>
                <select
                  value={newSectionMode}
                  onChange={e => setNewSectionMode(e.target.value as any)}
                  className="w-full p-2.5 rounded-lg border border-[#CBD5E1] bg-white text-slate-900 font-semibold text-xs focus:outline-none focus:ring-2 focus:ring-[#1B8B67]"
                >
                  {ACADEMIC_SECTIONS.map(sec => (
                    <option key={sec} value={sec}>{formatAcademicSectionLabel(sec)}</option>
                  ))}
                  <option value="BOTH">Both Sections (A & B)</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={handleAddAssignment}
                className="px-4 py-2 rounded-lg bg-[#1B8B67] hover:bg-[#167557] text-white font-bold text-xs transition-colors flex items-center gap-1.5 shadow-xs cursor-pointer active:scale-95"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add to My Teaching Allocations</span>
              </button>
            </div>
          </div>

          {/* Current Allocations List */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#14382C] uppercase tracking-wider flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-[#1B8B67]" />
                Selected Teaching Allocations ({assignments.length})
              </span>
              <span className="text-[11px] text-slate-400">
                Supports multiple subjects, both Section A & B, and multiple academic years
              </span>
            </div>

            {assignments.length === 0 ? (
              <div className="p-8 rounded-xl border border-dashed border-[#CBD5E1] text-center text-xs text-slate-500 bg-[#FAFAFA]">
                <BookOpen className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                <p className="font-bold text-slate-700">No teaching allocations selected yet.</p>
                <p className="text-[11px] text-slate-400 mt-1">
                  Use the form above to add the subjects and sections you teach this academic term.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {assignments.map(a => (
                  <div
                    key={a.id}
                    className="p-3.5 rounded-xl border border-[#D9E6DE] bg-white hover:border-[#1B8B67] transition-all flex items-start justify-between gap-3 shadow-2xs"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-bold text-xs text-[#14382C] bg-[#EBF3EE] px-2 py-0.5 rounded border border-[#D9E6DE]">
                          {a.subjectCode}
                        </span>
                        <span className="text-[11px] font-bold text-[#1B8B67] bg-[#E0F3E8] px-2 py-0.5 rounded-full border border-[#C6E4D2]">
                          {a.section}
                        </span>
                        {a.isPreAssigned && (
                          <span className="text-[9px] font-semibold text-sky-700 bg-sky-50 px-1.5 py-0.2 rounded border border-sky-200">
                            Authorized
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-bold text-[#14382C] truncate">
                        {a.subjectName}
                      </p>
                      <p className="text-[11px] text-[#527568]">
                        Semester {a.semester} • {a.academicYear} • {userDeptCode}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleRemoveAssignment(a.id)}
                      title="Remove allocation"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t border-[#E8F0EB] bg-[#F7FAF8] flex items-center justify-between">
          <div className="text-[11px] text-[#527568]">
            {assignments.length} course allocation{assignments.length === 1 ? '' : 's'} configured
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSaveAll}
              disabled={isSubmitting || assignments.length === 0}
              className="px-5 py-2 rounded-xl bg-[#1B8B67] hover:bg-[#167557] text-white text-xs font-bold shadow-xs transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-95"
            >
              {isSubmitting ? (
                <>
                  <span className="w-3.5 h-3.5 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                  <span>Saving to Firebase...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>Save Teaching Selections</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
