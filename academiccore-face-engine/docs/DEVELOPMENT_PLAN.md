# Development Plan — AcademicCore Face Recognition Attendance Engine

> **Status:** **PLANNED** — Current phase is **Phase 0 (Audit, Backup, Branching, and Architecture Setup)** only.

## Purpose

Defines the gated, milestone-driven development roadmap for building and integrating the Face Recognition Attendance Engine safely without disrupting production AcademicCore workflows.

## Planned Milestones

### Phase 0 — Audit, Backup, Git Branching & Architecture (CURRENT)
- Audit existing repository, Git state, auth, and Firestore attendance architecture.
- Create verified external timestamped backup.
- Create isolated feature branch `feature/academiccore-face-engine`.
- Scaffold directory tree, `.gitignore`, `.env.example`, and baseline documentation.

### Phase 1 — Core Face Engine & Evaluation Harness (PLANNED)
- Define Python runtime environment and approved model pinning strategy (`face-engine/models/`).
- Implement face detection (`detection/`), alignment/normalization (`preprocessing/`), quality checks (`quality/`), and embedding extraction (`embeddings/`).
- Build offline evaluation scripts (`evaluation/`) to benchmark accuracy, false-accept rate (FAR), and false-reject rate (FRR).

### Phase 2 — Backend Service & Biometric Storage (PLANNED)
- Implement backend service (`backend/app/`) with configuration validation, health checks, and Firebase JWT verification (`security/`).
- Implement biometric repository and encrypted embedding storage (`database/`).
- Add unit and integration tests (`backend/tests/`).

### Phase 3 — Frontend Integration Adapter (PLANNED)
- Build reusable enrollment and classroom recognition preview UI (`frontend/src/`).
- Require explicit faculty review/override before attendance submission.
- Integrate with existing `AttendanceModule.tsx` in `../src/` behind a feature flag.

### Phase 4 — End-to-End Verification, Hardening & Deployment (PLANNED)
- Run end-to-end integration tests with AcademicCore test rosters.
- Conduct security audit against `SECURITY_POLICY.md`.
- Finalize Docker/deployment configurations (`infrastructure/`).
