# Testing Strategy — AcademicCore Face Recognition Attendance Engine

> **Status:** **PLANNED** — Test directories scaffolded; no test suites implemented yet.

## Purpose

Establishes verification gates for accuracy, security, reliability, and regression safety before integrating the Face Recognition Attendance Engine with AcademicCore.

## 1. Planned Test Layers (`backend/tests/` & `face-engine/evaluation/`) (PLANNED)

### Unit Tests (`backend/tests/unit/`) (PLANNED)
- Image validation (format, magic bytes, file size, corrupted buffers).
- Quality gating (blur, brightness, single-face enforcement during enrollment).
- Similarity scoring, threshold boundary behavior, and encryption/decryption helpers.
- Authorization checks (rejecting unauthenticated or cross-subject/cross-department requests).

### Integration Tests (`backend/tests/integration/`) (PLANNED)
- Enrollment -> storage -> recognition -> revocation round-trip using synthetic/non-production test fixtures.
- Firebase token verification & AcademicCore attendance draft payload compatibility (`attendanceSessions` schema).
- Graceful failure handling when models or storage are unavailable.

### Model Evaluation & Accuracy (`face-engine/evaluation/`) (PLANNED)
- Benchmark False Acceptance Rate (FAR), False Rejection Rate (FRR), and Equal Error Rate (EER) across lighting, angle, and multi-face classroom scenes.
- Ensure no real student PII or production photographs are committed to the Git repository.

### Performance Tests (`backend/tests/performance/`) (PLANNED)
- Measure end-to-end latency for single-frame and multi-face classroom recognition (target SLA to be finalized before Phase 2).

## 2. Existing AcademicCore Regression Guard (ACTIVE)

- Every milestone must continue to pass existing AcademicCore checks (`npm run lint` and `npm run build` at repository root) without breaking existing authentication, Firestore, or dashboard workflows.
