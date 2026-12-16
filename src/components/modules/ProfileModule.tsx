import React, { useState, useEffect, useMemo } from 'react';
import {
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  KeyRound,
  Lock,
  Edit3,
  Save,
  X,
  Building2,
  GraduationCap,
  Briefcase,
  Calendar,
  MapPin,
  Image,
  Phone,
  User,
  HeartHandshake,
  CalendarCheck,
  Users,
  BookOpen,
  ScanFace
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAcademicData } from '../../context/AcademicDataContext';
import { UserProfile, Subject, SectionFacultyAssignment } from '../../types';
import { resolveStudentAttendance, computeAttendanceAggregate } from '../../lib/attendanceCalculations';
import { sanitizePhoneInput, validatePhoneNumber, handlePhoneKeyDown } from '../../lib/phoneValidation';
import { getDerivedAcademicYear, normalizeSectionCode, getSectionAssignedSubjects } from '../../lib/subjectSync';
import { formatRoleLabel, safeYearNumberFromAcademicYear } from '../../lib/userNormalization';
import {
  ACADEMIC_SECTIONS,
  formatAcademicSectionLabel,
  isValidAcademicSection,
  toAcademicSectionLabelIfValid
} from '../../lib/academicConstants';
import { FacultySubjectSelectionModal } from '../dashboard/FacultySubjectSelectionModal';
import { StudentFaceEnrollmentPanel } from '../biometric/StudentFaceEnrollmentPanel';

