# Phase 4C.1 — Main Website & Face Engine Integration Audit Report

**Audit Date:** 2026-12-03  
**Branch:** `feature/academiccore-face-engine` (`HEAD 5a5f9b5`)  
**Audit Scope:** Read-only architecture audit of the AcademicCore Main Website and `academiccore-face-engine/` prior to Phase 4C integration. Zero source code or Firestore modifications were performed.

---

## 1. Existing Architecture Summary

The repository houses two completely decoupled sub-systems:

1. **AcademicCore Main Website (Root):**
   - **Frontend:** React `19.0.1`, TypeScript `~7.0.2`, Vite `8.3.0`, Tailwind CSS v4 (`@tailwindcss/vite`), dev port `3000`. Uses client-side tab routing (`NavTab` in `src/App.tsx`) paired with `window.location.pathname` role-prefix validation (`/admin`, `/student`, `/faculty`, `/hod`, `/lab`).
   - **Persistence & Auth:** Direct client-to-Firebase (`firebase@11.2.0`: Firebase Authentication, Cloud Firestore with custom `firestoreDatabaseId` from `firebase-applet-config.json`, and Firebase Storage) constrained by `firestore.rules` and `storage.rules`.
   - **Minimal Backend:** Only one serverless/proxy endpoint exists (`api/extract-syllabus.ts` + `server/syllabusExtraction.ts`, mirrored in `vite.config.ts`) for Gemini-assisted syllabus extraction (`POST /api/extract-syllabus`). No persistent Express/Python API server or BFF exists today.

2. **AcademicCore Face Engine (`academiccore-face-engine/`):**
   - **Backend (`backend/`):** Python `3.12.16`, FastAPI `0.115.12`, OpenCV `5.1.0` (`YuNet 2026may`), 5-point affine alignment, `onnxruntime==1.32.0` (`SFace 2021dec` on `CPUExecutionProvider`), `cryptography==46.0.7` (`AES-256-GCM`).
   - **Standalone Console (`frontend/`):** Independent React `19.0.1` + Vite `6.2.6` console (port `5173`) created solely for isolated Phase 1–4B API verification.

---

## 2. Actual Frontend and Backend File References

### Main Website (Observed Files)
| Layer | Exact File Paths | Key Observed Symbols / Behavior |
| --- | --- | --- |
| App & Routing | `package.json`, `vite.config.ts`, `vercel.json`, `src/App.tsx` | `AppContent`, `NavTab`, role prefix route guard (`actualRole`) |
| Firebase & Auth | `firebase-applet-config.json`, `src/lib/firebase.ts`, `src/lib/authHelpers.ts`, `src/context/AuthContext.tsx` | `auth`, `db` (custom `firestoreDatabaseId`), `storage`, `verifyIdentityAndResolveProfile`, `setRole` (admin view switcher), `isAuthorizedDevAdminIdentity` |
| Data Context & Profiles | `src/context/AcademicDataContext.tsx`, `src/types/index.ts`, `src/lib/studentCalculations.ts`, `src/components/auth/CompleteProfilePage.tsx` | `UserProfile`, `AttendanceSession`, `getUnifiedStudents`, `resolveDepartmentInfo` |
| Security Rules | `firestore.rules` (545 lines), `storage.rules` (52 lines) | Role helpers (`isAdmin`, `isFacultyOrHod`, `isLabStaff`, `getUserDeptCode`), collection rules, `attendance_evidence/` rules |
| Subject & Section Scope | `src/lib/subjectSecurity.ts`, `src/services/firestore/sections.ts`, `src/services/firestore/departments.ts` | `isSubjectOperationAuthorized`, `assertSubjectOperationAuthorized`, `AcademicSection`, `sectionFaculty` |
| Attendance Workflow | `src/components/modules/AttendanceModule.tsx`, `src/services/firestore/attendance.ts`, `src/services/storage.ts`, `src/services/firestore/auditLogs.ts` | `handleSaveAttendance`, `uploadAttendancePhoto`, `saveAttendanceSession`, `recalculateStudentAttendance`, `logAuditEvent` |
| Role Dashboards | `src/components/dashboard/FacultyDashboard.tsx`, `HodDashboard.tsx`, `AdminDashboard.tsx`, `StudentDashboard.tsx`, `LabAssistantDashboard.tsx` | Role-scoped views & `getAllocatedSubjectsForTeacher` |
| Serverless Proxy | `api/extract-syllabus.ts`, `server/syllabusExtraction.ts`, `.env.example` | `POST /api/extract-syllabus` pattern for Vercel deployment |

