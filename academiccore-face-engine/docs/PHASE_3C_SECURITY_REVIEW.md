# Phase 3C — Biometric Security & Privacy Audit

## 1. Audited Components

- `backend/app/config/settings.py`
- `backend/app/utils/image_io.py`
- `backend/app/utils/visualization.py`
- `backend/app/api/v1/endpoints/face.py`
- `backend/app/api/v1/endpoints/group_photo.py`
- `backend/app/repositories/test_enrollment_repository.py`
- `backend/app/core/exceptions.py` & `backend/app/core/logging.py`

---

## 2. Security & Privacy Review Matrix

| Control Area | Current Phase 3B/3C State | Verdict | Pre-Phase 4/5 Requirement |
| --- | --- | --- | --- |
| **Biometric Embedding Exposure** | `raw_vectors_exposed=False` on `/face/embedding` and `/group-photo/analyze`; raw 128-D vectors never returned in JSON or error bodies. | **PASS** | Retain non-exposure invariant across all public endpoints. |
| **Raw Photo Retention** | Pure in-memory decode (`cv2.imdecode` in `run_in_threadpool`); zero disk persistence or temp-file writes; no gallery photo copies saved. | **PASS** | Keep group photos ephemeral unless encrypted short-lived audit buffer is explicitly approved by policy. |
| **Structured Logging** | `logging.py` formats single-line JSON; endpoints log dimensions, tile count, face count, and latency only—zero base64/image bytes/embeddings logged. | **PASS** | Add `processing_id` + authenticated `actor_uid` audit trails for production. |
| **Upload & DoS Safeguards** | Streamed byte limits (`10 MB` single, `20 MB` group), magic-byte signature verification, pre-decode header dimension checks against decompression bombs (`48 MP`, `8192` side), max faces guard (`250`), bounded `asyncio.Semaphore(2)`. | **PASS** | Add reverse-proxy rate limiting (`429`) and HTTP request timeouts in staging. |
| **Temporary Enrollment Store** | `TestEnrollmentRepository` enforces `SYNTH-*` regex IDs, stores 128-D normalized vectors only under gitignored local storage with 24h TTL (`purge_expired`). | **PASS (Test Scope Only)** | Replace with access-controlled encrypted persistent storage before real student enrollment; disallow `SYNTH-*` mock store in production mode. |
| **API Access Control / AuthN & AuthZ** | **No Firebase ID Token / JWT verification or RBAC** on `/api/v1/face/*` or `/api/v1/group-photo/analyze` (local development isolation only). | **BLOCKING GAP FOR PHASE 4/5** | Enforce verified Firebase/OIDC faculty/admin auth, course-ownership checks, and role validation before Phase 4 integration. |
| **Swagger / OpenAPI Exposure** | `DOCS_ENABLED=true` by default (`settings.py`). | **NEEDS HARDENING** | Set `DOCS_ENABLED=false` automatically when `ENVIRONMENT=production`. |
| **Consent & Erasure Workflow** | No student consent ledger, withdrawal trigger, or cascading template erasure workflow exists yet. | **BLOCKING GAP FOR PHASE 4/5** | Implement verifiable consent flag + student template revocation/deletion endpoint before storing any real student embedding. |

---

## 3. Summary Assessment

All Phase 3 core memory/privacy invariants hold (`no raw photo retention`, `no vector leakage`, `no root Firestore coupling`, `no stack trace leaks`). However, **API authentication, RBAC course scoping, encrypted template storage, and student consent/erasure workflows are mandatory prerequisites before Phase 4 enrollment or Phase 5 production integration**.