export const ProfileModule: React.FC = () => {
  const { currentUser, currentRole, actualRole, isSimulatingRole, updateCurrentUserProfile } = useAuth();
  const {
    studentAttendance,
    personalAttendanceRecords,
    attendanceSessions,
    students,
    users,
    departments,
    subjects,
    sections,
    updateSubject
  } = useAcademicData();

  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSubjectModalOpen, setIsSubjectModalOpen] = useState(false);
  const [activeProfileSection, setActiveProfileSection] = useState<'overview' | 'face_recognition'>('overview');
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Common Profile State
  const [avatar, setAvatar] = useState(currentUser.avatar || '');
  const [phone, setPhone] = useState(currentUser.phone || '');
  const [dateOfBirth, setDateOfBirth] = useState(currentUser.dateOfBirth || '');
  const [gender, setGender] = useState<UserProfile['gender']>(currentUser.gender || 'prefer_not_to_say');
  const [address, setAddress] = useState(currentUser.address || '');
  const [city, setCity] = useState(currentUser.city || '');
  const [state, setState] = useState(currentUser.state || '');
  const [pincode, setPincode] = useState(currentUser.pincode || '');
  const [emergencyContact, setEmergencyContact] = useState(currentUser.emergencyContact || '');

  // Student-Specific State
  const [parentName, setParentName] = useState(currentUser.parentName || '');
  const [parentPhone, setParentPhone] = useState(currentUser.parentPhone || '');
  const [admissionYear, setAdmissionYear] = useState<string>(
    currentUser.admissionYear ? String(currentUser.admissionYear) : currentUser.joiningYear || '2022'
  );
  const [currentAcademicYear, setCurrentAcademicYear] = useState<string>(
    currentUser.currentAcademicYear || (currentUser.semester ? `${Math.ceil(currentUser.semester / 2)}${Math.ceil(currentUser.semester / 2) === 1 ? 'st' : Math.ceil(currentUser.semester / 2) === 2 ? 'nd' : Math.ceil(currentUser.semester / 2) === 3 ? 'rd' : 'th'} Year` : '3rd Year')
  );

  // Faculty / HOD / Admin Specific State
  const [qualification, setQualification] = useState(currentUser.qualification || '');
  const [specialization, setSpecialization] = useState(currentUser.specialization || '');
  const [designation, setDesignation] = useState(currentUser.designation || '');
  const [experience, setExperience] = useState(currentUser.experience || '');
  const [officeRoomNumber, setOfficeRoomNumber] = useState(currentUser.officeRoomNumber || '');
  const [officialContact, setOfficialContact] = useState(currentUser.officialContact || '');

  // Authoritative Faculty Academic Assignment State (Requirements 1, 2, 3)
  const [facultyDeptCode, setFacultyDeptCode] = useState(
    currentUser.departmentCode || currentUser.department || 'EEE'
  );

  // Requirement 2: Ask for Semester Only (1–8) and derive Academic Year automatically
  const initialFacultySemester = useMemo(() => {
    if (currentUser.semester && currentUser.semester >= 1 && currentUser.semester <= 8) {
      return currentUser.semester;
    }
    if (currentUser.assignedYear) {
      const parsedYear = parseInt(String(currentUser.assignedYear).replace(/\D/g, ''), 10) || 2;
      return parsedYear * 2 - 1;
    }
    return 3;
  }, [currentUser.semester, currentUser.assignedYear]);

  const [assignedSemester, setAssignedSemester] = useState<number>(initialFacultySemester);

  // Requirement 3: Restrict Sections strictly to Section A and Section B
  const initialFacultySection =
    toAcademicSectionLabelIfValid(currentUser.assignedSection) ||
    formatAcademicSectionLabel(ACADEMIC_SECTIONS[0]);
  const [assignedSection, setAssignedSection] = useState<string>(initialFacultySection);

  // Requirement 1: Subject Code-Based Course Selection
  const initialSubjectCode = useMemo(() => {
    if (currentUser.assignedSubjectCode) return currentUser.assignedSubjectCode;
    if (currentUser.assignedSubjectId) {
      const match = subjects.find(s => s.id === currentUser.assignedSubjectId);
      if (match) return match.code;
    }
    return '';
  }, [currentUser.assignedSubjectCode, currentUser.assignedSubjectId, subjects]);

  const [subjectCodeInput, setSubjectCodeInput] = useState<string>(initialSubjectCode);

  // Automatically derived academic year from semester (Requirement 2)
  const derivedYear = useMemo(() => getDerivedAcademicYear(assignedSemester), [assignedSemester]);

  // Real-time Subject Code Lookup & Multi-Constraint Validation (Requirement 1 & 2)
  const subjectLookupResult = useMemo(() => {
    const trimmedCode = subjectCodeInput.trim().toUpperCase();
    if (!trimmedCode) {
      return {
        status: 'empty' as const,
        subject: null as Subject | null,
        error: null as string | null
      };
    }

    // 1. Validate if code exists in the database catalog at all
    const allCodeMatches = subjects.filter(
      s => (s.code || '').trim().toUpperCase() === trimmedCode
    );

    if (allCodeMatches.length === 0) {
      return {
        status: 'not_found' as const,
        subject: null,
        error: `Subject code "${trimmedCode}" was not found in the course database. Please verify the code or check with your department admin.`
      };
    }

    // 2. Department Isolation: Subject must belong to teacher's department
    const targetDeptCode = facultyDeptCode.toUpperCase().trim();
    const deptObj = departments.find(
      d => d.code.toUpperCase() === targetDeptCode || d.name.toUpperCase() === targetDeptCode
    );
    const targetDeptName = deptObj?.name?.toUpperCase() || '';

    const deptMatches = allCodeMatches.filter(s => {
      const subDeptCode = (s.departmentCode || '').toUpperCase().trim();
      const subDeptName = (s.department || '').toUpperCase().trim();
      return (
        (targetDeptCode && (subDeptCode === targetDeptCode || subDeptName.includes(targetDeptCode))) ||
        (targetDeptName && (subDeptName === targetDeptName || targetDeptCode.includes(subDeptCode)))
      );
    });

    if (deptMatches.length === 0) {
      const foreignDept = allCodeMatches[0].department || allCodeMatches[0].departmentCode || 'another department';
      return {
        status: 'department_mismatch' as const,
        subject: null,
        error: `Subject code "${trimmedCode}" belongs to ${foreignDept}, not your department (${facultyDeptCode}). Teachers can only be assigned to subjects within their department.`
      };
    }

    // 3. Semester / Year Isolation: Subject must match selected semester / derived year
    const semMatches = deptMatches.filter(s => {
      if (s.semester && s.semester > 0) {
        return s.semester === assignedSemester;
      }
      const subYear = s.year || 0;
      return subYear > 0 && subYear === derivedYear.yearNumber;
    });

    if (semMatches.length === 0) {
      const actualSem = deptMatches[0].semester || (deptMatches[0].year ? deptMatches[0].year * 2 - 1 : null);
      const semText = actualSem ? `Semester ${actualSem}` : 'a different semester';
      return {
        status: 'semester_mismatch' as const,
        subject: null,
        error: `Subject "${trimmedCode}" (${deptMatches[0].name}) is offered in ${semText}, but you have selected Semester ${assignedSemester}. Please change your semester selection or enter a subject code for Semester ${assignedSemester}.`
      };
    }

    // Valid subject found matching code, department, and semester
    return {
      status: 'valid' as const,
      subject: semMatches[0],
      error: null
    };
  }, [subjectCodeInput, subjects, facultyDeptCode, departments, assignedSemester, derivedYear.yearNumber]);

  // Eligible registered subjects in teacher's department & selected semester for quick reference
  const eligibleDepartmentSubjects = useMemo(() => {
    const targetDeptCode = facultyDeptCode.toUpperCase().trim();
    const deptObj = departments.find(
      d => d.code.toUpperCase() === targetDeptCode || d.name.toUpperCase() === targetDeptCode
    );
    const targetDeptName = deptObj?.name?.toUpperCase() || '';

    const seenCodes = new Set<string>();
    const list: Subject[] = [];

    subjects.forEach(s => {
      const sCode = (s.code || '').trim().toUpperCase();
      if (!sCode || seenCodes.has(sCode)) return;

      const subDeptCode = (s.departmentCode || '').toUpperCase().trim();
      const subDeptName = (s.department || '').toUpperCase().trim();
      const isDept =
        (targetDeptCode && (subDeptCode === targetDeptCode || subDeptName.includes(targetDeptCode))) ||
        (targetDeptName && (subDeptName === targetDeptName || targetDeptCode.includes(subDeptCode)));

      if (!isDept) return;

      const isSem = (s.semester && s.semester > 0)
        ? s.semester === assignedSemester
        : (s.year && s.year === derivedYear.yearNumber);

      if (isSem) {
        seenCodes.add(sCode);
        list.push(s);
      }
    });

    return list;
  }, [subjects, facultyDeptCode, departments, assignedSemester, derivedYear.yearNumber]);

  // Sync state whenever currentUser changes
  useEffect(() => {
    setAvatar(currentUser.avatar || '');
    setPhone(currentUser.phone || '');
    setDateOfBirth(currentUser.dateOfBirth || '');
    setGender(currentUser.gender || 'prefer_not_to_say');
    setAddress(currentUser.address || '');
    setCity(currentUser.city || '');
    setState(currentUser.state || '');
    setPincode(currentUser.pincode || '');
    setEmergencyContact(currentUser.emergencyContact || '');
    setParentName(currentUser.parentName || '');
    setParentPhone(currentUser.parentPhone || '');
    setAdmissionYear(currentUser.admissionYear ? String(currentUser.admissionYear) : currentUser.joiningYear || '2022');
    setCurrentAcademicYear(
      currentUser.currentAcademicYear ||
      (currentUser.semester ? `${Math.ceil(currentUser.semester / 2)}${Math.ceil(currentUser.semester / 2) === 1 ? 'st' : Math.ceil(currentUser.semester / 2) === 2 ? 'nd' : Math.ceil(currentUser.semester / 2) === 3 ? 'rd' : 'th'} Year` : '3rd Year')
    );
    setQualification(currentUser.qualification || '');
    setSpecialization(currentUser.specialization || '');
    setDesignation(currentUser.designation || '');
    setExperience(currentUser.experience || '');
    setOfficeRoomNumber(currentUser.officeRoomNumber || '');
    setOfficialContact(currentUser.officialContact || '');

    // Faculty Assignment sync (Requirements 1, 2, 3)
    setFacultyDeptCode(currentUser.departmentCode || currentUser.department || 'EEE');
    const syncSem = (currentUser.semester && currentUser.semester >= 1 && currentUser.semester <= 8)
      ? currentUser.semester
      : (currentUser.assignedYear ? (parseInt(String(currentUser.assignedYear).replace(/\D/g, ''), 10) || 2) * 2 - 1 : 3);
    setAssignedSemester(syncSem);
    setAssignedSection(currentUser.assignedSection === 'Section B' ? 'Section B' : 'Section A');

    let syncCode = currentUser.assignedSubjectCode || '';
    if (!syncCode && currentUser.assignedSubjectId) {
      const match = subjects.find(s => s.id === currentUser.assignedSubjectId);
      if (match) syncCode = match.code;
    }
    setSubjectCodeInput(syncCode);
  }, [currentUser, subjects]);

  const showNotification = (type: 'success' | 'error', message: string) => {
    setNotification({ type, message });
    setTimeout(() => setNotification(null), 4500);
  };

  const getInitials = (name: string) => {
    const parts = name.replace(/^Dr\.\s*|^Prof\.\s*|^Mr\.\s*/i, '').trim().split(' ');
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return (name[0] + (name[1] || '')).toUpperCase();
  };

  const handleCancel = () => {
    setAvatar(currentUser.avatar || '');
    setPhone(currentUser.phone || '');
    setDateOfBirth(currentUser.dateOfBirth || '');
    setGender(currentUser.gender || 'prefer_not_to_say');
    setAddress(currentUser.address || '');
    setCity(currentUser.city || '');
    setState(currentUser.state || '');
    setPincode(currentUser.pincode || '');
    setEmergencyContact(currentUser.emergencyContact || '');
    setParentName(currentUser.parentName || '');
    setParentPhone(currentUser.parentPhone || '');
    setAdmissionYear(currentUser.admissionYear ? String(currentUser.admissionYear) : currentUser.joiningYear || '2022');
    setCurrentAcademicYear(currentUser.currentAcademicYear || '3rd Year');
    setQualification(currentUser.qualification || '');
    setSpecialization(currentUser.specialization || '');
    setDesignation(currentUser.designation || '');
    setExperience(currentUser.experience || '');
    setOfficeRoomNumber(currentUser.officeRoomNumber || '');
    setOfficialContact(currentUser.officialContact || '');

    setFacultyDeptCode(currentUser.departmentCode || currentUser.department || 'EEE');
    const cancelSem = (currentUser.semester && currentUser.semester >= 1 && currentUser.semester <= 8)
      ? currentUser.semester
      : (currentUser.assignedYear ? (parseInt(String(currentUser.assignedYear).replace(/\D/g, ''), 10) || 2) * 2 - 1 : 3);
    setAssignedSemester(cancelSem);
    setAssignedSection(currentUser.assignedSection === 'Section B' ? 'Section B' : 'Section A');

    let cancelCode = currentUser.assignedSubjectCode || '';
    if (!cancelCode && currentUser.assignedSubjectId) {
      const match = subjects.find(s => s.id === currentUser.assignedSubjectId);
      if (match) cancelCode = match.code;
    }
    setSubjectCodeInput(cancelCode);
    setIsEditing(false);
  };

  const phoneValidation = validatePhoneNumber(phone, 'Phone number', true);
  const parentPhoneValidation = parentPhone.trim()
    ? validatePhoneNumber(parentPhone, 'Phone number', false)
    : { isValid: true };
  const emergencyPhoneValidation = emergencyContact.trim()
    ? validatePhoneNumber(emergencyContact, 'Phone number', false)
    : { isValid: true };
  const officialPhoneValidation = officialContact.trim()
    ? validatePhoneNumber(officialContact, 'Phone number', false)
    : { isValid: true };

  const isFormPhoneValid =
    phoneValidation.isValid &&
    parentPhoneValidation.isValid &&
    emergencyPhoneValidation.isValid &&
    officialPhoneValidation.isValid;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);

    try {
      // Validate Phone numbers - strictly 10 digits required
      const phoneRes = validatePhoneNumber(phone, 'Phone number', true);
      if (!phoneRes.isValid) {
        showNotification('error', phoneRes.error || 'Phone number must be exactly 10 digits.');
        setIsSaving(false);
        return;
      }

      if (currentUser.role === 'student' && parentPhone.trim()) {
        const parentRes = validatePhoneNumber(parentPhone, 'Phone number', false);
        if (!parentRes.isValid) {
          showNotification('error', parentRes.error || 'Phone number must be exactly 10 digits.');
          setIsSaving(false);
          return;
        }
      }

      if (emergencyContact.trim()) {
        const emRes = validatePhoneNumber(emergencyContact, 'Phone number', false);
        if (!emRes.isValid) {
          showNotification('error', emRes.error || 'Phone number must be exactly 10 digits.');
          setIsSaving(false);
          return;
        }
      }

      if (officialContact.trim()) {
        const offRes = validatePhoneNumber(officialContact, 'Phone number', false);
        if (!offRes.isValid) {
          showNotification('error', offRes.error || 'Phone number must be exactly 10 digits.');
          setIsSaving(false);
          return;
        }
      }

      const updatedFields: Partial<UserProfile> = {
        avatar: avatar.trim(),
        phone: phoneRes.normalized || phone.trim(),
        dateOfBirth: dateOfBirth || undefined,
        gender: gender || 'prefer_not_to_say',
        address: address.trim(),
        city: city.trim(),
        state: state.trim(),
        pincode: pincode.trim(),
        emergencyContact: emergencyContact.trim()
          ? (validatePhoneNumber(emergencyContact, 'Emergency', false).normalized || emergencyContact.trim())
          : ''
      };

      if (currentUser.role === 'student') {
        const normParentPhone = parentPhone.trim()
          ? (validatePhoneNumber(parentPhone, 'Parent Phone', false).normalized || parentPhone.trim())
          : '';
        updatedFields.parentName = parentName.trim();
        updatedFields.guardianName = parentName.trim();
        updatedFields.parentPhone = normParentPhone;
        updatedFields.guardianContact = normParentPhone;
        updatedFields.admissionYear = admissionYear.trim() ? Number(admissionYear) : 2022;
      } else {
        // Faculty / HOD / Admin
        updatedFields.qualification = qualification.trim();
        updatedFields.specialization = specialization.trim();
        if (designation.trim()) updatedFields.designation = designation.trim();
        updatedFields.experience = experience.trim();
        updatedFields.officeRoomNumber = officeRoomNumber.trim();
        updatedFields.officialContact = officialContact.trim()
          ? (validatePhoneNumber(officialContact, 'Official Phone', false).normalized || officialContact.trim())
          : '';

        // 1. Department Mapping
        const matchedDept = departments.find(
          d => d.code === facultyDeptCode || d.name === facultyDeptCode || d.id === facultyDeptCode
        );
        if (matchedDept) {
          updatedFields.department = matchedDept.name;
          updatedFields.departmentCode = matchedDept.code;
        } else if (facultyDeptCode) {
          updatedFields.department = facultyDeptCode;
          updatedFields.departmentCode = facultyDeptCode;
        }

        // 2. Validate Semester (Requirement 2): Semester only (1–8), Academic Year automatically derived
        if (assignedSemester < 1 || assignedSemester > 8) {
          showNotification('error', 'Please select a valid semester between 1 and 8.');
          setIsSaving(false);
          return;
        }
        const derived = getDerivedAcademicYear(assignedSemester);
        updatedFields.semester = assignedSemester;
        updatedFields.assignedYear = derived.yearLabel;
        updatedFields.currentAcademicYear = derived.yearLabel;

        // 3. Validate Section (Requirement 3): Restrict strictly to Section A and Section B
        if (!isValidAcademicSection(assignedSection)) {
          showNotification('error', 'Only Section A and Section B are permitted for teacher course assignments.');
          setIsSaving(false);
          return;
        }
        updatedFields.assignedSection =
          toAcademicSectionLabelIfValid(assignedSection) || formatAcademicSectionLabel(ACADEMIC_SECTIONS[0]);

        // 4. Validate Subject Code and Assignment (Requirement 1)
        const enteredCode = subjectCodeInput.trim().toUpperCase();
        if (!enteredCode) {
          showNotification('error', 'Please enter your subject code before saving.');
          setIsSaving(false);
          return;
        }

        if (subjectLookupResult.status !== 'valid' || !subjectLookupResult.subject) {
          showNotification(
            'error',
            subjectLookupResult.error || 'Please enter a valid registered subject code belonging to your department and semester.'
          );
          setIsSaving(false);
          return;
        }

        const matchedSubject = subjectLookupResult.subject;
        const normSection = normalizeSectionCode(assignedSection) || (assignedSection === 'Section B' ? 'B' : 'A');

        // Clean up previous subject's section assignment if switching subjects
        if (currentUser.assignedSubjectId && currentUser.assignedSubjectId !== matchedSubject.id) {
          const oldSub = subjects.find(s => s.id === currentUser.assignedSubjectId);
          if (oldSub && oldSub.sectionFaculty) {
            const updatedOldSecFaculty = { ...oldSub.sectionFaculty };
            if (updatedOldSecFaculty[normSection]?.facultyId === currentUser.id) {
              delete updatedOldSecFaculty[normSection];
              delete updatedOldSecFaculty[assignedSection];
              try {
                await updateSubject(oldSub.id, { sectionFaculty: updatedOldSecFaculty });
              } catch (_) {}
            }
          }
        }

        // 5. Update sectionFaculty map on existing database subject (NO DUPLICATE SUBJECTS CREATED)
        const updatedSectionFaculty: Record<string, SectionFacultyAssignment> = {
          ...(matchedSubject.sectionFaculty || {}),
          [normSection]: {
            facultyId: currentUser.id,
            facultyName: currentUser.name
          },
          [assignedSection]: {
            facultyId: currentUser.id,
            facultyName: currentUser.name
          }
        };

        const subjectPayload: Partial<Subject> = {
          sectionFaculty: updatedSectionFaculty
        };

        // If subject has no primary faculty or was unassigned, or already matches this user
        if (!matchedSubject.facultyId || matchedSubject.facultyId === currentUser.id || matchedSubject.facultyName === 'Unassigned') {
          subjectPayload.facultyId = currentUser.id;
          subjectPayload.facultyName = currentUser.name;
        }

        await updateSubject(matchedSubject.id, subjectPayload);

        // 6. Save assignment to current user's profile
        updatedFields.assignedSubjectId = matchedSubject.id;
        updatedFields.assignedSubjectCode = matchedSubject.code;
        updatedFields.assignedSubjectName = matchedSubject.name;
        updatedFields.assignedSubjectIds = [matchedSubject.id];
        updatedFields.assignedSubjectNames = [matchedSubject.name];
        updatedFields.hasCompletedSubjectOnboarding = true;
      }

      await updateCurrentUserProfile(updatedFields);
      setIsEditing(false);
      showNotification('success', 'Profile and authoritative academic relationships successfully committed to database!');
    } catch (err: any) {
      showNotification('error', err?.message || 'Failed to update profile. Please check connection and try again.');
    } finally {
      setIsSaving(false);
    }
  };

  // Trusted database role verification: Never derive student status from temporary UI simulation state
  const isRealStudent = actualRole === 'student';
  const isStudent = isRealStudent;
  const isFacultyOrHod = actualRole === 'faculty' || actualRole === 'hod';
  const isAdmin = actualRole === 'admin';

  // Strict identity binding: Profile reflects ONLY the authenticated user
  const targetId = currentUser.id;
  const targetReg = currentUser.regId;
  const targetName = currentUser.name;

  // Student placement for enrolled courses
  const studentDeptCode = currentUser?.departmentCode && currentUser.departmentCode !== 'UNASSIGNED'
    ? currentUser.departmentCode.trim().toUpperCase()
    : '';
  const studentDeptName = currentUser?.department && currentUser.department !== 'Unassigned Department'
    ? currentUser.department.trim()
    : '';
  const studentSem = Number(currentUser?.semester) || 0;
  const studentSec = (currentUser?.section || '').trim();
  const normalizedSec = studentSec.replace(/^Section\s+/i, '').trim().toUpperCase();
  const stuYear = safeYearNumberFromAcademicYear(currentUser?.currentAcademicYear, studentSem);

  const mySection = sections.find(s => {
    if (!studentDeptCode) return false;
    const secDeptCode = (s.departmentCode || '').toUpperCase().trim();
    const secDeptName = (s.departmentName || '').toLowerCase().trim();
    const deptMatch =
      secDeptCode === studentDeptCode ||
      (studentDeptName && secDeptName === studentDeptName.toLowerCase());
    if (!deptMatch) return false;
    if (stuYear > 0 && s.yearNumber !== stuYear) return false;
    if (normalizedSec) {
      const classSecNorm = (s.sectionName || '').replace(/^Section\s+/i, '').trim().toUpperCase();
      if (classSecNorm !== normalizedSec) return false;
    }
    return s.status !== 'inactive';
  });

  const myClassSubjects = isRealStudent
    ? getSectionAssignedSubjects(
        subjects,
        mySection || {
          departmentCode: studentDeptCode,
          departmentName: studentDeptName,
          yearNumber: stuYear,
          semester: studentSem > 0 ? studentSem : undefined,
          sectionName: studentSec || 'Section A'
        },
        studentDeptCode
      )
    : [];

  // Authoritative real database attendance records: Isolated strictly to real student accounts
  const effectiveAttendance = isRealStudent
    ? resolveStudentAttendance(
        targetId,
        targetReg,
        attendanceSessions,
        studentAttendance,
        myClassSubjects,
        personalAttendanceRecords
      )
    : [];

  const { totalClasses, attendedClasses: totalAttended, absentClasses: totalAbsent, percentage: overallPercentage } =
    computeAttendanceAggregate(effectiveAttendance);

  const legacyDerived = (() => {
        const sessionsForStudent = attendanceSessions.filter(sess =>
          sess.records?.some(r => {
            const rid = (r.studentId || '').toLowerCase();
            const rusn = (r.usn || '').toLowerCase();
            const tid = (targetId || '').toLowerCase();
            const treg = (targetReg || '').toLowerCase();
            return (tid && (rid === tid || rusn === tid)) || (treg && (rid === treg || rusn === treg));
          })
        );
        if (sessionsForStudent.length === 0) return [];

        const bySubject = new Map<string, typeof sessionsForStudent>();
        for (const s of sessionsForStudent) {
          const list = bySubject.get(s.subjectCode) || [];
          list.push(s);
          bySubject.set(s.subjectCode, list);
        }

        const derived: typeof studentAttendance = [];
        bySubject.forEach((sessions, subCode) => {
          const first = sessions[0];
          const total = sessions.length;
          let attended = 0;
          for (const s of sessions) {
            const rec = s.records.find(r => {
              const rid = (r.studentId || '').toLowerCase();
              const rusn = (r.usn || '').toLowerCase();
              const tid = (targetId || '').toLowerCase();
              const treg = (targetReg || '').toLowerCase();
              return (tid && (rid === tid || rusn === tid)) || (treg && (rid === treg || rusn === treg));
            });
            if (rec?.status === 'present') attended++;
          }
          const absent = Math.max(0, total - attended);
          const pct = total > 0 ? Number(((attended / total) * 100).toFixed(1)) : 0;
          derived.push({
            subjectId: first.subjectId,
            subjectCode: subCode,
            subjectName: first.subjectName,
            facultyName: first.facultyName || 'Course Faculty',
            totalClasses: total,
            attendedClasses: attended,
            absentClasses: absent,
            percentage: pct,
            studentId: targetId,
            usn: targetReg,
            status: pct >= 75 ? 'safe' : pct >= 65 ? 'warning' : 'critical'
          });
        });
        return derived;
      })();



  return (
    <div className="space-y-6 max-w-4xl mx-auto pb-10">
      {/* Notifications */}
      {notification && (
        <div
          className={`p-3.5 rounded-lg border text-xs font-semibold flex items-center justify-between gap-3 animate-in fade-in ${
            notification.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            )}
            <span>{notification.message}</span>
          </div>
          <button
            onClick={() => setNotification(null)}
            className="text-slate-400 hover:text-slate-600 p-0.5 rounded cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Role Simulation Mode Notice */}
      {isSimulatingRole && (
        <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-center justify-between animate-in fade-in">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              You are editing your authenticated Administrator profile for <strong>{currentUser.name}</strong> while simulating the <strong>{currentRole.toUpperCase()}</strong> role view. Real student/staff profiles are completely isolated and can be managed via <strong>Users & Students</strong>.
            </span>
          </div>
        </div>
      )}

      {/* Profile Section Switcher for Students (Profile -> Face Recognition) */}
      {(isRealStudent || (isSimulatingRole && currentRole === 'student')) && (
        <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-2">
          <button
            type="button"
            onClick={() => setActiveProfileSection('overview')}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
              activeProfileSection === 'overview'
                ? 'bg-[#0F172A] text-white shadow-2xs'
                : 'bg-white text-slate-600 border border-[#E2E8F0] hover:bg-slate-50'
            }`}
          >
            <User className="w-3.5 h-3.5" />
            <span>Profile Overview</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setIsEditing(false);
              setActiveProfileSection('face_recognition');
            }}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
              activeProfileSection === 'face_recognition'
                ? 'bg-[#4F46E5] text-white shadow-2xs'
                : 'bg-white text-slate-600 border border-[#E2E8F0] hover:bg-slate-50'
            }`}
          >
            <ScanFace className="w-3.5 h-3.5" />
            <span>Face Recognition</span>
          </button>
        </div>
      )}

      {/* Profile Header Banner */}
      <div className="bg-white rounded-lg border border-[#E2E8F0] shadow-2xs p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            {/* Live Profile Photo / Initials */}
            <div className="relative">
              {currentUser.avatar ? (
                <img
                  src={currentUser.avatar}
                  alt={currentUser.name}
                  loading="lazy"
                  decoding="async"
                  className="w-16 h-16 sm:w-20 sm:h-20 rounded-full object-cover border-2 border-slate-200 shadow-sm"
                  onError={(e) => {
                    // Fallback to initial if image fails
                    (e.target as HTMLElement).style.display = 'none';
                  }}
                />
              ) : (
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-[#0F172A] text-white flex items-center justify-center font-bold text-xl sm:text-2xl tracking-wider shrink-0 border border-slate-300 shadow-xs">
                  {getInitials(currentUser.name)}
                </div>
              )}
              <span className="absolute bottom-0 right-0 w-4 h-4 bg-emerald-500 border-2 border-white rounded-full" title="Active Account" />
            </div>

            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg sm:text-xl font-bold text-[#0F172A]">{currentUser.name}</h1>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-slate-100 text-slate-800 border border-slate-200">
                  {formatRoleLabel(currentUser.role)}
                </span>
                <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 text-emerald-600" /> Verified
                </span>
              </div>
              <p className="text-xs text-slate-600 font-medium mt-1">
                {currentUser.designation || (isStudent ? 'B.Tech Student' : 'Collegiate Member')} • {currentUser.department}
              </p>
              <p className="text-[11px] text-slate-400 font-mono mt-0.5 flex items-center gap-1">
                <Lock className="w-3 h-3 text-slate-400" />
                <span>{isStudent ? 'Roll No / USN' : 'Employee ID'}: <strong>{currentUser.regId}</strong></span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-center">
            {!isEditing ? (
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#0F172A] hover:bg-slate-800 text-white font-semibold text-xs shadow-xs transition-all active:scale-95 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5 text-amber-400" />
                Update Profile
              </button>
            ) : (
              <button
                type="button"
                onClick={handleCancel}
                disabled={isSaving}
                className="px-3.5 py-2 rounded-md border border-[#E2E8F0] text-slate-600 hover:bg-slate-100 font-semibold text-xs transition-colors cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>
        </div>

        {/* Quick Identity Badges */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 pt-4 mt-5 border-t border-slate-100 text-xs">
          <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block flex items-center gap-1">
              <Lock className="w-3 h-3 text-slate-400" /> Official Identification
            </span>
            <p className="font-mono font-bold text-slate-900 text-xs mt-1">{currentUser.regId}</p>
          </div>

          <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block flex items-center gap-1">
              <Lock className="w-3 h-3 text-slate-400" /> Institutional Email
            </span>
            <p className="font-semibold text-slate-900 truncate text-xs mt-1">{currentUser.email}</p>
          </div>

          <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block flex items-center gap-1">
              <Lock className="w-3 h-3 text-slate-400" /> Department Division
            </span>
            <p className="font-semibold text-slate-900 text-xs mt-1">{currentUser.departmentCode} • {currentUser.department}</p>
          </div>
        </div>
      </div>

      {activeProfileSection === 'face_recognition' &&
      (isRealStudent || (isSimulatingRole && currentRole === 'student')) ? (
        <StudentFaceEnrollmentPanel
          isRealStudent={isRealStudent}
          isSimulatingRole={isSimulatingRole}
          currentUser={currentUser}
        />
      ) : (
      <>
      {/* Main Profile Form */}
      <form onSubmit={handleSave} className="space-y-6">
        {/* Section 1: Locked Identity Fields Notice */}
        <div className="bg-amber-50/50 border border-amber-200/80 rounded-lg p-4 text-xs text-amber-900">
          <div className="flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="font-bold text-amber-950">Statutory Protected Identity Fields</h2>
              <p className="text-[11px] text-amber-800 mt-0.5 leading-relaxed">
                Full Name, Institutional Roll Number / Employee ID, Email, and Department are verified collegiate records and cannot be altered by users. Academic relationships (departments, classes, sections) are managed strictly by Admin/HOD governance.
              </p>
            </div>
          </div>
        </div>

        {/* Section 2: Common Personal & Contact Information */}
        <div className="bg-white rounded-lg border border-[#E2E8F0] shadow-2xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <User className="w-4 h-4 text-[#4F46E5]" />
              <h2 className="text-xs font-bold text-[#0F172A] uppercase tracking-wider">
                Personal & Contact Information
              </h2>
            </div>
            {isEditing && (
              <span className="text-[10px] font-semibold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
                Editing Enabled
              </span>
            )}
          </div>

          <div className="p-5 space-y-4 text-xs">
            {/* Photo Avatar URL */}
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Profile Photo URL
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="url"
                  placeholder="https://images.unsplash.com/... or paste image URL"
                  value={avatar}
                  disabled={!isEditing}
                  onChange={e => setAvatar(e.target.value)}
                  className="flex-1 p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white text-slate-800 disabled:opacity-75 disabled:bg-slate-50"
                />
                {avatar && (
                  <img
                    src={avatar}
                    alt="Preview"
                    loading="lazy"
                    decoding="async"
                    className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
                    onError={(e) => {
                      (e.target as HTMLElement).style.display = 'none';
                    }}
                  />
                )}
              </div>
              <p className="text-[10px] text-slate-400 mt-1">
                Enter an image URL for your official collegiate profile picture.
              </p>
            </div>

            {/* Locked Identity Row */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1 flex items-center gap-1">
                  <Lock className="w-3 h-3 text-slate-400" /> Full Legal Name
                </label>
                <input
                  type="text"
                  value={currentUser.name}
                  disabled
                  readOnly
                  className="w-full p-2 rounded-md border border-slate-200 bg-slate-100 text-slate-600 font-semibold cursor-not-allowed text-xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1 flex items-center gap-1">
                  <Lock className="w-3 h-3 text-slate-400" /> Roll No / Employee ID
                </label>
                <input
                  type="text"
                  value={currentUser.regId}
                  disabled
                  readOnly
                  className="w-full p-2 rounded-md border border-slate-200 bg-slate-100 text-slate-600 font-mono font-bold cursor-not-allowed text-xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1 flex items-center gap-1">
                  <Lock className="w-3 h-3 text-slate-400" /> Institutional Email
                </label>
                <input
                  type="email"
                  value={currentUser.email}
                  disabled
                  readOnly
                  className="w-full p-2 rounded-md border border-slate-200 bg-slate-100 text-slate-600 cursor-not-allowed text-xs truncate"
                />
              </div>
            </div>

            {/* Editable Contact & Personal Details */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Phone Number <span className="text-red-500">*</span>
                </label>
                <input
                  type="tel"
                  inputMode="numeric"
                  placeholder="9876543210"
                  value={phone}
                  disabled={!isEditing}
                  onChange={e => setPhone(sanitizePhoneInput(e.target.value))}
                  onKeyDown={handlePhoneKeyDown}
                  maxLength={10}
                  className={`w-full p-2 rounded-md border text-slate-800 disabled:opacity-75 disabled:bg-slate-50 font-medium ${
                    isEditing && phone && !phoneValidation.isValid
                      ? 'border-red-500 bg-red-50/20 focus:ring-red-500'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white'
                  }`}
                  required
                />
                {isEditing && phone && !phoneValidation.isValid && (
                  <p className="text-[11px] text-red-600 mt-1 font-medium">{phoneValidation.error || 'Phone number must be exactly 10 digits.'}</p>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Date of Birth
                </label>
                <input
                  type="date"
                  value={dateOfBirth}
                  disabled={!isEditing}
                  onChange={e => setDateOfBirth(e.target.value)}
                  className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white text-slate-800 disabled:opacity-75 disabled:bg-slate-50"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Gender
                </label>
                <select
                  value={gender}
                  disabled={!isEditing}
                  onChange={e => setGender(e.target.value as any)}
                  className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white text-slate-800 disabled:opacity-75 disabled:bg-slate-50 font-medium"
                >
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other</option>
                  <option value="prefer_not_to_say">Prefer not to say</option>
                </select>
              </div>
            </div>

            {/* Address, City, State, Pincode */}
            <div className="space-y-3 pt-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Residential Address
                </label>
                <input
                  type="text"
                  placeholder="Street address, apartment or campus hostel details..."
                  value={address}
                  disabled={!isEditing}
                  onChange={e => setAddress(e.target.value)}
                  className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white text-slate-800 disabled:opacity-75 disabled:bg-slate-50"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    City
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Tadepalligudem"
                    value={city}
                    disabled={!isEditing}
                    onChange={e => setCity(e.target.value)}
                    className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white text-slate-800 disabled:opacity-75 disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    State
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Andhra Pradesh"
                    value={state}
                    disabled={!isEditing}
                    onChange={e => setState(e.target.value)}
                    className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white text-slate-800 disabled:opacity-75 disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Pincode
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 534101"
                    value={pincode}
                    disabled={!isEditing}
                    onChange={e => setPincode(e.target.value)}
                    className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white text-slate-800 disabled:opacity-75 disabled:bg-slate-50"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Emergency Contact
                </label>
                <input
                  type="tel"
                  inputMode="numeric"
                  placeholder="9876543210"
                  value={emergencyContact}
                  disabled={!isEditing}
                  onChange={e => setEmergencyContact(sanitizePhoneInput(e.target.value))}
                  onKeyDown={handlePhoneKeyDown}
                  maxLength={10}
                  className={`w-full p-2 rounded-md border text-slate-800 disabled:opacity-75 disabled:bg-slate-50 font-medium ${
                    isEditing && emergencyContact && !emergencyPhoneValidation.isValid
                      ? 'border-red-500 bg-red-50/20 focus:ring-red-500'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white'
                  }`}
                />
                {isEditing && emergencyContact && !emergencyPhoneValidation.isValid && (
                  <p className="text-[11px] text-red-600 mt-1 font-medium">{emergencyPhoneValidation.error || 'Phone number must be exactly 10 digits.'}</p>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Section 2B: Student Face Enrollment & Biometric Consent (real students only) */}
        {isRealStudent && !isSimulatingRole && (
          <StudentFaceEnrollmentPanel
            isRealStudent={isRealStudent}
            isSimulatingRole={isSimulatingRole}
            currentUser={currentUser}
          />
        )}

        {/* Section 3: Role-Specific Academic Information */}
        {isStudent && (
          <div className="bg-white rounded-lg border border-[#E2E8F0] shadow-2xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <GraduationCap className="w-4 h-4 text-[#4F46E5]" />
                <h2 className="text-xs font-bold text-[#0F172A] uppercase tracking-wider">
                  Student Enrollment & Guardian Information
                </h2>
              </div>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Parent / Guardian Full Name
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Ramesh Sharma"
                    value={parentName}
                    disabled={!isEditing}
                    onChange={e => setParentName(e.target.value)}
                    className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white text-slate-800 disabled:opacity-75 disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Parent / Guardian Contact Phone
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    placeholder="9876543210"
                    value={parentPhone}
                    disabled={!isEditing}
                    onChange={e => setParentPhone(sanitizePhoneInput(e.target.value))}
                    onKeyDown={handlePhoneKeyDown}
                    maxLength={10}
                    className={`w-full p-2 rounded-md border text-slate-800 disabled:opacity-75 disabled:bg-slate-50 font-medium ${
                      isEditing && parentPhone && !parentPhoneValidation.isValid
                        ? 'border-red-500 bg-red-50/20 focus:ring-red-500'
                        : 'border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white'
                    }`}
                  />
                  {isEditing && parentPhone && !parentPhoneValidation.isValid && (
                    <p className="text-[11px] text-red-600 mt-1 font-medium">{parentPhoneValidation.error || 'Phone number must be exactly 10 digits.'}</p>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Admission Year
                </label>
                <input
                  type="number"
                  placeholder="e.g. 2022"
                  value={admissionYear}
                  disabled={!isEditing}
                  onChange={e => setAdmissionYear(e.target.value)}
                  className="w-full sm:w-1/2 p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white text-slate-800 disabled:opacity-75 disabled:bg-slate-50"
                />
              </div>

              {/* Locked Student Academic Allocations */}
              <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block mb-2 flex items-center gap-1">
                  <Lock className="w-3 h-3 text-amber-600" /> Controlled Academic Placement (Locked — Governed by Academic Dean & HOD)
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <span className="text-slate-500 block text-[10px] uppercase font-bold">Department</span>
                    <strong className="text-slate-800 text-xs">
                      {currentUser.departmentCode && currentUser.departmentCode !== 'UNASSIGNED'
                        ? `${currentUser.department} (${currentUser.departmentCode})`
                        : 'Unassigned'}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px] uppercase font-bold">Academic Year</span>
                    <strong className="text-slate-800 text-xs">
                      {currentUser.currentAcademicYear ||
                        (currentUser.semester
                          ? `${Math.ceil(currentUser.semester / 2)}${Math.ceil(currentUser.semester / 2) === 1 ? 'st' : Math.ceil(currentUser.semester / 2) === 2 ? 'nd' : Math.ceil(currentUser.semester / 2) === 3 ? 'rd' : 'th'} Year`
                          : 'Unassigned')}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px] uppercase font-bold">Semester</span>
                    <strong className="text-slate-800 text-xs">
                      {currentUser.semester && currentUser.semester > 0
                        ? `Semester ${currentUser.semester}`
                        : 'Unassigned'}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px] uppercase font-bold">Assigned Section</span>
                    <strong className="text-slate-800 text-xs">
                      {currentUser.section
                        ? (currentUser.section.startsWith('Section') ? currentUser.section : `Section ${currentUser.section}`)
                        : 'Unassigned'}
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Section 4: Official Academic Attendance & Statutory Exam Eligibility */}
        {isStudent && (
          <div className="bg-white rounded-lg border border-[#E2E8F0] shadow-2xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarCheck className="w-4 h-4 text-[#4F46E5]" />
                <h2 className="text-xs font-bold text-[#0F172A] uppercase tracking-wider">
                  Academic Attendance & Examination Regulatory Standing
                </h2>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                  totalClasses === 0
                    ? 'bg-slate-100 text-slate-600 border-slate-200'
                    : overallPercentage >= 75
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-red-50 text-red-700 border-red-200'
                }`}>
                  {totalClasses === 0 ? 'No Records Logged' : overallPercentage >= 75 ? 'Exam Eligible (Compliant)' : 'Shortage Alert (<75%)'}
                </span>
              </div>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {/* 4 Attendance Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                  <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Total Classes</span>
                  <p className="text-xl font-bold text-slate-900 mt-1">{totalClasses}</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">Conducted sessions</p>
                </div>

                <div className="p-3.5 rounded-lg bg-emerald-50/50 border border-emerald-200/60">
                  <span className="text-[10px] text-emerald-700 font-bold uppercase tracking-wider block">Present Classes</span>
                  <p className="text-xl font-bold text-emerald-700 mt-1">{totalAttended}</p>
                  <p className="text-[10px] text-emerald-600 mt-0.5">Marked present</p>
                </div>

                <div className="p-3.5 rounded-lg bg-red-50/50 border border-red-200/60">
                  <span className="text-[10px] text-red-700 font-bold uppercase tracking-wider block">Absent Classes</span>
                  <p className="text-xl font-bold text-red-700 mt-1">{totalAbsent}</p>
                  <p className="text-[10px] text-red-600 mt-0.5">Missed lectures</p>
                </div>

                <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                  <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Aggregate %</span>
                  <p className={`text-xl font-bold font-mono mt-1 ${
                    totalClasses === 0 ? 'text-slate-900' : overallPercentage >= 75 ? 'text-emerald-700' : 'text-[#DC2626]'
                  }`}>
                    {totalClasses > 0 ? `${overallPercentage}%` : '0%'}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">Required min: 75%</p>
                </div>
              </div>

              {/* Subject-Wise Attendance Breakdown */}
              <div className="border border-[#E2E8F0] rounded-lg overflow-hidden mt-3">
                <div className="p-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">
                    Subject-Wise Attendance Breakdown ({effectiveAttendance.length} Courses)
                  </span>
                  <span className="text-[10px] text-slate-500">
                    Record for: <strong>{targetName}</strong> ({targetReg})
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 text-[10px] uppercase font-bold text-slate-500 tracking-wider border-b border-slate-200">
                        <th className="py-2 px-3">Course</th>
                        <th className="py-2 px-3">Faculty</th>
                        <th className="py-2 px-3 text-center">Conducted</th>
                        <th className="py-2 px-3 text-center">Attended</th>
                        <th className="py-2 px-3 text-center">Absent</th>
                        <th className="py-2 px-3 text-center">Percentage</th>
                        <th className="py-2 px-3 text-center">Eligibility</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {effectiveAttendance.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-6 text-center text-slate-400">
                            No attendance records have been logged in the database yet.
                          </td>
                        </tr>
                      ) : (
                        effectiveAttendance.map(att => {
                          const isWarning = att.percentage < 75;
                          return (
                            <tr key={att.subjectCode} className="hover:bg-slate-50/50">
                              <td className="py-2.5 px-3">
                                <span className="font-mono font-bold bg-white px-1 py-0.5 rounded border border-slate-200 text-[10px] mr-1.5">
                                  {att.subjectCode}
                                </span>
                                <span className="font-semibold text-slate-900">{att.subjectName}</span>
                              </td>
                              <td className="py-2.5 px-3 text-slate-600">{att.facultyName}</td>
                              <td className="py-2.5 px-3 text-center font-bold text-slate-800">{att.totalClasses}</td>
                              <td className="py-2.5 px-3 text-center font-bold text-emerald-700">{att.attendedClasses}</td>
                              <td className="py-2.5 px-3 text-center font-bold text-red-600">
                                {att.absentClasses !== undefined ? att.absentClasses : Math.max(0, att.totalClasses - att.attendedClasses)}
                              </td>
                              <td className="py-2.5 px-3 text-center font-bold font-mono">
                                <span className={isWarning ? 'text-red-600' : 'text-emerald-700'}>
                                  {att.percentage}%
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-center">
                                <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${
                                  isWarning
                                    ? 'bg-red-50 text-red-700 border border-red-200'
                                    : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                }`}>
                                  {isWarning ? 'Shortage' : 'Compliant'}
                                </span>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Section 5: Faculty / HOD / Admin Professional Details */}
        {(isFacultyOrHod || isAdmin) && (
          <div className="bg-white rounded-lg border border-[#E2E8F0] shadow-2xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-[#4F46E5]" />
                <h2 className="text-xs font-bold text-[#0F172A] uppercase tracking-wider">
                  Academic Credentials & Faculty Office
                </h2>
              </div>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Highest Educational Qualification
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Ph.D. in Computer Science & Engineering"
                    value={qualification}
                    disabled={!isEditing}
                    onChange={e => setQualification(e.target.value)}
                    className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white text-slate-800 disabled:opacity-75 disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Specialization / Research Domain
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Distributed Computing, Machine Learning"
                    value={specialization}
                    disabled={!isEditing}
                    onChange={e => setSpecialization(e.target.value)}
                    className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white text-slate-800 disabled:opacity-75 disabled:bg-slate-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Official Academic Designation
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Associate Professor"
                    value={designation}
                    disabled={!isEditing}
                    onChange={e => setDesignation(e.target.value)}
                    className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white text-slate-800 disabled:opacity-75 disabled:bg-slate-50 font-medium"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Teaching & Research Experience
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 10 Years"
                    value={experience}
                    disabled={!isEditing}
                    onChange={e => setExperience(e.target.value)}
                    className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white text-slate-800 disabled:opacity-75 disabled:bg-slate-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Office / Room / Cabin Number
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Room 304, CS Academic Block"
                    value={officeRoomNumber}
                    disabled={!isEditing}
                    onChange={e => setOfficeRoomNumber(e.target.value)}
                    className="w-full p-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white text-slate-800 disabled:opacity-75 disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Official Intercom / Extension Contact
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    placeholder="9876543210"
                    value={officialContact}
                    disabled={!isEditing}
                    onChange={e => setOfficialContact(sanitizePhoneInput(e.target.value))}
                    onKeyDown={handlePhoneKeyDown}
                    maxLength={10}
                    className={`w-full p-2 rounded-md border text-slate-800 disabled:opacity-75 disabled:bg-slate-50 font-medium ${
                      isEditing && officialContact && !officialPhoneValidation.isValid
                        ? 'border-red-500 bg-red-50/20 focus:ring-red-500'
                        : 'border-[#E2E8F0] bg-[#F8FAFC] focus:bg-white'
                    }`}
                  />
                  {isEditing && officialContact && !officialPhoneValidation.isValid && (
                    <p className="text-[11px] text-red-600 mt-1 font-medium">{officialPhoneValidation.error || 'Phone number must be exactly 10 digits.'}</p>
                  )}
                </div>
              </div>

              {/* Authoritative Academic Assignment & Database Relationship (Requirements 1, 2, 3) */}
              <div className="p-4 bg-slate-50/80 rounded-lg border border-indigo-100 space-y-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-indigo-950 font-bold uppercase tracking-wider flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-[#4F46E5]" />
                    Authoritative Academic Assignment (Department, Semester, Section, Subject)
                  </span>
                  <span className="text-[10px] bg-indigo-100 text-indigo-800 font-semibold px-2 py-0.5 rounded">
                    Database Managed Relationship
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-[11px] text-slate-500 leading-relaxed max-w-xl">
                    Configure your teaching allocations in Firestore. You can select multiple subjects across different semesters and sections (Section A & Section B).
                  </p>
                  <button
                    type="button"
                    onClick={() => setIsSubjectModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold text-white bg-[#1B8B67] hover:bg-[#167557] transition-all shadow-xs cursor-pointer active:scale-95 shrink-0 self-start sm:self-auto"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>Select / Update My Subjects</span>
                  </button>
                </div>

                {/* Display Current Multi-Subject Teaching Allocations */}
                {Array.isArray(currentUser.teachingAssignments) && currentUser.teachingAssignments.length > 0 ? (
                  <div className="p-3 bg-white rounded-lg border border-slate-200 space-y-2">
                    <span className="text-[10px] font-bold text-slate-700 uppercase tracking-wider block">
                      Active Teaching Allocations ({currentUser.teachingAssignments.length})
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {currentUser.teachingAssignments.map((ta, idx) => (
                        <div key={idx} className="p-2.5 rounded-md border border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono font-bold text-slate-900 bg-white px-1.5 py-0.2 rounded border border-slate-200 text-[10px]">
                                {ta.subjectCode}
                              </span>
                              <span className="font-bold text-[#1B8B67] bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200 text-[10px]">
                                {ta.section}
                              </span>
                              <span className="text-[10px] text-slate-500">
                                Sem {ta.semester} • {ta.academicYear}
                              </span>
                            </div>
                            <p className="font-semibold text-slate-800 text-[11px] truncate mt-0.5">
                              {ta.subjectName}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {/* 1. Department */}
                  <div>
                    <label className="block text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                      Department
                    </label>
                    <select
                      value={facultyDeptCode}
                      disabled={!isEditing}
                      onChange={e => {
                        setFacultyDeptCode(e.target.value);
                      }}
                      className="w-full p-2 rounded-md border border-[#E2E8F0] bg-white text-slate-800 disabled:opacity-75 disabled:bg-slate-50 font-semibold text-xs"
                    >
                      {departments.length === 0 ? (
                        <option value="EEE">EEE - Electrical & Electronics Engineering</option>
                      ) : (
                        departments.map(d => (
                          <option key={d.id || d.code} value={d.code}>
                            {d.code} - {d.name}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  {/* 2. Semester Only (Requirement 2): Ask for semester only, automatically derive academic year */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                        Assigned Semester *
                      </label>
                      <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-100">
                        {derivedYear.yearLabel} (Derived)
                      </span>
                    </div>
                    <select
                      value={assignedSemester}
                      disabled={!isEditing}
                      onChange={e => setAssignedSemester(Number(e.target.value))}
                      className="w-full p-2 rounded-md border border-[#E2E8F0] bg-white text-slate-800 disabled:opacity-75 disabled:bg-slate-50 font-semibold text-xs"
                    >
                      <option value={1}>Semester 1</option>
                      <option value={2}>Semester 2</option>
                      <option value={3}>Semester 3</option>
                      <option value={4}>Semester 4</option>
                      <option value={5}>Semester 5</option>
                      <option value={6}>Semester 6</option>
                      <option value={7}>Semester 7</option>
                      <option value={8}>Semester 8</option>
                    </select>
                  </div>

                  {/* 3. Section: Restrict strictly to Section A and Section B (Requirement 3) */}
                  <div>
                    <label className="block text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                      Assigned Section *
                    </label>
                    <select
                      value={assignedSection}
                      disabled={!isEditing}
                      onChange={e => setAssignedSection(e.target.value)}
                      className="w-full p-2 rounded-md border border-[#E2E8F0] bg-white text-slate-800 disabled:opacity-75 disabled:bg-slate-50 font-semibold text-xs"
                    >
                      {ACADEMIC_SECTIONS.map(sec => {
                        const label = formatAcademicSectionLabel(sec);
                        return <option key={sec} value={label}>{label}</option>;
                      })}
                    </select>
                  </div>
                </div>

                {/* 4. Subject Code-Based Course Selection (Requirement 1) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="block text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                      Subject Code Course Assignment *
                    </label>
                    <span className="text-[10px] text-slate-500 font-medium">
                      Department: <strong>{facultyDeptCode}</strong> • Semester: <strong>{assignedSemester}</strong> ({derivedYear.yearLabel})
                    </span>
                  </div>

                  {isEditing ? (
                    <div className="space-y-2">
                      <div className="relative">
                        <input
                          type="text"
                          placeholder="e.g. EE301"
                          value={subjectCodeInput}
                          onChange={e => setSubjectCodeInput(e.target.value.toUpperCase().replace(/\s+/g, ''))}
                          className={`w-full p-2.5 text-xs font-mono font-bold uppercase rounded-md border bg-white text-slate-900 transition-colors ${
                            subjectLookupResult.status === 'valid'
                              ? 'border-emerald-500 ring-1 ring-emerald-500/20'
                              : subjectLookupResult.error
                              ? 'border-red-500 ring-1 ring-red-500/20'
                              : 'border-slate-300 focus:border-indigo-500'
                          }`}
                        />
                        {subjectLookupResult.status === 'valid' && (
                          <span className="absolute right-3 top-2.5 text-emerald-600 flex items-center gap-1 text-[11px] font-bold">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                            Valid Subject
                          </span>
                        )}
                      </div>

                      {/* Clear Validation Error Feedback */}
                      {subjectLookupResult.error && (
                        <div className="p-2.5 bg-red-50 border border-red-200 rounded-md text-red-800 text-[11px] flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                          <div>
                            <p className="font-semibold">{subjectLookupResult.error}</p>
                          </div>
                        </div>
                      )}

                      {/* Quick Available Suggestions in Teacher's Department and Selected Semester */}
                      {eligibleDepartmentSubjects.length > 0 && (
                        <div className="p-2.5 bg-indigo-50/60 rounded-md border border-indigo-100">
                          <p className="text-[10px] font-bold text-indigo-950 mb-1.5 flex items-center gap-1">
                            <BookOpen className="w-3.5 h-3.5 text-[#4F46E5]" />
                            Eligible {facultyDeptCode} Semester {assignedSemester} Subjects in Database:
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {eligibleDepartmentSubjects.map(sub => (
                              <button
                                key={sub.id}
                                type="button"
                                onClick={() => setSubjectCodeInput(sub.code)}
                                className={`text-[11px] px-2.5 py-1 rounded-md border font-medium cursor-pointer transition-colors ${
                                  subjectCodeInput.trim().toUpperCase() === sub.code.toUpperCase()
                                    ? 'bg-indigo-600 text-white border-indigo-600 font-bold shadow-2xs'
                                    : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50 hover:border-indigo-200'
                                }`}
                              >
                                <strong className="font-mono">{sub.code}</strong>: {sub.name}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : null}

                  {/* 5. Verified Subject Details Card (Rendered when matching subject found) */}
                  {subjectLookupResult.subject ? (
                    <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50/50 space-y-2.5">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold bg-white text-emerald-950 text-xs px-2.5 py-0.5 rounded border border-emerald-200 shadow-2xs">
                            {subjectLookupResult.subject.code}
                          </span>
                          <h4 className="text-xs font-bold text-slate-900">
                            {subjectLookupResult.subject.name}
                          </h4>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-white text-slate-700 border border-slate-200 capitalize">
                            {subjectLookupResult.subject.type || 'theory'}
                          </span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200">
                            {subjectLookupResult.subject.credits || 4} Credits
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-emerald-200/60 text-[11px]">
                        <div>
                          <span className="text-slate-500 block text-[10px] font-medium">Department</span>
                          <strong className="text-slate-800">
                            {subjectLookupResult.subject.departmentCode || facultyDeptCode}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 block text-[10px] font-medium">Academic Term</span>
                          <strong className="text-slate-800">
                            Semester {subjectLookupResult.subject.semester || assignedSemester} ({derivedYear.yearLabel})
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 block text-[10px] font-medium">Assigned Section</span>
                          <strong className="text-slate-800">{assignedSection}</strong>
                        </div>
                        <div>
                          <span className="text-slate-500 block text-[10px] font-medium">Database Status</span>
                          <strong className="text-emerald-700">✓ Verified Course</strong>
                        </div>
                      </div>
                    </div>
                  ) : !isEditing && (
                    <div className="p-4 rounded-lg border border-slate-200 bg-white text-center text-slate-400 text-xs font-medium">
                      No course subject assigned yet. Click "Edit Profile" to enter your subject code.
                    </div>
                  )}
                </div>

                {/* 6. Active Live Relationship Badge */}
                <div className="p-2.5 bg-white rounded border border-slate-200 text-[11px] text-slate-700 flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-500">Active Live Relationship:</span>
                    <strong className="text-[#0F172A]">
                      Faculty ({currentUser.name}) → {facultyDeptCode} → {
                        subjectLookupResult.subject
                          ? `${subjectLookupResult.subject.code} (${subjectLookupResult.subject.name})`
                          : (currentUser.assignedSubjectCode ? `${currentUser.assignedSubjectCode} (${currentUser.assignedSubjectName || ''})` : 'None Assigned')
                      } → Semester {assignedSemester} ({derivedYear.yearLabel}) → {assignedSection}
                    </strong>
                  </div>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">
                    Active in Marks & Timetable
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Action Buttons in Edit Mode */}
        {isEditing && (
          <div className="flex items-center justify-end gap-3 p-4 bg-white rounded-lg border border-[#E2E8F0] shadow-xs">
            <button
              type="button"
              onClick={handleCancel}
              disabled={isSaving}
              className="px-4 py-2 rounded-md text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving || !isFormPhoneValid}
              title={!isFormPhoneValid ? 'Phone number must be exactly 10 digits.' : undefined}
              className="flex items-center gap-1.5 px-5 py-2 rounded-md text-xs font-semibold text-white bg-[#0F172A] hover:bg-slate-800 transition-all cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Save className="w-4 h-4 text-emerald-400" />
              {isSaving ? 'Saving to Database...' : 'Save Profile Changes'}
            </button>
          </div>
        )}
      </form>
      </>
      )}

      {/* Faculty Teaching Subject & Classroom Selection Modal */}
      <FacultySubjectSelectionModal
        isOpen={isSubjectModalOpen}
        onClose={() => setIsSubjectModalOpen(false)}
      />
    </div>
  );
};
