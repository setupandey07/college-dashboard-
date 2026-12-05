# AcademicCore Face Engine — API Design

Base prefix: `/api/v1`  
Authentication: Required (`Authorization: Bearer <signed_jwt>`) on all routes except `GET /api/v1/health`.  
Correlation Header: `X-Correlation-ID` accepted/generated and echoed on all responses.  
Error schema:

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable message without internal stack traces"
  }
}
```

## Implemented Endpoints (Phase 1, Phase 3A & Phase 3B)

### 1. Service Health Check
- **Route:** `GET /api/v1/health`
- **Response (`200 OK`):**
  ```json
  {
    "status": "ok",
    "service": "academiccore-face-engine",
    "version": "0.1.0"
  }
  ```

### 2. Detect Faces (YuNet + 5-Point Landmarks)
- **Route:** `POST /api/v1/face/detect`
- **Content-Type:** `multipart/form-data`
- **Form fields:**
  - `file` (required): JPEG, PNG, or WEBP image (max 10 MB default)
  - `score_threshold` (optional float `0.05..0.99`)
- **Response (`200 OK`):** Returns image dimensions, `face_count`, `faces[]` (`face_index`, `bbox: {x, y, w, h}`, `detector_score`, `landmarks: {right_eye, left_eye, nose_tip, right_mouth, left_mouth}`), `processing_ms`, and `model` (`face_detection_yunet_2026may`). Returns `face_count: 0, faces: []` if no face is present.

### 3. Extract Embedding Metadata (SFace 128-D, CPU)
- **Route:** `POST /api/v1/face/embedding`
- **Content-Type:** `multipart/form-data`
- **Form fields:** `file` (required image)
- **Security Contract:** Never exposes raw `128-D` embedding vectors or raw face crops in responses (`raw_vectors_exposed: false`).
- **Response (`200 OK`):** Returns `image_width`, `image_height`, `face_count`, `embeddings[]` (`face_index`, `bbox`, `detector_score`, `embedding_dim: 128`, `l2_norm`, `normalized: true`, `model_id: "face_recognition_sface_2021dec"`, `execution_provider: "CPUExecutionProvider"`, `alignment_size: [112, 112]`), and `processing_ms`.

### 4. Match Detected Faces (Cosine 1:N Against Temporary Synthetic Test Store)
- **Route:** `POST /api/v1/face/match`
- **Content-Type:** `multipart/form-data`
- **Form fields:**
  - `file` (required image)
  - `top_k` (optional int `1..10`, default `3`)
- **Response (`200 OK`):** Returns `matches[]` with:
  - `status`: `"MATCHED" | "UNCERTAIN" | "UNKNOWN"`
  - `matched_student_id`: `SYNTH-*` or `null`
  - `similarity_score`: raw cosine similarity (`is_calibrated_probability: false`)
  - `duplicate_conflict`: `true` if downgraded to prevent 1-to-many student assignment within one image
  - `status_reason` and top `candidates[]`
  - `thresholds`: `{high, low, margin_min, is_calibrated_probability: false}`

### 5. Analyze Group Photograph (Phase 3B + Phase 4A RBAC)
- **Route:** `POST /api/v1/group-photo/analyze`
- **Content-Type:** `multipart/form-data`
- **Form fields:**
  - `file` (required image, up to 20 MB / 48 MP default)
  - `section_id`, `department_id` (optional scope claims validated against `FACULTY` / `HOD` token scope)
  - `use_tiling` (bool, default `true`), `tile_width` (int), `tile_height` (int), `overlap_ratio` (float), `max_image_side` (int), `score_threshold` (float), `iou_threshold` (float), `top_k` (int `1..10`, default `3`)
- **Security & Concurrency Contract:** Requires `group:analyze` permission, per-identity rate limiting (`15 rpm`), in-memory decode, threadpool offload under bounded concurrency semaphore (`max_concurrent_group_analyses`), zero raw embeddings/paths (`raw_vectors_exposed: false`), and never marks attendance (`attendance_marked: false`).
- **Response (`200 OK`):** Returns `processing_id`, original & working image dimensions, `tile_count`, `total_detected_faces`, `unique_detected_faces`, `duplicate_detections_removed`, per-face `bbox`, `quality` (`USABLE | LOW_QUALITY | UNUSABLE` + indicators + `reasons`), `match_status` (`MATCHED | UNCERTAIN | UNKNOWN`), `candidate_student_id`, `stage_timings_ms`, and `processing_ms`.

### 6. Authentication & RBAC Introspection Routes (Phase 4A)
- `GET /api/v1/auth/me` — Returns verified `{user_id, role, department_id, assigned_section_ids, permissions, expires_at, correlation_id}`.
- `GET /api/v1/auth/policy` — Requires `ADMIN` (`system:configure`); returns non-secret active RBAC matrix and rate-limit config.
- `GET /api/v1/auth/students/{student_id}/self-status` — Requires `attendance:self_read`; enforces `student_id == token.sub` for `STUDENT` role (`403 CROSS_STUDENT_ACCESS_DENIED`).

### 7. Consented Encrypted Student Enrollment Routes (Phase 4B, Synthetic IDs Only)
- `GET /api/v1/enrollments/identities` (`enrollment:read`) — Returns caller-scoped synthetic student identities paired with consent/vault metadata (zero embeddings).
- `POST /api/v1/enrollments` (`enrollment:write` + scope) — Multi-sample upload (`1..5` USABLE photos), requires `consent_granted=true`, encrypts 128-D SFace vectors with AES-256-GCM (`409` on duplicate ID/biometric).
- `PUT /api/v1/enrollments/{student_id}` (`enrollment:write` + scope) — Replaces or appends verified samples for an active consented enrollment.
- `GET /api/v1/enrollments/{student_id}` (`enrollment:read` or self) — Returns consent metadata and `vault_template_present` verification flag.
- `POST /api/v1/enrollments/{student_id}/withdraw-consent` (`enrollment:write` or self) — Marks consent `WITHDRAWN` and purges encrypted template immediately.
- `DELETE /api/v1/enrollments/{student_id}` (`enrollment:delete` + scope) — Purges encrypted template from vault and marks `deletion_status=DELETED`.

### Common Error Responses
- `401 AUTHENTICATION_REQUIRED`, `INVALID_TOKEN`, `TOKEN_EXPIRED`
- `403 INSUFFICIENT_PERMISSIONS`, `CROSS_SECTION_ACCESS_DENIED`, `CROSS_DEPARTMENT_ACCESS_DENIED`, `CROSS_STUDENT_ACCESS_DENIED`
- `409 ENROLLMENT_ALREADY_EXISTS`, `DUPLICATE_BIOMETRIC_IDENTITY`
- `422 CONSENT_REQUIRED`, `INVALID_STUDENT_IDENTITY`, `NO_FACE_DETECTED`, `MULTIPLE_FACES_IN_ENROLLMENT_IMAGE`, `INSUFFICIENT_FACE_QUALITY`
- `429 RATE_LIMIT_EXCEEDED`
- `503 AUTH_NOT_CONFIGURED`, `KEY_MANAGEMENT_NOT_CONFIGURED`, `INVALID_ENCRYPTION_KEY`, `MODEL_NOT_FOUND`, `INVALID_MODEL_FILE`

---

## Planned Endpoints (Future Phases — Not Implemented in Phase 3A/3B)

- `POST /api/v1/enroll` (Phase 4+: authenticated teacher/admin enrollment integrated with AcademicCore DB)
- `POST /api/v1/attendance/submit` (Phase 5: faculty-reviewed attendance draft submission)
