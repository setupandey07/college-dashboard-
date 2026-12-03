# Architecture — AcademicCore Face Recognition Attendance Engine

> **Implementation Status:** **PLANNED** — Scaffolding and documentation only. No face recognition code is implemented yet.

## 1. Purpose

This document defines the architectural boundaries, component responsibilities, and planned integration points between the existing **AcademicCore** college management platform and the new **Face Recognition Attendance Engine**.

## 2. Existing AcademicCore Baseline (Audited)

- **Frontend SPA (`../src/`):** React 19, TypeScript, Vite 8, Tailwind CSS v4. Role-based portals for `admin`, `hod`, `faculty`, `lab_assistant`, and `student` managed via `AuthContext` and `AcademicDataContext`.
- **Database & Auth (`../src/lib/firebase.ts`, `../firestore.rules`):** Firebase Authentication (Google OAuth + Email/Password) and Cloud Firestore.
- **Existing Attendance Collections (`../src/services/firestore/attendance.ts`):**
  - `attendanceSessions`: Per-lecture session metadata, `records` array (`studentId`, `studentName`, `usn`, `status`), and `classPhotoUrl`.
  - `attendance`: Individual student lecture records.
  - `attendanceSummaries`: Aggregated per-student per-subject counts and percentages.
- **Existing Storage (`../storage.rules`):** Class photo evidence stored under `attendance_evidence/{evidenceId}`.

## 3. Planned Isolated Module Layout

```text
academiccore-face-engine/
├── backend/       # (PLANNED) FastAPI/Python biometric service & API orchestration
├── face-engine/   # (PLANNED) Detection, preprocessing, embeddings, quality, matching
├── frontend/      # (PLANNED) Isolated UI components/services to mount inside existing ../src/
├── database/      # (PLANNED) Biometric schemas, migrations, and vector/metadata indexes
├── storage/       # (GIT-IGNORED) Ephemeral local runtime captures & encrypted temp files
├── reports/       # (GIT-IGNORED) Evaluation metrics & benchmark outputs
└── infrastructure/# (PLANNED) Dockerfiles and deployment manifests
```

### Architectural Principle: No Duplicate Root App
The `frontend/` directory inside `academiccore-face-engine/` is structured as an **embeddable feature package/adapter** (components, hooks, types, service clients) intended to integrate cleanly with `../src/components/modules/AttendanceModule.tsx` in a later phase — not as a competing standalone portal.

## 4. Planned High-Level Data Flow (PLANNED)

1. **Student Face Enrollment (PLANNED):**
   - Authorized staff or verified student onboarding captures consented face frames -> quality/liveness check (`face-engine/quality/`) -> alignment (`face-engine/preprocessing/`) -> embedding generation (`face-engine/embeddings/`) -> encrypted embedding persisted in biometric store (`database/`) linked to `studentId`/`usn`.
2. **Classroom Attendance Recognition (PLANNED):**
   - Authorized faculty initiates an attendance session in AcademicCore -> submits classroom image/frames to `backend/app/api/` with verified Firebase ID token -> `face-engine/detection/` locates faces -> `face-engine/recognition/` matches embeddings against **only** the enrolled roster for that subject/section -> returns confidence-scored candidate statuses (`present` / `absent` / `uncertain`) for faculty review.
3. **Human-in-the-Loop Confirmation & Firestore Sync (PLANNED):**
   - Faculty reviews and confirms recognized attendance -> existing `AcademicDataContext.markAttendance` / `saveAttendanceSession` writes the finalized session to Firestore (`attendanceSessions`, `attendance`, `attendanceSummaries`) while preserving all existing `firestore.rules` invariants.

## 5. Planned Non-Functional Targets

- Strict isolation: Existing AcademicCore modules remain functional even if the Face Engine service is offline.
- Fail-closed authorization: Unauthenticated or unauthorized requests are rejected before any biometric operation runs.
- Zero raw-image persistence by default: Transient frames are discarded immediately after embedding/matching unless explicitly required by policy.
