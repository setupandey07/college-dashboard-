# Security Policy — AcademicCore Face Recognition Attendance Engine

> **Status:** **PLANNED** — Policy baseline established prior to implementation.

## Purpose

Defines non-negotiable security, privacy, and biometric data protection rules for the Face Recognition Attendance Engine, aligning with AcademicCore's zero-trust specification (`../../security_spec.md`).

## 1. Biometric Data Protection (PLANNED)

- **Consent & Revocation:** Face enrollment requires explicit institutional consent metadata. Students/admins must be able to revoke and purge biometric templates.
- **No Raw Image Retention by Default:** Temporary capture frames uploaded for enrollment or session attendance are processed in memory or ephemeral `storage/` and purged immediately after embedding/matching (`FACE_CAPTURE_RETENTION_DAYS=0`).
- **Encrypted Embeddings at Rest:** Stored face embeddings must be encrypted using a dedicated key (`BIOMETRIC_ENCRYPTION_KEY`) kept strictly out of source control.
- **Zero Client Exposure:** Raw biometric vectors and model internals must never be returned in API responses or synced to client-side Firestore collections.

## 2. Authentication & Role Isolation (PLANNED)

- All API calls must present a valid Firebase Authentication ID token verified server-side.
- **Subject & Section Scoping:** Faculty may only run recognition against students enrolled in their authorized subject and section (matching `../../src/lib/subjectSecurity.ts` rules).
- **Student Isolation:** Students cannot mark, alter, or query another student's biometric profile or attendance records.
- **Human-in-the-Loop Safeguard:** Automated recognition produces a *draft* attendance proposal; final attendance records require explicit faculty confirmation before committing to Firestore.

## 3. Repository & Secrets Hygiene (ACTIVE)

- `.env`, `.env.local`, `.env.production`, Firebase service account keys, `*.pem`, `*.key`, raw student photos, model weights, and `.npy`/`.faiss`/`.emb` files are explicitly blocked by `academiccore-face-engine/.gitignore`.
- Secrets must never appear in logs, error payloads, tests, or documentation.