### Face Engine (Observed Files)
| Layer | Exact File Paths | Key Observed Symbols / Behavior |
| --- | --- | --- |
| FastAPI Entry & Config | `academiccore-face-engine/backend/app/main.py`, `app/config/settings.py`, `backend/.env.example` | `create_app`, `correlation_id_middleware`, `Settings`, `rbac_role_permissions`, `cors_origins` |
| Security & Crypto | `app/security/auth.py`, `app/security/rbac.py`, `app/security/key_manager.py`, `app/security/rate_limit.py`, `app/security/audit.py` | `TokenVerifier`, `HS256TokenVerifier`, `AuthenticatedUser`, `require_permissions`, `enforce_scope_access`, `BiometricAesGcmCipher`, `EnvBiometricKeyProvider` |
| API Routers & Schemas | `app/api/v1/router.py`, `endpoints/auth.py`, `endpoints/enrollment.py`, `endpoints/face.py`, `endpoints/group_photo.py` | `/api/v1/health`, `/auth/*`, `/enrollments/*`, `/face/*`, `/group-photo/analyze` |
| Enrollment & Vault | `app/services/identity_directory_service.py`, `app/services/enrollment_service.py`, `app/repositories/encrypted_biometric_repository.py` | `IdentityDirectoryProvider`, `SyntheticIdentityDirectory`, `EnrollmentService`, `EncryptedBiometricRepository` |
| Group Pipeline | `app/services/group_photo_service.py`, `image_tiling_service.py`, `duplicate_suppression_service.py`, `face_quality_service.py` | `GroupPhotoService.analyze`, tiled YuNet, IoU/seam NMS, `USABLE/LOW_QUALITY/UNUSABLE`, SFace match |

---

## 3. Authentication Architecture Comparison

| Dimension | AcademicCore Main Website | AcademicCore Face Engine (Phase 4B) |
| --- | --- | --- |
| **Primary Identity Provider** | Firebase Authentication (Google Sign-In + Email/Password) | Local `HS256TokenVerifier` (`AUTH_JWT_SECRET`, `iss=academiccore-auth`, `aud=academiccore-face-engine`) |
| **Role Authority** | Stored in Firestore `users/{uid}.role` (`admin`, `hod`, `faculty`, `lab_assistant`, `student`) plus dev admin allowlist / optional custom claims (`firestore.rules:34-44`) | Embedded in signed JWT `role` (`ADMIN`, `HOD`, `FACULTY`, `STUDENT`), mapped server-side to `Settings.rbac_role_permissions` |
| **Scope Claims** | Resolved dynamically from `users/{uid}` (`departmentCode`, `assignedSubjectIds`, `teachingAssignments`) & `subjects.sectionFaculty` | Embedded in JWT `department_id` and `assigned_section_ids` tuple |
| **Role Count Mismatch** | **5 roles** (`admin`, `hod`, `faculty`, `lab_assistant`, `student`) | **4 roles** (`ADMIN`, `HOD`, `FACULTY`, `STUDENT`) — missing `LAB_ASSISTANT` |
| **Browser Token Possession** | `firebaseUser.getIdToken()` available natively in client SDK | Currently expects pasted HS256 Bearer JWT stored in React memory only |

---

## 4. Firestore & Storage Schema Findings

1. **Dual Student Collections (`users` & `students`):**
   - `users/{uid}` holds auth role, `regId` (USN / Employee ID), `departmentCode`, `semester`, `section`.
   - `students/{studentId}` holds `userId`, `rollNumber`, `registrationNumber`, `departmentId`, `departmentName`, `year`, `semester`, `section`, `status`.
   - Unified dynamically on the client via `getUnifiedStudents()` (`src/lib/studentCalculations.ts`), which deduplicates by `userId`, email, and USN/rollNumber.

2. **Departments, Sections, and Subjects Hierarchy:**
   - `departments/{id}` uses `code` (`"CSE"`, `"EEE"`, etc.) and `name`.
   - `sections/{sectionId}` uses composite doc IDs like `"sec-eee-2yr-b"` with `departmentCode`, `academicYear` (`"2nd Year"`), `yearNumber`, `sectionName` (`"Section A"`, `"Section B"`).
   - `subjects/{subjectId}` binds `code`, `departmentCode`, `semester`, `section`, `facultyId`, and per-section map `sectionFaculty: { "A": { facultyId, facultyName } }`.

