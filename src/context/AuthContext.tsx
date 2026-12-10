import React, { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  signOut,
  onAuthStateChanged,
  User as FirebaseUser
} from 'firebase/auth';
import { auth, db, sanitizeForFirestore, testConnection } from '../lib/firebase';
import { doc, onSnapshot, setDoc, serverTimestamp } from 'firebase/firestore';
import { UserProfile, UserRole } from '../types';
import {
  fetchUserDocWithRetry,
  getUserByExactEmailStrict,
  getUserByExactEmail,
  getUserById,
  createOrUpdateAdminProfile,
  updateUserProfile,
  saveUser,
  subscribeUsers
} from '../services/firestore';
import {
  getStudentByExactEmail,
  getStudentByExactEmailStrict,
  createOrUpdateStudentProfile,
  updateStudentProfile
} from '../services/firestore/students';
import {
  normalizeEmail,
  isExactNitAndhraStudentDomain,
  isAttemptedStudentDomain,
  isAuthorizedDevAdminIdentity
} from '../lib/authHelpers';
import { validatePhoneNumber } from '../lib/phoneValidation';
import {
  clearProfileCompletedBackupFlag,
  evaluateStudentProfileCompletion,
  readProfileCompletedBackupFlag,
  writeProfileCompletedBackupFlag
} from '../lib/profileCompletion';
import {
  isAdminSimulationAllowed,
  normalizeValidUserRole,
  resolveEffectiveRole
} from '../lib/roleResolution';

export type AuthState =
  | 'INITIAL_LOADING'
  | 'UNAUTHENTICATED'
  | 'SIGNING_IN'
  | 'VERIFYING_PROFILE'
  | 'AUTHORIZED'
  | 'ACCESS_DENIED';

export interface AuthErrorDetails {
  title: string;
  message: string;
  code:
    | 'UNAUTHORIZED_ACCOUNT'
    | 'MISSING_STUDENT_PROFILE'
    | 'INVALID_STUDENT_DOMAIN'
    | 'ACCOUNT_DISABLED'
    | 'PROFILE_INCOMPLETE'
    | 'AUTH_ERROR'
    | 'INVALID_CREDENTIALS'
    | 'EMAIL_ALREADY_IN_USE'
    | 'INVALID_PHONE'
    | 'NETWORK_ERROR'
    | 'SESSION_EXPIRED'
    | 'BACKEND_ERROR';
  operation?: 'authentication' | 'profile_creation' | 'database_access' | 'dashboard_loading';
  email?: string;
  retryAction?: () => void;
}

interface AuthContextType {
  // Auth state
  authState: AuthState;
  authError: AuthErrorDetails | null;
  firebaseUser: FirebaseUser | null;
  currentUser: UserProfile;
  actualRole: UserRole | null;
  effectiveRole: UserRole | null;
  currentRole: UserRole;
  isSimulatingRole: boolean;
  isDevRoleSwitcherActive: boolean;
  allUsers: UserProfile[];

  // Actions
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (details: {
    email: string;
    password: string;
    name: string;
    role: UserRole;
    phone: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  setRole: (role: UserRole) => void;
  returnToAdmin: () => void;
  clearAuthError: () => void;
  updateCurrentUserProfile: (updatedData: Partial<UserProfile>) => Promise<void>;
  simulateIdentityVerification: (email: string, uid?: string, displayName?: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authState, setAuthState] = useState<AuthState>('INITIAL_LOADING');
  const [authError, setAuthError] = useState<AuthErrorDetails | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);

  // Authoritative verified database profile
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  // Authoritative database role
  const [actualRole, setActualRole] = useState<UserRole | null>(null);
  // Optional Admin-only preview role simulation (strictly ignored when actualRole !== 'admin')
  const [simulatedRole, setSimulatedRole] = useState<UserRole | null>(null);

  // Authoritative Admin Profile cache for Admin preview restoration
  const originalAdminProfileRef = useRef<UserProfile | null>(null);
  // Sequence and UID guards against concurrent auth state races
  const activeAuthSeqRef = useRef<number>(0);
  const lastResolvedUidRef = useRef<string | null>(null);

  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);

  // Session storage keys
  const SESSION_STORAGE_KEY = 'academiccore_session_identity';
  const SIMULATION_STORAGE_KEYS = ['academiccore_simulated_role', 'simulatedRole'];

  const clearSimulationStorage = useCallback(() => {
    for (const key of SIMULATION_STORAGE_KEYS) {
      try {
        localStorage.removeItem(key);
      } catch (_) {}
      try {
        sessionStorage.removeItem(key);
      } catch (_) {}
    }
  }, []);

  // Strict fail-closed derivation: non-admins ALWAYS resolve to actualRole (never 'admin')
  const effectiveRole = resolveEffectiveRole(actualRole, simulatedRole);
  const currentRole: UserRole = effectiveRole || 'student';

  // Real-time listener for current user's authoritative profile record
  useEffect(() => {
    if (authState !== 'AUTHORIZED' || !firebaseUser) {
      return;
    }

    const targetDocId = firebaseUser.uid || currentUser?.id;
    if (!targetDocId) return;

    let unsub: (() => void) | null = null;
    try {
      const userRef = doc(db, 'users', targetDocId);
      unsub = onSnapshot(
        userRef,
        (snap) => {
          if (snap.exists()) {
            const data = snap.data() as Record<string, any>;
            setCurrentUser((prev) => {
              const base = (prev ? { ...prev, ...data } : { id: snap.id, ...data }) as UserProfile;
              const enforcedRole: UserRole =
                actualRole === 'student' || isExactNitAndhraStudentDomain(base.email || '')
                  ? 'student'
                  : actualRole || normalizeValidUserRole(base.role) || 'student';
              const safeBase = { ...base, role: enforcedRole };
              if (safeBase.role === 'student') {
                const evalRes = evaluateStudentProfileCompletion(safeBase as any, {
                  localBackupCompleted: readProfileCompletedBackupFlag(targetDocId)
                });
                return {
                  ...safeBase,
                  id: targetDocId,
                  role: 'student',
                  departmentCode: evalRes.normalized.departmentCode,
                  department: evalRes.normalized.department,
                  semester: evalRes.normalized.semester,
                  section: evalRes.normalized.section,
                  phone: evalRes.normalized.phone,
                  isProfileComplete: evalRes.isComplete,
                  profileCompleted: evalRes.isComplete
                };
              }
              const completeFlag = Boolean(
                data.profileCompleted === true ||
                data.isProfileComplete === true ||
                prev?.isProfileComplete === true
              );
              return {
                ...safeBase,
                id: targetDocId,
                isProfileComplete: completeFlag,
                profileCompleted: completeFlag
              };
            });
          }
        },
        (err) => {
          console.warn('[AuthContext] Profile sync notice:', err.message);
        }
      );
    } catch (err) {
      console.warn('[AuthContext] Listener error:', err);
    }

    return () => {
      if (unsub) {
        try {
          unsub();
        } catch (_) {}
      }
    };
  }, [authState, firebaseUser?.uid, actualRole]);

