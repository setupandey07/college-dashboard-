# Phase 4B — Secure Student Face Enrollment Architecture

## 1. End-to-End Enrollment Pipeline (`backend/app/services/enrollment_service.py`)

```text
Authorized Caller (JWT + RBAC)
  -> Resolve Trusted Identity (`SyntheticIdentityDirectory`, `SYNTH-*` only)
  -> Enforce Server-Side Section / Department Scope (`enforce_scope_access`)
  -> Enforce Per-User Rate Limit (`face/enroll`)
  -> Verify Explicit Consent (`consent_granted == true`, never implied by upload)
  -> Decode 1..5 Uploads Strictly In Memory (`image_io.py`)
  -> YuNet Single-Face Validation (`faces == 1` per image)
  -> Face Quality Assessment (`category == "USABLE"`; reject blurry/dark/small crops)
  -> SFace 128-D Normalized Embeddings + Intra-Batch Consistency Check
  -> Cross-Student Duplicate Identity Check (`cosine >= 0.72` -> `409`)
  -> AES-256-GCM Encryption + Separated Vault/Metadata Persistence
  -> Discard Raw Photos & Plaintext Embeddings from Memory
```

## 2. Trusted Identity Integration Interface (`identity_directory_service.py`)

- `IdentityDirectoryProvider` defines `get_identity(student_id)` and `list_identities()`.
- Phase 4B ships `SyntheticIdentityDirectory` scoped strictly to `SYNTH-*` synthetic IDs (`SYNTH-CSE-3A-01..03`, `SYNTH-CSE-3B-01`, `SYNTH-ECE-2A-01`). Non-synthetic IDs fail with `422 INVALID_STUDENT_IDENTITY`; unknown IDs fail with `404 STUDENT_IDENTITY_NOT_FOUND`.
- AcademicCore production integration in Phase 5 will implement this interface against the authorized institutional directory without altering enrollment or vault encryption logic.

## 3. Enrollment API Endpoints (`app/api/v1/endpoints/enrollment.py`)

| Route | Permission / Scope | Action |
| --- | --- | --- |
| `GET /api/v1/enrollments/identities` | `enrollment:read` + scoped filter | Lists authorized identities + non-biometric consent/vault metadata |
| `POST /api/v1/enrollments` | `enrollment:write` + section/dept | Creates consented encrypted multi-sample enrollment (`409` if already active) |
| `PUT /api/v1/enrollments/{student_id}` | `enrollment:write` + section/dept | Replaces or appends up to `5` verified samples for an active enrollment |
| `GET /api/v1/enrollments/{student_id}` | `enrollment:read` (scoped) or self | Returns consent metadata + `vault_template_present` (never embeddings) |
| `POST /api/v1/enrollments/{student_id}/withdraw-consent` | `enrollment:write` (scoped) or `STUDENT` self | Marks consent `WITHDRAWN` and purges encrypted vault template immediately |
| `DELETE /api/v1/enrollments/{student_id}` | `enrollment:delete` (scoped) | Purges vault ciphertext and verifies deletion (`deletion_status=DELETED`) |