3. **Existing Attendance & Photo Evidence Collections (`src/services/firestore/attendance.ts`):**
   - **`attendanceSessions/{sessionId}`:** Stores `subjectId`, `subjectCode`, `subjectName`, `facultyId`, `date`, `time`, `slot`, `semester`, `year`, `departmentCode`, `section`, `topicCovered`, `totalStudents`, `presentCount`, `absentCount`, `records[]`, **`classPhotoUrl`**, **`classPhotoTimestamp`**, `status: 'submitted'`.
   - **`attendance/{sessionId}_{studentId}`:** Per-student lecture record (`studentId`, `studentRoll`, `usn`, `subjectId`, `subjectCode`, `status: 'present'|'absent'|'late'`).
   - **`attendanceSummaries/{studentId}_{subjectCode}`:** Aggregate `totalClasses`, `attendedClasses`, `absentClasses`, `percentage`, `lastAttended`.
   - **`auditLogs/{logId}`:** Append-only (`allow update, delete: if false;`) audit stream.
   - **Key Discovery (`AttendanceModule.tsx:907-1041`):** Main Website *already* captures/uploads a mandatory classroom group photograph during attendance submission and saves it to Firebase Storage `attendance_evidence/{sessionId}_{ts}.jpg`, but marks student statuses manually without face recognition.

---

## 5. Face Engine API & Configuration Findings

- **Implemented `/api/v1` Endpoints:**
  - `GET /health` (public)
  - `GET /auth/me`, `GET /auth/policy`, `GET /auth/students/{student_id}/self-status`
  - `GET /enrollments/identities`, `POST /enrollments`, `PUT /enrollments/{student_id}`, `GET /enrollments/{student_id}`, `POST /enrollments/{student_id}/withdraw-consent`, `DELETE /enrollments/{student_id}`
  - `POST /face/detect`, `POST /face/embedding`, `POST /face/match`, `POST /group-photo/analyze`
- **CORS (`settings.py:29-31`):** Defaults strictly to `["http://localhost:5173", "http://127.0.0.1:5173"]`; does not yet include Main Website dev origin (`http://localhost:3000`) or production origin.
- **Identity Lock (`identity_directory_service.py:10`):** Hardcodes `^SYNTH-[A-Z0-9_-]{2,40}$` pattern and 5 synthetic records.
- **Matching Gallery Scoping (`group_photo_service.py:203-213`, `face.py:255-259`):** Matches against **all** active vault templates rather than filtering candidates by the target `(departmentCode, year/semester, section)` class roster.
- **Threshold Calibration (`PHASE_3C_RECOGNITION_RESULTS.md`):** Similarity thresholds (`0.50` high / `0.32` low / `0.05` margin) remain **uncalibrated placeholders** on real classroom imagery (`NOT MEASURED`).

---

## 6. Integration Gap Analysis

| # | Area | Existing Today | Missing / Integration Gap |
| --- | --- | --- | --- |
| 1 | **Auth Bridge** | Main uses Firebase ID tokens; Face Engine uses HS256 JWTs | Face Engine lacks a Firebase Admin / RS256 ID-token `TokenVerifier` adapter resolving authoritative role & scope from Firestore `users/{uid}` |
| 2 | **Student Identities** | Main reads `users` + `students` dynamically (`uid`, `regId`, `rollNumber`); Face Engine uses 5 static `SYNTH-*` IDs | Need `FirestoreIdentityDirectory` implementing `IdentityDirectoryProvider` mapped to `users.uid` + `rollNumber/regId` |
| 3 | **Consent Record & Sync** | Face Engine stores consent locally in `consent_metadata.json`; Main Website has zero biometric consent fields | Need non-biometric `biometricConsent/{studentId}` in Firestore synced with Face Engine consent withdrawal / deletion APIs |
| 4 | **Dept & Section Mapping** | Main uses `(departmentCode, semester/year, "Section A")` & `sectionFaculty`; Face Engine uses `"CS-3A"` strings | Need canonical scope normalization (`{deptCode}:{semesterOrYear}:{sectionLetter}`) and subject/section assignment checks on Face Engine backend |
| 5 | **Role Parity (`lab_assistant`)** | Main supports `lab_assistant` for lab attendance (`AttendanceModule.tsx:85`) | Face Engine RBAC lacks `LAB_ASSISTANT` role mapping |
| 6 | **Roster-Filtered Matching** | Group analysis checks every active template in vault | `group-photo/analyze` needs optional/mandatory roster ID filter (for a course section) to prevent cross-class false matches & cut CPU matching cost |
| 7 | **Faculty Group-Photo UI** | `AttendanceModule.tsx` captures/uploads `classPhoto` passively | Needs UI call to `/group-photo/analyze`, visual face-count/quality summary, side-by-side draft pre-fill (`MATCHED`, `UNCERTAIN`, `UNKNOWN`), and explicit teacher override/approval |
| 8 | **Attendance Persistence** | `saveAttendanceSession` writes `attendanceSessions`, `attendance`, `attendanceSummaries`, `auditLogs` manually | Needs optional biometric verification metadata (`verificationSource: 'manual' | 'face_assisted'`, `faceAnalysisProcessingId`, manually overridden student list) without altering manual workflow |
| 9 | **CORS, Env & Proxy Routing** | Main dev on `:3000` (Vercel `/api/*`), Face Engine on `:8000` allowing `:5173` | Needs `VITE_FACE_ENGINE_API_URL`, updated `CORS_ORIGINS`, TLS deployment target, and Firebase Admin credentials on Face Engine server |