  /**
   * Core Identity Verification and Role Resolution Pipeline
   */
  const verifyIdentityAndResolveProfile = useCallback(
    async (credentials: {
      email: string;
      uid?: string;
      displayName?: string;
      photoURL?: string;
    }) => {
      const authAttemptSeq = ++activeAuthSeqRef.current;
      setAuthState('VERIFYING_PROFILE');
      setAuthError(null);

      const normEmail = normalizeEmail(credentials.email);
      const normUid = credentials.uid || '';
      const identityKey = normUid || normEmail;

      // Reset any prior session/simulation state whenever switching accounts or re-verifying
      if (lastResolvedUidRef.current !== identityKey) {
        lastResolvedUidRef.current = identityKey || null;
        originalAdminProfileRef.current = null;
        setSimulatedRole(null);
        setActualRole(null);
        setCurrentUser(null);
        clearSimulationStorage();
      }

      if (!normEmail && !normUid) {
        if (activeAuthSeqRef.current !== authAttemptSeq) return;
        originalAdminProfileRef.current = null;
        setSimulatedRole(null);
        setActualRole(null);
        setCurrentUser(null);
        setAuthError({
          title: 'Authentication Failed',
          message: 'Unable to retrieve verified account credentials from Google.',
          code: 'AUTH_ERROR'
        });
        setAuthState('ACCESS_DENIED');
        return;
      }

      try {
        // -------------------------------------------------------------
        // STEP 1: Check Authorized Development Admin (Non-Student)
        // -------------------------------------------------------------
        if (isAuthorizedDevAdminIdentity(normEmail, normUid) && !isAttemptedStudentDomain(normEmail)) {
          const adminProfile = await createOrUpdateAdminProfile(
            normUid || 'u-admin-1',
            normEmail || 'pkr02042006@gmail.com',
            credentials.displayName,
            credentials.photoURL
          );

          if (activeAuthSeqRef.current !== authAttemptSeq) return;

          // Admin profile is always marked complete
          adminProfile.isProfileComplete = true;

          // Save verified session for page reload persistence
          try {
            sessionStorage.setItem(
              SESSION_STORAGE_KEY,
              JSON.stringify({
                email: normEmail,
                uid: normUid || 'u-admin-1',
                displayName: adminProfile.name,
                photoURL: adminProfile.avatar
              })
            );
          } catch (_) {}

          setSimulatedRole(null);
          setActualRole('admin');
          originalAdminProfileRef.current = adminProfile;
          setCurrentUser(adminProfile);
          setAuthState('AUTHORIZED');
          setAuthError(null);
          return;
        }

        // -------------------------------------------------------------
        // STEP 2: Check Student Domain & Student Profile
        // -------------------------------------------------------------
        if (isAttemptedStudentDomain(normEmail)) {
          // Check exact domain
          if (!isExactNitAndhraStudentDomain(normEmail)) {
            setAuthError({
              title: 'Invalid Student Domain',
              message: 'Please sign in using your official NIT Andhra Pradesh student account.',
              code: 'INVALID_STUDENT_DOMAIN',
              email: normEmail
            });
            setAuthState('ACCESS_DENIED');
            return;
          }

          // Exact domain valid (@student.nitandhra.ac.in). Fetch users/{uid} with retry first.
          const [uidUserFetch, studentRecord] = await Promise.all([
            normUid ? fetchUserDocWithRetry(normUid) : Promise.resolve({ exists: false, id: '', data: null }),
            getStudentByExactEmailStrict(normEmail, normUid)
          ]);

          let existingUser: (UserProfile & Record<string, any>) | null = uidUserFetch.data;
          if (!uidUserFetch.exists) {
            existingUser = await getUserByExactEmailStrict(normEmail);
          }

          // Automatic Student Provisioning:
          // ONLY provision when users/{uid} genuinely does NOT exist AND no email/student record exists.
          let isNewlyProvisioned = false;
          if (!uidUserFetch.exists && !existingUser && !studentRecord) {
            isNewlyProvisioned = true;
            const provisioned = await createOrUpdateStudentProfile(
              normUid || `stu-${normEmail.split('@')[0]}`,
              normEmail,
              credentials.displayName,
              credentials.photoURL,
              false // isProfileComplete: false
            );
            existingUser = provisioned.user;
          }

          // Check if disabled
          const status = existingUser?.status || studentRecord?.status || 'active';
          if (status === 'inactive') {
            setAuthError({
              title: 'Account Disabled',
              message: 'Your AcademicCore account is currently disabled. Please contact the college administrator.',
              code: 'ACCOUNT_DISABLED',
              email: normEmail
            });
            setAuthState('ACCESS_DENIED');
            return;
          }

          const canonicalUid = normUid || existingUser?.id || studentRecord?.userId || studentRecord?.id || `stu-${normEmail.split('@')[0]}`;
          const localBackupCompleted = readProfileCompletedBackupFlag(canonicalUid);
          const completionEval = evaluateStudentProfileCompletion(existingUser as any, {
            fallbackStudent: studentRecord as any,
            localBackupCompleted,
            isNewlyProvisioned
          });

          const emailPrefix = normEmail.split('@')[0] || 'student';
          const rollNum = studentRecord?.rollNumber || studentRecord?.registrationNumber || existingUser?.regId || emailPrefix.toUpperCase();
          const deptCode = completionEval.normalized.departmentCode;
          const deptName = completionEval.normalized.department;
          const sem = completionEval.normalized.semester;
          const sec = completionEval.normalized.section;
          const resolvedPhone = completionEval.normalized.phone;

          const hasAssignedDept = Boolean(deptCode && deptCode !== 'UNASSIGNED');
          const hasAcademicPlacement = hasAssignedDept && sem > 0 && Boolean(sec);
          const isProfileComplete = completionEval.isComplete;

          // Backfill `{ profileCompleted: true }` cleanly if core academic fields already exist on doc
          if (completionEval.shouldPersistFlag && canonicalUid) {
            try {
              await setDoc(
                doc(db, 'users', canonicalUid),
                sanitizeForFirestore({
                  departmentCode: deptCode,
                  department: deptName,
                  semester: sem,
                  section: sec,
                  phone: resolvedPhone,
                  profileCompleted: true,
                  isProfileComplete: true,
                  updatedAt: serverTimestamp()
                }),
                { merge: true }
              );
            } catch (backfillErr) {
              console.warn('[AuthContext] Automatic profileCompleted backfill notice:', backfillErr);
            }
          }

          const resolvedStudentProfile: UserProfile = {
            ...(existingUser || {}),
            id: canonicalUid,
            name: studentRecord?.name || existingUser?.name || credentials.displayName || `NIT Andhra Student (${rollNum})`,
            email: normEmail,
            role: 'student',
            department: deptName,
            departmentCode: deptCode,
            phone: resolvedPhone,
            dateOfBirth: existingUser?.dateOfBirth || '',
            address: existingUser?.address || '',
            parentName: existingUser?.parentName || existingUser?.guardianName || '',
            guardianName: existingUser?.guardianName || existingUser?.parentName || '',
            parentPhone: existingUser?.parentPhone || existingUser?.guardianContact || '',
            guardianContact: existingUser?.guardianContact || existingUser?.parentPhone || '',
            admissionYear: existingUser?.admissionYear || studentRecord?.admissionYear || new Date().getFullYear(),
            regId: rollNum,
            designation: hasAcademicPlacement ? `B.Tech ${deptCode} - Semester ${sem}` : 'Undergraduate Student (Unassigned)',
            semester: sem,
            section: sec,
            joiningYear: String(studentRecord?.admissionYear || existingUser?.joiningYear || new Date().getFullYear()),
            status: 'active',
            isProfileComplete: Boolean(isProfileComplete),
            profileCompleted: Boolean(isProfileComplete),
            avatar:
              credentials.photoURL ||
              existingUser?.avatar ||
              'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=150&auto=format&fit=crop&q=80'
          };

          // Ensure legacy email-only student profile is also linked to users/{uid} when missing
          if (!uidUserFetch.exists && existingUser && normUid && existingUser.id !== normUid) {
            try {
              await setDoc(
                doc(db, 'users', normUid),
                sanitizeForFirestore({
                  ...resolvedStudentProfile,
                  id: normUid,
                  uid: normUid,
                  updatedAt: serverTimestamp()
                }),
                { merge: true }
              );
            } catch (_) {}
          }

          if (isProfileComplete) {
            writeProfileCompletedBackupFlag(canonicalUid, true);
          }

          // Save verified session for page reload persistence
          try {
            sessionStorage.setItem(
              SESSION_STORAGE_KEY,
              JSON.stringify({
                email: normEmail,
                uid: resolvedStudentProfile.id,
                displayName: resolvedStudentProfile.name,
                photoURL: resolvedStudentProfile.avatar
              })
            );
          } catch (_) {}

          if (activeAuthSeqRef.current !== authAttemptSeq) return;
          originalAdminProfileRef.current = null;
          setSimulatedRole(null);
          clearSimulationStorage();
          setActualRole('student');
          setCurrentUser(resolvedStudentProfile);
          setAuthState('AUTHORIZED');
          setAuthError(null);
          return;
        }

        // -------------------------------------------------------------
        // STEP 3: Check Other Authorized Roles (Associate Dean, HOD, Faculty, Lab Assistant, Caretaker, Security Guard)
        // -------------------------------------------------------------
        const staffUidFetch = normUid
          ? await fetchUserDocWithRetry(normUid)
          : { exists: false, id: '', data: null };
        let existingStaffUser = staffUidFetch.data;
        if (!staffUidFetch.exists) {
          existingStaffUser = await getUserByExactEmailStrict(normEmail);
        }

        // If institutional faculty domain or designated staff email, auto-provision if not in DB
        if (!existingStaffUser && (normEmail.includes('dean') || normEmail.includes('welfare') || normEmail.includes('guard') || normEmail.includes('security') || normEmail.includes('caretaker') || normEmail.includes('faculty') || normEmail.includes('prof') || normEmail.includes('lab') || normEmail.endsWith('@nitandhra.ac.in'))) {
          const emailParts = normEmail.split('@')[0];
          const isSecurityGuardEmail = normEmail.includes('guard') || normEmail.includes('security');
          const isCaretakerEmail = !isSecurityGuardEmail && normEmail.includes('caretaker');
          const isAssociateDeanEmail = !isSecurityGuardEmail && !isCaretakerEmail && (normEmail.includes('dean') || normEmail.includes('welfare'));
          const isLabAssistant = !isSecurityGuardEmail && !isCaretakerEmail && !isAssociateDeanEmail && (normEmail.includes('lab') || normEmail.includes('technician') || normEmail.includes('assistant'));
          const isHod = !isSecurityGuardEmail && !isCaretakerEmail && !isAssociateDeanEmail && normEmail.includes('hod');
          const determinedRole: UserRole = isSecurityGuardEmail
            ? 'security_guard'
            : isCaretakerEmail
            ? 'caretaker'
            : isAssociateDeanEmail
            ? 'associate_dean'
            : isLabAssistant
            ? 'lab_assistant'
            : isHod
            ? 'hod'
            : 'faculty';
          const facEmpId = `${isSecurityGuardEmail ? 'SEC' : isCaretakerEmail ? 'CTK' : isAssociateDeanEmail ? 'DEAN' : isLabAssistant ? 'LAB' : 'FAC'}-${emailParts.slice(-4).toUpperCase()}`;
          const newStaff: UserProfile = {
            id: normUid || `staff-${emailParts}`,
            name:
              credentials.displayName ||
              (isSecurityGuardEmail
                ? `Security ${emailParts}`
                : isCaretakerEmail
                ? `Caretaker ${emailParts}`
                : isAssociateDeanEmail
                ? `Assoc. Dean ${emailParts}`
                : isLabAssistant
                ? `Lab Asst. ${emailParts}`
                : `Prof. ${emailParts}`),
            email: normEmail,
            role: determinedRole,
            department: isSecurityGuardEmail
              ? 'Campus Security'
              : isCaretakerEmail
              ? 'Hostel Affairs'
              : isAssociateDeanEmail
              ? 'Student Welfare'
              : 'Unassigned Department',
            departmentCode: isSecurityGuardEmail
              ? 'SECURITY'
              : isCaretakerEmail
              ? 'HOSTEL'
              : isAssociateDeanEmail
              ? 'WELFARE'
              : 'UNASSIGNED',
            regId: facEmpId,
            designation: isSecurityGuardEmail
              ? 'Main Gate Security Guard'
              : isCaretakerEmail
              ? 'Hostel Caretaker'
              : isAssociateDeanEmail
              ? 'Associate Dean (Student Welfare)'
              : isLabAssistant
              ? 'Technical Lab Assistant'
              : isHod
              ? 'Head of Department'
              : 'Faculty Member',
            phone: '',
            joiningYear: String(new Date().getFullYear()),
            status: 'active',
            isProfileComplete: false,
            hasCompletedSubjectOnboarding: isCaretakerEmail || isSecurityGuardEmail || isAssociateDeanEmail,
            assignedSubjectIds: [],
            assignedSubjectNames: [],
            avatar: credentials.photoURL || ''
          };
          try {
            await updateUserProfile(newStaff.id, newStaff);
            existingStaffUser = newStaff;
          } catch (e) {
            console.warn('Auto staff provisioning notice:', e);
            existingStaffUser = newStaff;
          }
        }

        if (existingStaffUser) {
          if (existingStaffUser.status === 'inactive') {
            setAuthError({
              title: 'Account Disabled',
              message: 'Your AcademicCore account is currently disabled. Please contact the college administrator.',
              code: 'ACCOUNT_DISABLED',
              email: normEmail
            });
            setAuthState('ACCESS_DENIED');
            return;
          }

          let staffDeptCode = existingStaffUser.departmentCode || '';
          if ((!staffDeptCode || staffDeptCode === 'UNASSIGNED') && existingStaffUser.regId) {
            const match = existingStaffUser.regId.match(/USN-([A-Za-z0-9]+)-/i);
            if (match && match[1]) {
              staffDeptCode = match[1].toUpperCase();
            }
          }
          const hasStaffDept = Boolean(staffDeptCode && staffDeptCode !== 'UNASSIGNED');
          const isCaretakerUser = existingStaffUser.role === 'caretaker';
          const isSecurityGuardUser = existingStaffUser.role === 'security_guard';
          const isAssociateDeanUser = existingStaffUser.role === 'associate_dean';
          const isFacultyOrLab = existingStaffUser.role === 'faculty' || existingStaffUser.role === 'lab_assistant';
          const isHod = existingStaffUser.role === 'hod';

          const hasSubjectOnboarding = isFacultyOrLab
            ? Boolean(existingStaffUser.hasCompletedSubjectOnboarding)
            : true;

          const hasStaffRequiredFields = (isCaretakerUser || isSecurityGuardUser || isAssociateDeanUser)
            ? Boolean(existingStaffUser.phone)
            : isHod
            ? hasStaffDept
            : (
                hasStaffDept &&
                Boolean(existingStaffUser.phone) &&
                Boolean(existingStaffUser.qualification) &&
                Boolean(existingStaffUser.specialization) &&
                Boolean(existingStaffUser.officeRoomNumber)
              );

          const isStaffProfileComplete = Boolean(
            (
              existingStaffUser.profileCompleted === true ||
              existingStaffUser.isProfileComplete ||
              (isHod && hasStaffDept) ||
              ((isCaretakerUser || isSecurityGuardUser || isAssociateDeanUser) && Boolean(existingStaffUser.phone))
            ) &&
            hasStaffRequiredFields &&
            hasSubjectOnboarding
          );

          const rawAssigned = existingStaffUser.assignedSubjectIds || (existingStaffUser.assignedSubjectId ? [existingStaffUser.assignedSubjectId] : []);
          const rawAssignedNames = existingStaffUser.assignedSubjectNames || (existingStaffUser.assignedSubjectName ? [existingStaffUser.assignedSubjectName] : []);

          const staffProfileWithStatus: UserProfile = {
            ...existingStaffUser,
            department: isSecurityGuardUser
              ? (existingStaffUser.department && existingStaffUser.department !== 'Unassigned Department'
                  ? existingStaffUser.department
                  : 'Campus Security')
              : isCaretakerUser
              ? (existingStaffUser.department && existingStaffUser.department !== 'Unassigned Department'
                  ? existingStaffUser.department
                  : 'Hostel Affairs')
              : isAssociateDeanUser
              ? (existingStaffUser.department && existingStaffUser.department !== 'Unassigned Department'
                  ? existingStaffUser.department
                  : 'Student Welfare')
              : hasStaffDept
              ? (existingStaffUser.department && existingStaffUser.department !== 'Unassigned Department'
                  ? existingStaffUser.department
                  : (staffDeptCode === 'EEE' ? 'Electrical & Electronics Engineering' : `${staffDeptCode} Department`))
              : 'Unassigned Department',
            departmentCode: isSecurityGuardUser
              ? (existingStaffUser.departmentCode && existingStaffUser.departmentCode !== 'UNASSIGNED'
                  ? existingStaffUser.departmentCode
                  : 'SECURITY')
              : isCaretakerUser
              ? (existingStaffUser.departmentCode && existingStaffUser.departmentCode !== 'UNASSIGNED'
                  ? existingStaffUser.departmentCode
                  : 'HOSTEL')
              : isAssociateDeanUser
              ? (existingStaffUser.departmentCode && existingStaffUser.departmentCode !== 'UNASSIGNED'
                  ? existingStaffUser.departmentCode
                  : 'WELFARE')
              : hasStaffDept ? staffDeptCode : 'UNASSIGNED',
            assignedSubjectIds: rawAssigned,
            assignedSubjectNames: rawAssignedNames,
            hasCompletedSubjectOnboarding: hasSubjectOnboarding,
            isProfileComplete: Boolean(isStaffProfileComplete),
            profileCompleted: Boolean(isStaffProfileComplete)
          };

          if (isStaffProfileComplete && staffProfileWithStatus.id) {
            writeProfileCompletedBackupFlag(staffProfileWithStatus.id, true);
          }

          // Save verified session for page reload persistence
          try {
            sessionStorage.setItem(
              SESSION_STORAGE_KEY,
              JSON.stringify({
                email: normEmail,
                uid: staffProfileWithStatus.id,
                displayName: staffProfileWithStatus.name,
                photoURL: staffProfileWithStatus.avatar
              })
            );
          } catch (_) {}

          if (activeAuthSeqRef.current !== authAttemptSeq) return;
          const verifiedStaffRole = normalizeValidUserRole(staffProfileWithStatus.role);
          if (!verifiedStaffRole) {
            originalAdminProfileRef.current = null;
            setSimulatedRole(null);
            setActualRole(null);
            setCurrentUser(null);
            setAuthError({
              title: 'Invalid Account Role',
              message: 'Your institutional role could not be verified. Please contact the administrator.',
              code: 'UNAUTHORIZED_ACCOUNT',
              email: normEmail
            });
            setAuthState('ACCESS_DENIED');
            return;
          }

          clearSimulationStorage();
          setSimulatedRole(null);
          setActualRole(verifiedStaffRole);
          if (verifiedStaffRole === 'admin') {
            originalAdminProfileRef.current = { ...staffProfileWithStatus, role: 'admin' };
          } else {
            originalAdminProfileRef.current = null;
          }
          setCurrentUser({ ...staffProfileWithStatus, role: verifiedStaffRole });
          setAuthState('AUTHORIZED');
          setAuthError(null);
          return;
        }

        // -------------------------------------------------------------
        // STEP 4: Non-authorized account
        // -------------------------------------------------------------
        setAuthError({
          title: 'Access Denied',
          message: 'Your Google account is not authorized to access AcademicCore.',
          code: 'UNAUTHORIZED_ACCOUNT',
          email: normEmail
        });
        setAuthState('ACCESS_DENIED');
      } catch (err) {
        console.error('Identity verification pipeline exception:', err);
        setAuthError({
          title: 'Verification Error',
          message: 'We could not verify your AcademicCore profile right now. Please try again.',
          code: 'BACKEND_ERROR',
          email: normEmail
        });
        setAuthState('ACCESS_DENIED');
      }
    },
    [clearSimulationStorage]
  );

