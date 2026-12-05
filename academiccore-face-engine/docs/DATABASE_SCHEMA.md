# Database Schema — AcademicCore Face Recognition Attendance Engine

> **Status:** **PLANNED** — No new collections, tables, or migrations have been created or applied yet.

## Purpose

Documents the planned biometric data model and its non-invasive mapping to the existing Cloud Firestore attendance collections in AcademicCore.

## 1. Existing Firestore Attendance Collections (Untouched)

Based on `../src/services/firestore/attendance.ts` and `../src/types/index.ts`:
- `attendanceSessions`: Stores lecture session header (`subjectId`, `subjectCode`, `facultyId`, `date`, `slot`, `section`, `totalStudents`, `presentCount`, `absentCount`, `classPhotoUrl`) and `records: StudentAttendanceStatus[]`.
- `attendance`: Individual student attendance documents keyed by session and student (`studentId`, `usn`, `status`).
- `attendanceSummaries`: Aggregated subject attendance percentages per student.
- `students` & `users`: Authoritative student identity (`id`, `userId`, `rollNumber` / `regId`, `departmentCode`, `year`, `semester`, `section`).

## 2. Planned Biometric Store (`database/`) (PLANNED)

Biometric embeddings must remain isolated from public/client-readable Firestore documents so raw facial embeddings are never exposed to client browsers.

### Planned Tables / Entities (PLANNED)
1. **`student_biometric_profiles`**
   - `id` (UUID / Primary Key)
   - `student_id` (maps to AcademicCore `students.userId` / `users.id`)
   - `usn` (canonical student roll/registration number)
   - `department_code`, `status` (`active` | `revoked`)
   - `consent_recorded_at`, `consent_version`
   - `created_at`, `updated_at`
2. **`face_embeddings`**
   - `id` (UUID / Primary Key)
   - `profile_id` (FK -> `student_biometric_profiles.id`)
   - `model_name`, `model_version`
   - `encrypted_embedding` (AES-GCM encrypted vector blob — never plaintext in logs or responses)
   - `quality_score` (float)
   - `is_primary` (boolean)
   - `created_at`
3. **`recognition_audit_logs`**
   - `id` (UUID / Primary Key)
   - `subject_id`, `section`, `faculty_id`
   - `session_date`, `slot`
   - `detected_faces_count`, `matched_count`, `unmatched_count`
   - `status` (`draft_generated` | `confirmed` | `discarded`)
   - `created_at`

## 3. Planned Migration & Indexing Strategy (PLANNED)

- Schema migrations will live under `database/migrations/` and index definitions under `database/indexes/`.
- No changes will be made to `../firestore.rules` or `../firebase-blueprint.json` until integration testing is explicitly approved.
