# Phase 4A — Security Architecture & Biometric Data Protection Design

## 1. Security Defense Layers

1. **Network & Middleware Layer (`app/main.py`)**
   - Correlation ID middleware assigns/validates `X-Correlation-ID` (`^[A-Za-z0-9._-]{8,64}$` or `req_<hex>`) on every HTTP request, binds it into thread-local `contextvars` for JSON logs, and returns `X-Correlation-ID` on every response.
   - Strict CORS allowlist (`CORS_ORIGINS`; wildcard `*` explicitly rejected in `Settings`).
2. **Authentication & Fail-Closed Guard (`app/security/auth.py`, `app/security/rbac.py`)**
   - Every `/api/v1/auth/*`, `/api/v1/face/*`, and `/api/v1/group-photo/*` route enforces Bearer JWT validation. Missing `AUTH_JWT_SECRET` fails closed with HTTP `503 AUTH_NOT_CONFIGURED`.
   - `GET /api/v1/health` remains minimal and public (`status`, `service`, `version`), returning zero configuration secrets.
3. **Server-Side RBAC & Data-Scope Enforcement (`app/security/rbac.py`)**
   - Validates fine-grained permissions per role (`ADMIN`, `HOD`, `FACULTY`, `STUDENT`) and enforces section (`CS-3A`), department (`CSE`), and student self-only scopes server-side.
4. **Compute & Upload Abuse Protection (`app/utils/image_io.py`, `app/security/rate_limit.py`, `engine_registry.py`)**
   - Per-identity sliding-window rate limiting (`60 rpm` face endpoints, `15 rpm` group-photo endpoint -> HTTP `429 RATE_LIMIT_EXCEEDED`).
   - Streamed size validation (`10 MB` single, `20 MB` group), magic-byte validation, pre-decode PNG/JPEG/WEBP header dimension check (`max 8192`, `48 MP` ceiling), bounded threadpool concurrency semaphore (`2`), and `250`-face per-photo cap.
5. **Biometric-Free Structured Audit Logging (`app/security/audit.py`, `app/core/logging.py`)**
   - Emits JSON `security_event` logs (`AUTH_FAILURE`, `AUTHZ_DENIED`, `RATE_LIMIT_EXCEEDED`, `BIOMETRIC_ENDPOINT_ACCESS`, `IDENTITY_INSPECTED`, `RBAC_POLICY_READ`, `STUDENT_SELF_STATUS_READ`) containing correlation ID, actor identity/role, endpoint, and outcome—zero raw tokens, photos, or 128-D embeddings.

---

## 2. Production Biometric Data Security Design (Blueprint for Future Phase 4B/5)

> **Phase 4A Scope Boundary:** No real student enrollment or biometric persistence is implemented in Phase 4A. The specifications below define the mandatory architecture required before storing any real biometric template.

### A. Encrypted Biometric Template Storage
- **What is Stored:** L2-normalized `128-D float32` (`512 bytes`) SFace template payload + non-PII `template_version` (`sface_2021dec_v1`), `consent_record_id`, `created_at`, `updated_at`.
- **What is NOT Stored:** Raw classroom photos and raw enrollment face crops are discarded in RAM immediately after quality + embedding extraction unless an explicit short-lived opt-in dispute window is approved.
- **At-Rest Envelope Encryption:** Each template serialized and encrypted with **AES-256-GCM** using a per-institution/per-tenant Data Encryption Key (`DEK`) wrapped by a Key Encryption Key (`KEK`) inside KMS/HSM (Envelope Encryption), bound to Associated Authenticated Data (`AAD = student_id | department_id | model_id | version`) to prevent cross-student template swapping attacks!

### B. Encryption Key Management & Rotation
- Separate signing secret (`AUTH_JWT_SECRET` / OIDC JWKS) from biometric encryption `KEK`/`DEK`.
- Inject KMS key URI or HSM reference strictly via secret manager / server env (never committed in `.env`, never bundled in Vite frontend).
- Support `key_version` metadata on every encrypted template row to enable zero-downtime periodic key rotation (`90–180 days`).

### C. Consent Records & Enrollment Authorization
- Every enrollment action must link to a verifiable signed **ConsentRecord**: `{consent_id, student_id, consent_version, granted_at, status: "GRANTED" | "REVOKED", withdrawn_at}`.
- Pre-check `consent.status == "GRANTED"` inside transactional enrollment and matching queries; revoked students are immediately excluded from matching candidate pools and queued for template erasure.
- Only authorized `ADMIN` or assigned `FACULTY`/`OPERATOR` identities (with logged audit record) may trigger future enrollment; students cannot self-enroll unverified photos into academic attendance galleries.

### D. Template Versioning, Retention & Deletion
- **Template Versioning:** Tag every template with `model_id` (`face_recognition_sface_2021dec`), `alignment_spec` (`5pt_112x112_v1`), and `key_version`. Prevent cross-version cosine comparisons silently mixing incompatible embedding spaces.
- **Retention Policy:** Classroom analysis outputs expire after configurable institutional audit windows; student templates persist ONLY while actively enrolled AND consented (`graduated / withdrawn -> automated purge job`).
- **Cryptographic Deletion / Right to Erasure:** Deleting or revoking a student's biometric profile purges ciphertext templates across primary storage + backups/caches on schedule and emits an immutable non-PII `TEMPLATE_DELETED` audit record.

### E. Access Auditing
- Every decrypt/load/match/enroll/delete event appends an immutable audit log entry `{timestamp, correlation_id, actor_uid, actor_role, course_id, section_id, action, result}` (retaining zero pixel data or raw floats).