  // Listen to Firebase Auth state on mount and session restore across refresh
  useEffect(() => {
    let isMounted = true;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!isMounted) return;

      if (user) {
        if (lastResolvedUidRef.current && lastResolvedUidRef.current !== user.uid) {
          originalAdminProfileRef.current = null;
          setSimulatedRole(null);
          setActualRole(null);
          setCurrentUser(null);
          clearSimulationStorage();
        }
        setFirebaseUser(user);
        await verifyIdentityAndResolveProfile({
          email: user.email || '',
          uid: user.uid,
          displayName: user.displayName || '',
          photoURL: user.photoURL || ''
        });
      } else {
        // Session restore on browser refresh (dev quick-launch only when no Firebase user is signed in)
        let savedSession: any = null;
        try {
          const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
          if (raw) savedSession = JSON.parse(raw);
        } catch (_) {}

        if (import.meta.env.DEV && savedSession && (savedSession.email || savedSession.uid)) {
          // Re-fetch profile from database to ensure fresh authoritative permissions
          await verifyIdentityAndResolveProfile({
            email: savedSession.email || '',
            uid: savedSession.uid || '',
            displayName: savedSession.displayName || '',
            photoURL: savedSession.photoURL || ''
          });
        } else {
          try {
            sessionStorage.removeItem(SESSION_STORAGE_KEY);
          } catch (_) {}
          clearSimulationStorage();
          lastResolvedUidRef.current = null;
          originalAdminProfileRef.current = null;
          setSimulatedRole(null);
          setFirebaseUser(null);
          setCurrentUser(null);
          setActualRole(null);
          setAuthState('UNAUTHENTICATED');
        }
      }
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [verifyIdentityAndResolveProfile, clearSimulationStorage]);

