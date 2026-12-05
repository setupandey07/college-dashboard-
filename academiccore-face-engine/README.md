# AcademicCore – Face Recognition Attendance Engine

> **Status:** Architecture & Scaffolding Only (**NOT YET IMPLEMENTED** — all face recognition, backend, and UI integration features are **PLANNED**).

## Purpose

This directory hosts the isolated module workspace for the **AcademicCore Face Recognition Attendance Engine**. It is intentionally separated from the existing production AcademicCore dashboard (`../src/`) so that biometric pipelines, API contracts, security policies, and tests can be designed and developed without altering existing authentication, Firestore logic, or dashboard workflows.

## Relationship to Existing AcademicCore System

- **Existing Production Application (Untouched):**
  - Frontend: React 19 + TypeScript + Vite 8 + Tailwind CSS v4 (`../src/`)
  - Auth & Database: Firebase Authentication + Cloud Firestore + Firebase Storage (`../src/lib/firebase.ts`, `../firestore.rules`, `../storage.rules`)
  - Existing Attendance Flow: `../src/components/modules/AttendanceModule.tsx` & `../src/services/firestore/attendance.ts` (`attendanceSessions`, `attendance`, `attendanceSummaries`)
- **Planned Face Engine Module (`academiccore-face-engine/`):**
  - `backend/` **(PLANNED)**: Isolated Python API service for enrollment, verification, liveness/quality checks, and attendance session matching.
  - `face-engine/` **(PLANNED)**: Core detection, alignment/preprocessing, embedding extraction, matching, quality scoring, and evaluation pipelines.
  - `frontend/` **(PLANNED)**: Isolated UI components/hooks/services designed for future integration into the existing AcademicCore React dashboard (no duplicate standalone app).
  - `database/` **(PLANNED)**: Biometric metadata schemas, migrations, and vector/relational index definitions.

## Documentation Index

- [ARCHITECTURE.md](./docs/ARCHITECTURE.md) — System boundaries, integration bridge, and data flow (**PLANNED**)
- [DEVELOPMENT_PLAN.md](./docs/DEVELOPMENT_PLAN.md) — Phased implementation roadmap (**PLANNED**)
- [API_DESIGN.md](./docs/API_DESIGN.md) — REST endpoint specifications and auth contracts (**PLANNED**)
- [DATABASE_SCHEMA.md](./docs/DATABASE_SCHEMA.md) — Biometric storage & Firestore attendance mapping (**PLANNED**)
- [SECURITY_POLICY.md](./docs/SECURITY_POLICY.md) — Biometric privacy, encryption, RBAC, and zero-trust rules (**PLANNED**)
- [TESTING_STRATEGY.md](./docs/TESTING_STRATEGY.md) — Unit, integration, accuracy, and performance test plan (**PLANNED**)
- [BACKUP_POLICY.md](./docs/BACKUP_POLICY.md) — Backup, retention, and recovery rules

## Git & Safety Rules

- Active branch: `feature/academiccore-face-engine`
- Never commit `.env`, Firebase service account keys, model weights, raw student face photos, or biometric embeddings.
- See [`.gitignore`](./.gitignore) and [`.env.example`](./.env.example) for protection rules and placeholder configuration.