---

## 7. Security Risks & Mandatory Mitigations

1. **Client-Side Role Spoofing (`AuthContext.tsx` `setRole` / Dev Admin Switcher):** Admin role simulation in the Main Website UI switches client `currentRole` to `faculty`/`student`. **Mitigation:** Face Engine MUST resolve caller role exclusively from verified Firebase ID token + Firestore `users/{uid}`, ignoring client headers/flags.
2. **Permissive Firebase Storage Evidence Rules (`storage.rules:17-23`):** Any signed-in student (`allow read: if isSignedIn()`) can currently read raw `attendance_evidence/{evidenceId}` classroom photos. **Mitigation:** Restrict `attendance_evidence/` reads to `faculty`/`hod`/`admin` (or avoid persisting raw class photos in Face Engine flows altogether when configured for privacy-minimal mode).
3. **Permissive `attendance` Collection Rule (`firestore.rules:287`):** `allow write: if isFacultyOrHod() || isAdmin()` does not check subject/faculty ownership unlike `attendanceSessions` (`line 256`). **Mitigation:** Harden Firestore rules in Phase 4C.6 alongside `biometricConsent` rules.
4. **No Embedding Storage in Firestore:** Storing float vectors in Firestore exposes biometric data if read rules widen. **Mitigation:** Keep all 128-D embeddings strictly AES-256-GCM encrypted inside the Face Engine vault (`vault_templates.json` or future encrypted vault DB), synced with Firestore ONLY via non-biometric status flags (`isEnrolled`, `consentStatus`, `templateVersion`).
5. **Uncalibrated Auto-Marking Risk (Phase 3C):** Cosine thresholds (`0.50` / `0.32`) are uncalibrated. **Mitigation:** Face Engine results MUST remain draft pre-fills requiring explicit Faculty confirmation (`attendance_marked=false` enforced server-side on Face Engine).
6. **Secret Separation:** Never place `AUTH_JWT_SECRET`, `BIOMETRIC_MASTER_KEY_B64`, or Firebase Admin service account JSON into Vite `.env` (`VITE_*`) or Vercel frontend bundles.

---

## 8. Proposed Integration Architecture

```mermaid
flowchart LR
  subgraph MainWeb["AcademicCore Main Website (React 19 + Firebase SDK)"]
    FBAuth["Firebase Auth (getIdToken RS256)"]
    EnrollUI["Student Consent & Enrollment UI"]
    AttUI["AttendanceModule.tsx (Class Photo + Draft Review)"]
    FSClient["Firestore Client (users, students, subjects, attendanceSessions)"]
  end

  subgraph FaceEngine["AcademicCore Face Engine (FastAPI Backend :8000)"]
    AuthAdapter["FirebaseIdTokenVerifier (firebase-admin)"]
    ScopeCheck["Firestore Scope & RBAC Resolver"]
    GroupPipe["GroupPhotoService (Tiled YuNet + Quality + SFace)"]
    EnrollPipe["EnrollmentService + BiometricAesGcmCipher"]
    Vault[("AES-256-GCM Vault (Ciphertext Only)")]
  end

  subgraph Firebase["Firebase Project (Existing DB ID)"]
    Firestore[("Firestore (users, students, subjects, attendance*, biometricConsent, auditLogs)")]
  end

  FBAuth -->|"Bearer Firebase ID Token"| AuthAdapter
  AuthAdapter --> ScopeCheck
  ScopeCheck -->|"Server Read: role, dept, subjects, sections"| Firestore
  EnrollUI -->|"POST /enrollments + explicit consent"| EnrollPipe
  EnrollPipe -->|"Encrypt 128-D vectors"| Vault
  EnrollPipe -->|"Non-biometric consent status sync"| Firestore
  AttUI -->|"POST /group-photo/analyze (multipart image + session scope)"| GroupPipe
  GroupPipe -->|"Read active consented section templates"| Vault
  GroupPipe -->|"Draft matches: MATCHED / UNCERTAIN / UNKNOWN"| AttUI
  AttUI -->|"Faculty reviews & approves -> saveAttendanceSession()"| FSClient
  FSClient -->|"Committed attendance + auditLogs"| Firestore
```