  /**
   * Google Sign-In with Popup and Diagnostic Error Handling
   */
  const signInWithGoogle = useCallback(async () => {
    setAuthState('SIGNING_IN');
    setAuthError(null);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const result = await signInWithPopup(auth, provider);
      const user = result.user;
      setFirebaseUser(user);

      await verifyIdentityAndResolveProfile({
        email: user.email || '',
        uid: user.uid,
        displayName: user.displayName || '',
        photoURL: user.photoURL || ''
      });
    } catch (error: any) {
      if (error?.code === 'auth/popup-closed-by-user' || error?.code === 'auth/cancelled-popup-request') {
        setAuthState('UNAUTHENTICATED');
        return;
      }
      console.error('[Auth:signInWithGoogle] Popup error:', error?.code || 'UNKNOWN', {
        operation: 'authentication',
        code: error?.code
      });

      let title = 'Sign-In Unsuccessful';
      let message = 'Something went wrong. Please try again.';

      if (error?.code === 'auth/unauthorized-domain') {
        const currentHost = typeof window !== 'undefined' ? window.location.hostname : 'preview domain';
        title = 'Preview Domain Not Authorized in Firebase';
        message = `Firebase Authentication blocked OAuth from this domain (${currentHost}). To enable standard Google popup on this URL, add "${currentHost}" in Firebase Console → Authentication → Settings → Authorized domains.`;
      } else if (error?.code === 'auth/popup-blocked') {
        title = 'Google Sign-In Popup Blocked';
        message = 'Your browser blocked the sign-in popup. Please allow popups for this site and click Continue with Google again.';
      } else if (error?.code === 'auth/network-request-failed') {
        title = 'Network Connection Error';
        message = 'Unable to connect. Check your internet connection and try again.';
      } else if (error?.code === 'auth/configuration-not-found') {
        title = 'Authentication Configuration Notice';
        message = 'Firebase Authentication configuration could not be resolved. Please reload and click Continue with Google.';
      }

      setAuthError({
        title,
        message,
        code: 'AUTH_ERROR',
        operation: 'authentication',
        retryAction: () => signInWithGoogle()
      });
      setAuthState('ACCESS_DENIED');
    }
  }, [verifyIdentityAndResolveProfile]);

  /**
   * Institutional Email & Password Sign-In
   */
  const signInWithEmail = useCallback(async (email: string, password: string) => {
    const normEmail = normalizeEmail(email);
    if (!normEmail || !password) {
      setAuthError({
        title: 'Missing Required Fields',
        message: 'Please provide both institutional email and password to sign in.',
        code: 'AUTH_ERROR',
        operation: 'authentication',
        email: normEmail
      });
      setAuthState('ACCESS_DENIED');
      return;
    }

    setAuthState('SIGNING_IN');
    setAuthError(null);

    try {
      const cred = await signInWithEmailAndPassword(auth, normEmail, password);
      const user = cred.user;
      setFirebaseUser(user);

      await verifyIdentityAndResolveProfile({
        email: user.email || normEmail,
        uid: user.uid,
        displayName: user.displayName || '',
        photoURL: user.photoURL || ''
      });
    } catch (error: any) {
      console.error('[Auth:signInWithEmail] Failed with code:', error?.code || 'UNKNOWN', {
        operation: 'authentication',
        code: error?.code
      });

      let title = 'Sign-In Unsuccessful';
      let message = 'Something went wrong. Please try again.';
      let code: AuthErrorDetails['code'] = 'AUTH_ERROR';

      if (
        error?.code === 'auth/invalid-credential' ||
        error?.code === 'auth/wrong-password' ||
        error?.code === 'auth/user-not-found' ||
        error?.code === 'auth/invalid-login-credentials'
      ) {
        title = 'Invalid Credentials';
        message = 'The email or password is incorrect. Please try again.';
        code = 'INVALID_CREDENTIALS';
      } else if (error?.code === 'auth/invalid-email') {
        title = 'Invalid Email Address';
        message = 'Please enter a valid institutional email address.';
        code = 'AUTH_ERROR';
      } else if (error?.code === 'auth/network-request-failed') {
        title = 'Network Connection Error';
        message = 'Unable to connect. Check your internet connection and try again.';
        code = 'NETWORK_ERROR';
      } else if (error?.code === 'auth/user-disabled') {
        title = 'Account Disabled';
        message = 'Your AcademicCore account is currently disabled. Please contact the college administrator.';
        code = 'ACCOUNT_DISABLED';
      } else if (error?.code === 'auth/user-token-expired') {
        title = 'Session Expired';
        message = 'Your session has expired. Please sign in again.';
        code = 'SESSION_EXPIRED';
      } else if (error?.code === 'auth/too-many-requests') {
        title = 'Too Many Attempts';
        message = 'Too many failed login attempts. Please wait a moment and try again.';
        code = 'AUTH_ERROR';
      }

      setAuthError({
        title,
        message,
        code,
        operation: 'authentication',
        email: normEmail,
        retryAction: () => signInWithEmail(email, password)
      });
      setAuthState('ACCESS_DENIED');
    }
  }, [verifyIdentityAndResolveProfile]);

  /**
   * Institutional Email & Password Sign-Up
   */
  const signUpWithEmail = useCallback(async (details: {
    email: string;
    password: string;
    name: string;
    role: UserRole;
    phone: string;
  }) => {
    const normEmail = normalizeEmail(details.email);
    const trimmedName = (details.name || '').trim();

    // 1. Validate phone number strictly (10 digits)
    const phoneVal = validatePhoneNumber(details.phone, 'Phone number', true);
    if (!phoneVal.isValid) {
      setAuthError({
        title: 'Invalid Phone Number',
        message: 'Please enter a valid phone number.',
        code: 'INVALID_PHONE',
        operation: 'authentication',
        email: normEmail
      });
      setAuthState('ACCESS_DENIED');
      return;
    }

    // 2. Validate student domain requirements
    if (details.role === 'student' && !isExactNitAndhraStudentDomain(normEmail)) {
      setAuthError({
        title: 'Invalid Student Domain',
        message: 'Please sign in using your official NIT Andhra Pradesh student account (@student.nitandhra.ac.in).',
        code: 'INVALID_STUDENT_DOMAIN',
        operation: 'authentication',
        email: normEmail
      });
      setAuthState('ACCESS_DENIED');
      return;
    }

    setAuthState('SIGNING_IN');
    setAuthError(null);

    let createdFirebaseUser: FirebaseUser | null = null;

    try {
      // Step A: Create user in Firebase Authentication
      const cred = await createUserWithEmailAndPassword(auth, normEmail, details.password);
      createdFirebaseUser = cred.user;
      setFirebaseUser(createdFirebaseUser);

      try {
        if (trimmedName) {
          await updateProfile(createdFirebaseUser, { displayName: trimmedName });
        }
      } catch (_) {}
    } catch (authError: any) {
      console.error('[Auth:signUpWithEmail] Authentication failed with code:', authError?.code || 'UNKNOWN', {
        operation: 'authentication',
        code: authError?.code
      });

      let title = 'Sign-Up Unsuccessful';
      let message = 'Something went wrong. Please try again.';
      let code: AuthErrorDetails['code'] = 'AUTH_ERROR';

      if (authError?.code === 'auth/email-already-in-use') {
        title = 'Email Already Registered';
        message = 'An account with this email already exists. Please sign in.';
        code = 'EMAIL_ALREADY_IN_USE';
      } else if (authError?.code === 'auth/weak-password') {
        title = 'Weak Password';
        message = 'Password should be at least 6 characters long. Please choose a stronger password.';
        code = 'AUTH_ERROR';
      } else if (authError?.code === 'auth/network-request-failed') {
        title = 'Network Connection Error';
        message = 'Unable to connect. Check your internet connection and try again.';
        code = 'NETWORK_ERROR';
      } else if (authError?.code === 'auth/invalid-email') {
        title = 'Invalid Email Address';
        message = 'Please provide a valid institutional email address.';
        code = 'AUTH_ERROR';
      }

      setAuthError({
        title,
        message,
        code,
        operation: 'authentication',
        email: normEmail,
        retryAction: () => signUpWithEmail(details)
      });
      setAuthState('ACCESS_DENIED');
      return;
    }

    // Step B: Create initial profile in Firestore
    try {
      if (details.role === 'student') {
        await createOrUpdateStudentProfile(
          createdFirebaseUser.uid,
          normEmail,
          trimmedName,
          createdFirebaseUser.photoURL || '',
          false
        );
        try {
          await updateUserProfile(createdFirebaseUser.uid, {
            phone: phoneVal.normalized || details.phone
          });
        } catch (_) {}
      } else {
        const emailParts = normEmail.split('@')[0];
        const isSecurityGuard = details.role === 'security_guard';
        const isCaretaker = details.role === 'caretaker';
        const isAssociateDean = details.role === 'associate_dean';
        const isLab = details.role === 'lab_assistant';
        const isHod = details.role === 'hod';
        const prefix = isSecurityGuard
          ? 'SEC'
          : isCaretaker
          ? 'CTK'
          : isAssociateDean
          ? 'DEAN'
          : isLab
          ? 'LAB'
          : isHod
          ? 'HOD'
          : 'FAC';
        const staffProfile: UserProfile = {
          id: createdFirebaseUser.uid,
          name: trimmedName,
          email: normEmail,
          role: details.role,
          department: isSecurityGuard
            ? 'Campus Security'
            : isCaretaker
            ? 'Hostel Affairs'
            : isAssociateDean
            ? 'Student Welfare'
            : 'Unassigned Department',
          departmentCode: isSecurityGuard
            ? 'SECURITY'
            : isCaretaker
            ? 'HOSTEL'
            : isAssociateDean
            ? 'WELFARE'
            : 'UNASSIGNED',
          regId: `${prefix}-${emailParts.slice(-4).toUpperCase()}`,
          designation: isSecurityGuard
            ? 'Main Gate Security Guard'
            : isCaretaker
            ? 'Hostel Caretaker'
            : isAssociateDean
            ? 'Associate Dean (Student Welfare)'
            : isLab
            ? 'Technical Lab Assistant'
            : isHod
            ? 'Head of Department'
            : 'Faculty Member',
          phone: phoneVal.normalized || details.phone,
          joiningYear: String(new Date().getFullYear()),
          status: 'active',
          isProfileComplete: isCaretaker || isSecurityGuard || isAssociateDean,
          hasCompletedSubjectOnboarding: isCaretaker || isSecurityGuard || isAssociateDean,
          assignedSubjectIds: [],
          assignedSubjectNames: [],
          avatar: createdFirebaseUser.photoURL || ''
        };
        await saveUser(staffProfile);
      }
    } catch (profileError: any) {
      console.error('[Auth:signUpWithEmail] Profile creation failed:', profileError?.message, {
        operation: 'profile_creation',
        uid: createdFirebaseUser.uid
      });

      setAuthError({
        title: 'Profile Setup Notice',
        message: 'Your account could not be set up completely. Please try again.',
        code: 'PROFILE_INCOMPLETE',
        operation: 'profile_creation',
        email: normEmail,
        retryAction: () => signUpWithEmail(details)
      });
      setAuthState('ACCESS_DENIED');
      return;
    }

    // Step C: Resolve profile and route
    try {
      await verifyIdentityAndResolveProfile({
        email: normEmail,
        uid: createdFirebaseUser.uid,
        displayName: trimmedName,
        photoURL: createdFirebaseUser.photoURL || ''
      });
    } catch (resolveError: any) {
      console.error('[Auth:signUpWithEmail] Identity resolution failed:', resolveError?.message, {
        operation: 'profile_creation',
        uid: createdFirebaseUser.uid
      });
      setAuthError({
        title: 'Profile Setup Notice',
        message: 'Your account could not be set up completely. Please try again.',
        code: 'PROFILE_INCOMPLETE',
        operation: 'profile_creation',
        email: normEmail
      });
      setAuthState('ACCESS_DENIED');
    }
  }, [verifyIdentityAndResolveProfile]);

  /**
   * Development Testing Simulator
   */
  const simulateIdentityVerification = useCallback(async (email: string, uid?: string, displayName?: string) => {
    await verifyIdentityAndResolveProfile({
      email,
      uid: uid || `dev-${Date.now()}`,
      displayName: displayName || email
    });
  }, [verifyIdentityAndResolveProfile]);

  /**
   * Secure Logout
   */
  const logout = useCallback(async () => {
    try {
      await signOut(auth);
    } catch (e) {
      console.warn('Firebase sign out notice:', e);
    }
    try {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch (_) {}
    clearSimulationStorage();
    clearProfileCompletedBackupFlag(firebaseUser?.uid || currentUser?.id);

    activeAuthSeqRef.current++;
    lastResolvedUidRef.current = null;
    originalAdminProfileRef.current = null;
    setSimulatedRole(null);
    setFirebaseUser(null);
    setCurrentUser(null);
    setActualRole(null);
    setAuthState('UNAUTHENTICATED');
    setAuthError(null);

    // Reset URL to /
    if (typeof window !== 'undefined' && window.history.pushState) {
      window.history.pushState({}, '', '/');
    }
  }, [clearSimulationStorage, firebaseUser?.uid, currentUser?.id]);

  /**
   * Return back to Admin mode seamlessly
   */
  const returnToAdmin = useCallback(() => {
    if (!isAdminSimulationAllowed(actualRole)) {
      console.warn('[Security Guard] Unauthorized return to admin rejected.');
      return;
    }

    setSimulatedRole(null);
    if (originalAdminProfileRef.current) {
      setCurrentUser(originalAdminProfileRef.current);
    }
  }, [actualRole]);

  /**
   * Admin-Only Role Switcher
   * Gives Admin access to all roles to experience user workflows and test features live.
   *
   * CRITICAL SECURITY INVARIANT:
   * "One authenticated account = one identity."
   * Switching role changes only the testing simulation view (simulatedRole).
   * It must NEVER change currentUser, select another user's account, or promote non-admins!
   */
  const setRole = useCallback((newRole: UserRole) => {
    if (!isAdminSimulationAllowed(actualRole)) {
      console.warn('[Security Guard] Unauthorized role switch rejected. Only authenticated Admin can switch simulator view.');
      return;
    }

    const validTarget = normalizeValidUserRole(newRole);
    if (!validTarget || validTarget === 'admin') {
      returnToAdmin();
      return;
    }

    // Save admin profile before switching view if not already saved
    if (actualRole === 'admin' && currentUser && currentUser.role === 'admin' && !originalAdminProfileRef.current) {
      originalAdminProfileRef.current = currentUser;
    }

    setSimulatedRole(validTarget);
  }, [actualRole, currentUser, returnToAdmin]);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
    setAuthState('UNAUTHENTICATED');
  }, []);

  const updateCurrentUserProfile = useCallback(async (updatedData: Partial<UserProfile>): Promise<void> => {
    if (!currentUser) return;

    const isFirstTimeSetup = !currentUser.isProfileComplete;

    let allowedUpdates: any = {};

    if (isFirstTimeSetup) {
      // First-time setup: Allow setting initial academic placement and personal fields
      // Strictly immutable: id, uid, regId, email, role, status
      const {
        id,
        uid,
        regId,
        email,
        role,
        status,
        ...initialAllowed
      } = updatedData as any;
      allowedUpdates = initialAllowed;
    } else if (
      currentUser.role === 'faculty' ||
      currentUser.role === 'hod' ||
      currentUser.role === 'admin' ||
      currentUser.role === 'lab_assistant' ||
      currentUser.role === 'caretaker' ||
      currentUser.role === 'security_guard' ||
      currentUser.role === 'associate_dean'
    ) {
      // Faculty / HOD / Admin / Lab Assistant: Can update their academic subject/class assignments and credentials
      // Strictly immutable: id, uid, regId, email, role, status
      const {
        id,
        uid,
        regId,
        email,
        role,
        status,
        ...facultyAllowed
      } = updatedData as any;
      allowedUpdates = facultyAllowed;
    } else {
      // Students after initial setup: Class placement and identity fields are strictly locked
      const {
        id,
        uid,
        name,
        regId,
        email,
        role,
        department,
        departmentCode,
        status,
        section,
        semester,
        currentAcademicYear,
        ...subsequentAllowed
      } = updatedData as any;
      allowedUpdates = subsequentAllowed;
    }

    // Backend-level validation of contact phone numbers
    if (allowedUpdates.phone !== undefined && allowedUpdates.phone !== '') {
      const pVal = validatePhoneNumber(allowedUpdates.phone, 'Contact phone number', true);
      if (!pVal.isValid) {
        throw new Error(pVal.error || 'Invalid contact phone number format.');
      }
      allowedUpdates.phone = pVal.normalized || allowedUpdates.phone;
    }
    if (allowedUpdates.guardianContact !== undefined && allowedUpdates.guardianContact !== '') {
      const gVal = validatePhoneNumber(allowedUpdates.guardianContact, 'Parent / Guardian contact phone', true);
      if (!gVal.isValid) {
        throw new Error(gVal.error || 'Invalid guardian contact phone format.');
      }
      allowedUpdates.guardianContact = gVal.normalized || allowedUpdates.guardianContact;
      allowedUpdates.parentPhone = gVal.normalized || allowedUpdates.guardianContact;
    } else if (allowedUpdates.parentPhone !== undefined && allowedUpdates.parentPhone !== '') {
      const pVal = validatePhoneNumber(allowedUpdates.parentPhone, 'Parent / Guardian contact phone', true);
      if (!pVal.isValid) {
        throw new Error(pVal.error || 'Invalid parent contact phone format.');
      }
      allowedUpdates.parentPhone = pVal.normalized || allowedUpdates.parentPhone;
      allowedUpdates.guardianContact = pVal.normalized || allowedUpdates.parentPhone;
    }
    if (allowedUpdates.emergencyContact !== undefined && allowedUpdates.emergencyContact !== '') {
      const eVal = validatePhoneNumber(allowedUpdates.emergencyContact, 'Emergency contact phone', false);
      if (!eVal.isValid) {
        throw new Error(eVal.error || 'Phone number must be exactly 10 digits.');
      }
      allowedUpdates.emergencyContact = eVal.normalized || allowedUpdates.emergencyContact;
    }
    if (allowedUpdates.officialContact !== undefined && allowedUpdates.officialContact !== '') {
      const offVal = validatePhoneNumber(allowedUpdates.officialContact, 'Official contact phone', false);
      if (!offVal.isValid) {
        throw new Error(offVal.error || 'Phone number must be exactly 10 digits.');
      }
      allowedUpdates.officialContact = offVal.normalized || allowedUpdates.officialContact;
    }

    // Auto-update designation if department and semester are set
    const effectiveDeptCode = allowedUpdates.departmentCode || currentUser.departmentCode;
    const effectiveSem = allowedUpdates.semester !== undefined ? allowedUpdates.semester : currentUser.semester;
    if (currentUser.role === 'student' && effectiveDeptCode && effectiveDeptCode !== 'UNASSIGNED' && effectiveSem) {
      allowedUpdates.designation = `B.Tech ${effectiveDeptCode} - Semester ${effectiveSem}`;
    }

    const targetUid = firebaseUser?.uid || currentUser.id;
    const mergedUser: UserProfile = {
      ...currentUser,
      ...allowedUpdates,
      id: targetUid,
      ...(allowedUpdates.isProfileComplete || allowedUpdates.profileCompleted
        ? { isProfileComplete: true, profileCompleted: true }
        : {})
    };

    const userWritePayload = sanitizeForFirestore({
      ...allowedUpdates,
      ...(allowedUpdates.isProfileComplete || allowedUpdates.profileCompleted
        ? { isProfileComplete: true, profileCompleted: true }
        : {}),
      updatedAt: serverTimestamp()
    });

    try {
      await setDoc(doc(db, 'users', targetUid), userWritePayload, { merge: true });
    } catch (primaryErr) {
      if (isFirstTimeSetup || allowedUpdates.isProfileComplete || allowedUpdates.profileCompleted) {
        throw primaryErr;
      }
      await updateUserProfile(targetUid, allowedUpdates);
    }

    // Only update in-memory & backup state after Firestore write succeeds cleanly
    setCurrentUser(mergedUser);

    if (originalAdminProfileRef.current && originalAdminProfileRef.current.id === targetUid) {
      originalAdminProfileRef.current = { ...originalAdminProfileRef.current, ...mergedUser };
    }

    if (mergedUser.isProfileComplete || mergedUser.profileCompleted) {
      writeProfileCompletedBackupFlag(targetUid, true);
    }

    try {
      sessionStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify({
          email: mergedUser.email,
          uid: mergedUser.id,
          displayName: mergedUser.name,
          photoURL: mergedUser.avatar,
          cachedProfile: mergedUser
        })
      );
    } catch (_) {}

    // If user is a student, sync relevant fields to students collection (best-effort)
    if (currentUser.role === 'student') {
      try {
        const studentUpdates: Record<string, any> = {};
        if (allowedUpdates.parentName !== undefined) studentUpdates.parentName = allowedUpdates.parentName;
        if (allowedUpdates.guardianName !== undefined) studentUpdates.parentName = allowedUpdates.guardianName;
        if (allowedUpdates.parentPhone !== undefined) studentUpdates.parentPhone = allowedUpdates.parentPhone;
        if (allowedUpdates.guardianContact !== undefined) studentUpdates.parentPhone = allowedUpdates.guardianContact;
        if (allowedUpdates.admissionYear !== undefined) studentUpdates.admissionYear = Number(allowedUpdates.admissionYear) || new Date().getFullYear();
        if (allowedUpdates.phone !== undefined) studentUpdates.phone = allowedUpdates.phone;
        if (allowedUpdates.address !== undefined) studentUpdates.address = allowedUpdates.address;
        if (allowedUpdates.dateOfBirth !== undefined) studentUpdates.dateOfBirth = allowedUpdates.dateOfBirth;
        if (allowedUpdates.department !== undefined) studentUpdates.departmentName = allowedUpdates.department;
        if (allowedUpdates.departmentCode !== undefined) studentUpdates.departmentId = allowedUpdates.departmentCode.toLowerCase();
        if (allowedUpdates.semester !== undefined) {
          studentUpdates.semester = Number(allowedUpdates.semester);
          studentUpdates.year = Math.ceil(Number(allowedUpdates.semester) / 2);
        }
        if (allowedUpdates.section !== undefined) studentUpdates.section = allowedUpdates.section;
        if (Object.keys(studentUpdates).length > 0) {
          await updateStudentProfile(targetUid, studentUpdates);
        }
      } catch (e) {
        console.warn('Secondary student collection sync notice:', e);
      }
    }
  }, [currentUser, firebaseUser?.uid]);

  // Strictly check that role switcher is ONLY permitted for authentic Admin users
  const isDevRoleSwitcherActive = isAdminSimulationAllowed(actualRole);

  const defaultEmptyUser: UserProfile = useMemo(
    () => ({
      id: firebaseUser?.uid || '',
      name: firebaseUser?.displayName || 'Institutional Member',
      email: firebaseUser?.email || '',
      role: effectiveRole || 'student',
      department: 'Academic Portal',
      departmentCode: 'UNASSIGNED',
      regId: 'MEM-000',
      avatar: firebaseUser?.photoURL || '',
      phone: '',
      joiningYear: '2026',
      status: 'active'
    }),
    [firebaseUser?.uid, firebaseUser?.displayName, firebaseUser?.email, firebaseUser?.photoURL, effectiveRole]
  );

  // Indicator for role simulation / preview mode
  const isSimulatingRole = actualRole === 'admin' && effectiveRole !== null && effectiveRole !== 'admin';

  const contextValue = useMemo<AuthContextType>(
    () => ({
      authState,
      authError,
      firebaseUser,
      currentUser: currentUser || defaultEmptyUser,
      actualRole,
      effectiveRole,
      currentRole,
      isSimulatingRole,
      isDevRoleSwitcherActive,
      allUsers,
      signInWithGoogle,
      signInWithEmail,
      signUpWithEmail,
      logout,
      setRole,
      returnToAdmin,
      clearAuthError,
      updateCurrentUserProfile,
      simulateIdentityVerification
    }),
    [
      authState,
      authError,
      firebaseUser,
      currentUser,
      defaultEmptyUser,
      actualRole,
      effectiveRole,
      currentRole,
      isSimulatingRole,
      isDevRoleSwitcherActive,
      allUsers,
      signInWithGoogle,
      signInWithEmail,
      signUpWithEmail,
      logout,
      setRole,
      returnToAdmin,
      clearAuthError,
      updateCurrentUserProfile,
      simulateIdentityVerification
    ]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
