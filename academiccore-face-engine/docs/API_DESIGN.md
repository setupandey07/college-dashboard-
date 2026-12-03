# API Design — AcademicCore Face Recognition Attendance Engine

> **Status:** **PLANNED** — No API endpoints are implemented yet.

## Purpose

Documents the planned HTTP/JSON API contract between the AcademicCore React frontend and the isolated Face Recognition backend service.

## Authentication & Authorization Contract (PLANNED)

- Every protected endpoint will require a valid Firebase ID Token in `Authorization: Bearer <token>`.
- The backend will verify token signature, expiration, and authoritative user role/subject allocation before executing biometric operations.
- Students may only view their own enrollment status (if enabled); only authorized `faculty`, `lab_assistant`, `hod`, or `admin` roles may initiate class recognition or enrollment operations.

## Planned Endpoints

### 1. Health & Readiness (PLANNED)
- `GET /api/v1/health`
  - Returns service status, model readiness state, and version metadata (no secrets).

### 2. Student Biometric Enrollment (PLANNED)
- `POST /api/v1/enroll`
  - **Input:** `studentId`, `usn`, `departmentCode`, consented face image(s).
  - **Validations:** Image MIME type/magic bytes, face count == 1, minimum quality/blur/lighting score.
  - **Output:** Enrollment ID, quality score, embedding count (never returns raw embedding vectors).
- `DELETE /api/v1/enroll/{studentId}`
  - **Purpose:** Revoke and purge biometric template for a student.

### 3. Classroom Attendance Recognition (PLANNED)
- `POST /api/v1/recognize/session`
  - **Input:** `subjectId`, `section`, `date`, `slot`, classroom image(s) or video frame(s), scoped `enrolledStudentIds`.
  - **Processing:** Detect faces -> compute embeddings -> match strictly against `enrolledStudentIds` for that course/section.
  - **Output:** Detected face count, matched students with confidence scores, unmatched face count, and suggested attendance draft (`present` / `absent` / `needs_review`).
  - **Note:** Final attendance submission continues to flow through the faculty-confirmed AcademicCore workflow.

### 4. Enrollment Status Check (PLANNED)
- `GET /api/v1/enroll/status?subjectId=...&section=...`
  - Returns boolean enrollment readiness per student in the authorized roster.

## Planned Error Standards

- `400 Bad Request`: Invalid image format, multiple faces in single-enrollment mode, or malformed payload.
- `401 Unauthorized`: Missing or invalid Firebase auth token.
- `403 Forbidden`: User is not assigned to the requested subject/section.
- `422 Unprocessable Entity`: Image fails quality, lighting, or face-detection thresholds.
- `503 Service Unavailable`: Face engine models not loaded or service degraded.