### Key Architectural Decisions
- **Direct Authenticated Browser -> FastAPI Calls (TLS + CORS Allowlist) Using Firebase ID Token:** Avoids introducing a second login flow, eliminates minting HS256 secrets in Vercel/Vite, and works both locally (`:3000 -> :8000`) and when deployed as an HTTPS backend microservice (`VITE_FACE_ENGINE_API_URL`). `HS256TokenVerifier` remains supported as an optional fallback adapter for automated pytest / isolated dev runs.
- **Canonical Attendance Commit Stays Atomic via Faculty Confirmation:** Face Engine outputs transient `processing_id`, face counts, quality flags, and `MATCHED`/`UNCERTAIN`/`UNKNOWN` draft statuses. Only after faculty review inside `AttendanceModule.tsx` does Main Website invoke `saveAttendanceSession()`, preserving existing deterministic IDs (`${sessionId}_${studentId}`), recalculation (`recalculateStudentAttendance`), and `auditLogs`.

---

## 9. Phase-Wise Implementation Plan (4C.2 – 4C.8)

| Phase | Scope & Deliverables | Key Sequence Rationale |
| --- | --- | --- |
| **Phase 4C.2: Secure Auth & Identity Integration** | Add `FirebaseIdTokenVerifier` (`firebase-admin` server SDK) to `app/security/auth.py` behind `TokenVerifier`; map `lab_assistant`; normalize `(departmentCode, semester, sectionLetter)` scope & validate `subjects.sectionFaculty`; implement `FirestoreIdentityDirectory` reading real `users`/`students`; configure CORS for `:3000`. | Auth & authoritative scope must work before touching real enrollment or attendance data. |
| **Phase 4C.3: Real Student Enrollment & Consent UI** | Create `biometricConsent` Firestore non-biometric status sync + `firestore.rules` rules; expose student self-consent opt-in/withdrawal & faculty/admin enrollment modal inside AcademicCore Main Website (`UsersModule` / `ProfileModule` / `CompleteProfilePage` or Student Dashboard); test withdrawal & erasure sync end-to-end. | Students need explicit consent & real encrypted enrollment before classroom matching can run. |
| **Phase 4C.4: Faculty Dashboard Group Photo Integration** | Add scoped Face Engine API client (`src/services/faceEngineClient.ts`) in Main Website sending `firebaseUser.getIdToken()`; wire group-photo upload in `AttendanceModule.tsx` & `FacultyDashboard.tsx` (without auto-marking yet) showing image quality diagnostics, tile count, detected face count, and sanitized visual overlay/bounding boxes. | Validates image upload, CORS, auth, and latency telemetry safely inside the real Faculty UI first. |
| **Phase 4C.5: Roster-Scoped Matching & Faculty Verification UI** | Add `roster_student_ids` / section filter to `POST /api/v1/group-photo/analyze` so matching runs strictly against students enrolled in that subject/section; display `MATCHED` / `UNCERTAIN` / `UNKNOWN` draft suggestions in `AttendanceModule.tsx` with mandatory per-student review checkboxes, manual overrides, and low-quality alerts. | Prevents cross-section leakage and ensures human-in-the-loop verification before DB writes. |
| **Phase 4C.6: Firestore Attendance Approval & Rules Hardening** | Persist verified faculty attendance via `saveAttendanceSession` with biometric provenance metadata (`attendanceVerificationMode`, `faceAnalysisProcessingId`, `overriddenStudentIds`); tighten `firestore.rules` (`attendance`, `biometricConsent`) & `storage.rules` (`attendance_evidence/` staff-only read); run consented pilot threshold calibration (`PHASE_3C_EVALUATION_PROTOCOL.md`). | Connects reviewed drafts to persistent academic records only after rules & audit fields are locked down. |
| **Phase 4C.7: Admin / HOD Monitoring & Audit Integration** | Surface Face Engine audit telemetry (`CONSENT_WITHDRAWN`, `TEMPLATE_DELETED`, manual override counts, quality failure trends, consent coverage rate per dept) in `HodDashboard.tsx`, `AdminDashboard.tsx`, and `ReportsModule.tsx` without exposing raw photos or embeddings. | Completes governance & operational observability. |
| **Phase 4C.8: Full End-to-End Security & Readiness Sign-Off** | Cross-origin integration tests, Firebase Auth emulator / mock verification suite, penetration checklist (`setRole` bypass attempt, cross-section faculty denial, withdrawn student rejection), CPU load/latency test, and KMS/KEK secret review. | Final pre-production gate. |

