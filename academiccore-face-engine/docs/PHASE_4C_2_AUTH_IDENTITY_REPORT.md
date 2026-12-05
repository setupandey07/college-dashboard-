# PHASE 4C.2 — SECURE FIREBASE AUTHENTICATION & IDENTITY BRIDGE REPORT

**Date:** 2026-12-03  
**Branch:** `feature/academiccore-face-engine`  
**Module Scope:** `academiccore-face-engine/` ONLY  
**Status:** Implemented & Verified (Mocked Firebase Admin + In-Memory Firestore Test Suite; Live Firebase Runtime Pending Credentials)

---

## 1. Executive Summary

Phase 4C.2 bridges the isolated **AcademicCore Face Engine** FastAPI backend (`academiccore-face-engine/backend`) to the AcademicCore Main Website's **Firebase Authentication** and **Cloud Firestore** user/student/subject authorization model without altering any root AcademicCore Main Website files (`src/`, `firestore.rules`, `storage.rules`, `package.json`).

All authentication, role resolution, department/subject/section scoping, and student enrollment identity resolution now execute server-side and **fail closed**.

---

## 2. Architecture & Files Changed

### New Backend Modules
- [firebase_admin_client.py](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/app/security/firebase_admin_client.py)  
  Thread-safe `FirebaseAdminManager` handling idempotent Firebase Admin SDK initialization (`firebase_admin==6.9.0`), named app caching to avoid duplicate-app errors, credential loading (`FIREBASE_CREDENTIALS_JSON`, `FIREBASE_SERVICE_ACCOUNT_PATH`, or guarded Application Default Credentials), custom `firebase_firestore_database_id` support, and fail-closed `503 FIREBASE_AUTH_UNAVAILABLE` responses when credentials are unavailable.
- [firebase_auth.py](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/app/security/firebase_auth.py)  
  `FirebaseTokenVerifier` verifying incoming Firebase Bearer ID tokens via `verify_id_token(..., check_revoked=True)`, mapping expired/revoked/disabled/invalid tokens deterministically (`TOKEN_EXPIRED`, `TOKEN_REVOKED`, `ACCOUNT_INACTIVE`, `INVALID_TOKEN`), ignoring any client-supplied custom token claims (`role`, `departmentCode`, `permissions`), loading authoritative `users/{uid}` and `subjects` assignments from Firestore, and linking `STUDENT` records from `students`.
- [test_firebase_auth_and_identity.py](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/tests/integration/test_firebase_auth_and_identity.py)  
  Integration and security test suite verifying 16+ authentication, revocation, unknown-UID, RBAC, `LAB_ASSISTANT` isolation, claim-spoofing resistance, Firestore PII minimization, and production fail-closed guardrails.