---

## 10. Expected Files to Be Modified / Created in Future Phases

**Face Engine (`academiccore-face-engine/backend/`):**
- `requirements.txt` (add pinned `firebase-admin`)
- `app/config/settings.py`, `backend/.env.example` (Firebase project/DB ID config, `LAB_ASSISTANT` role permissions, CORS `:3000`)
- `app/security/auth.py`, `app/security/rbac.py` (`FirebaseIdTokenVerifier`, `LAB_ASSISTANT`, normalized Firestore section/subject scope check)
- `app/services/identity_directory_service.py` (`FirestoreIdentityDirectory` adapter)
- `app/services/enrollment_service.py`, `app/services/group_photo_service.py`, `app/api/v1/endpoints/group_photo.py` (section roster pre-filtering & consent sync hooks)
- `tests/` (unit & integration tests using mocked `firebase-admin` / Firestore clients)

**Main Website (`src/` & root configs):**
- `.env.example` (`VITE_FACE_ENGINE_API_URL`)
- `firestore.rules` (`biometricConsent` collection, tightened `attendance` write rule), `storage.rules` (staff-only `attendance_evidence/` read)
- `src/types/index.ts` (optional `biometricConsentStatus`, `AttendanceSession` verification provenance fields)
- `src/services/faceEngineClient.ts` (new client calling FastAPI with `await auth.currentUser?.getIdToken()`)
- `src/components/modules/AttendanceModule.tsx`, `src/components/modules/ProfileModule.tsx`, `src/components/modules/UsersModule.tsx`
- `src/components/dashboard/FacultyDashboard.tsx`, `HodDashboard.tsx`, `AdminDashboard.tsx`, `StudentDashboard.tsx`

---

## 11. Dependencies & Blockers

1. **Firebase Admin Service Account & `firestoreDatabaseId` Alignment:** Main Website connects to a custom Firestore DB ID via `firebase-applet-config.json`. Face Engine `firebase-admin` MUST pass the exact same `database_id` (and never store credentials in Git).
2. **Hosting Architecture Decision for Python Backend:** Vercel runs Node serverless functions cleanly (`api/*.ts`), whereas OpenCV + ONNX Runtime (`~200+ MB` wheels + `.onnx` models) require a persistent container / Cloud Run / VM hosting target with `>= 2 GB RAM` and HTTPS termination.
3. **Consented Pilot Calibration Blocker (Phase 3C):** Production attendance recommendations remain blocked until thresholds are calibrated on a consented institutional pilot cohort per `docs/PHASE_3C_EVALUATION_PROTOCOL.md`.
4. **KMS / Persistent Vault Storage Decision:** File-based `storage/biometric_vault/*.json` is suitable only for single-instance local/pilot runs; multi-instance cloud deployment requires persistent database/volume storage plus Cloud KMS KEK wrapping.

---

## 12. Final Readiness Assessment

- **Architectural Compatibility:** **HIGH** — Main Website already captures classroom photos in `AttendanceModule.tsx` and separates user/student/attendance audit records cleanly, while Face Engine already exposes versioned `/enrollments/*` and `/group-photo/analyze` APIs with AES-256-GCM storage, threadpool isolation, and fail-closed RBAC.
- **Immediate Integration Readiness:** **SAFE TO BEGIN PHASE 4C.2** (Auth & Identity Bridge).
- **Production Rollout Readiness:** **NOT READY** until Phases 4C.2–4C.8, Firebase rules hardening, HTTPS/KMS provisioning, and consented threshold calibration (Phase 3C gate) are completed.