### Updated Backend Modules
- [requirements.txt](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/requirements.txt): Pinned `firebase-admin==6.9.0`.
- [settings.py](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/app/config/settings.py) & [.env.example](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/.env.example): Added `auth_mode` (`"firebase"` default, `"hs256_isolated"` dev/test only), Firebase configuration fields (`repr=False` on secrets), `identity_directory_mode`, `LAB_ASSISTANT` RBAC permissions, Main Website dev CORS origins (`http://localhost:3000`, `http://127.0.0.1:3000`), and `@model_validator` rejecting `hs256_isolated` or `synthetic` directory in `staging`/`production`.
- [auth.py](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/app/security/auth.py): Added `"LAB_ASSISTANT"` to `RoleName` / `VALID_ROLES`, Main Website-compatible `normalize_section_code` (`"Section A"` → `"A"`, `"ALL SECTIONS"` → `"ALL"`), `normalize_department_code`, `map_academiccore_role`, and extended `AuthenticatedUser` with `assigned_subject_ids`, `subject_section_map`, `roll_number`, `student_doc_id`, and `auth_provider`.
- [rbac.py](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/app/security/rbac.py): Switched `get_current_user` cleanly on `settings.auth_mode` (fail-closed) and extended `enforce_scope_access` with normalized department/section/subject matching, `subject_section_map` section checks, `LAB_ASSISTANT` enforcement, and `STUDENT` self-only validation across UID, `student_doc_id`, and `roll_number`.
- [identity_directory_service.py](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/app/services/identity_directory_service.py): Added `FirestoreIdentityDirectory` unifying Firestore `students` and `users` using Main Website `getUnifiedStudents` logic while filtering staff/inactive/unassigned accounts and omitting `email`, `phone`, and residential `address`.
- [engine_registry.py](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/app/services/engine_registry.py) & [group_photo_service.py](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/app/services/group_photo_service.py): Wired `FirebaseAdminManager` and `IdentityDirectoryProvider` (`auto` / `firestore` / `synthetic`, disallowing fallback to synthetic in staging/production or Firebase mode).
- [face.py](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/app/api/v1/endpoints/face.py), [group_photo.py](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/app/api/v1/endpoints/group_photo.py), [enrollment.py](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/app/api/v1/endpoints/enrollment.py), [auth.py (endpoint)](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/app/api/v1/endpoints/auth.py), [enrollment.py (schema)](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/app/schemas/enrollment.py): Forwarded optional `subject_id` scope validation, normalized department+section visibility for `LAB_ASSISTANT`/`FACULTY`/`HOD`, and added safe academic scope fields (`roll_number`, `semester`, `year`, `is_synthetic`).
- Updated isolated HS256 test helpers in [test_face_api.py](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/tests/integration/test_face_api.py), [test_group_photo_api.py](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/tests/integration/test_group_photo_api.py), [test_security_rbac.py](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/tests/integration/test_security_rbac.py), and [test_enrollment_api.py](file:///C:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/backend/tests/integration/test_enrollment_api.py) to explicitly pass `auth_mode="hs256_isolated"`.

---

## 3. Server-Side RBAC & Main Website Alignment

| AcademicCore Role | Face Engine Role | Server-Granted Permissions | Server-Enforced Scope |
|---|---|---|---|
| `admin` | `ADMIN` | All face, group, monitoring, config, enrollment R/W/D | Global |
| `hod` | `HOD` | `face:detect`, `face:match`, `group:analyze`, `monitoring:department`, `enrollment:read` | `user.department_id` (`departmentCode`), optional sections |
| `faculty` | `FACULTY` | `face:detect`, `face:embedding`, `face:match`, `group:analyze`, `enrollment:read/write/delete` | Department + `assignedSubjectIds` / `teachingAssignments` / `subjects.sectionFaculty` + normalized sections |
| `lab_assistant` | `LAB_ASSISTANT` | `face:detect`, `face:match`, `group:analyze`, `enrollment:read` (**no** `face:embedding`, `enrollment:write`, `enrollment:delete`, `system:configure`) | Department + assigned section/subject scope (never elevated to Faculty) |
| `student` | `STUDENT` | `attendance:self_read`, `enrollment:consent_self` | Strictly self (`uid`, linked `student_doc_id`, or `roll_number`) |

---

## 4. Verification Summary

- **Command:** `.\academiccore-face-engine\backend\.venv\Scripts\python.exe -m pytest .\academiccore-face-engine\backend\tests -v`
- **Result:** **54 passed, 0 failed** (Python `3.14.2`, `pytest 8.3.5`, `firebase-admin 6.9.0`).
- **Verification Boundary Note:** Firebase ID token signature checks (`verify_id_token`) and Firestore queries (`users`, `students`, `subjects`) were verified using explicit Firebase Admin error classes (`ExpiredIdTokenError`, `RevokedIdTokenError`, `InvalidIdTokenError`) and an in-memory schema-faithful fake Firestore client because no live Firebase service account credentials are committed or connected in this local workspace.

---

## 5. Git & Workspace Isolation

- All changes remain strictly inside `academiccore-face-engine/`.
- Zero files outside `academiccore-face-engine/` were modified.
- Nothing was staged, committed, pushed, or merged, and no real student biometrics or attendance records were written to Firestore.
