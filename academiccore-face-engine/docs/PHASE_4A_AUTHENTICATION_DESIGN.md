# Phase 4A — Authentication Design & AcademicCore Integration Contract

## 1. Design Summary

Authentication is implemented in `backend/app/security/auth.py` and `backend/app/security/rbac.py` behind a clean `TokenVerifier` protocol so AcademicCore can supply signed session assertions today via HS256 JWTs or plug in a Firebase/OIDC RS256 adapter cleanly in Phase 4B/5.

### Verified Identity Model (`AuthenticatedUser`)
- `user_id` (`sub`): immutable caller subject identifier
- `role` (`role`): one of `ADMIN`, `HOD`, `FACULTY`, `STUDENT`
- `department_id`: optional authorized academic department code (required for `HOD` cross-department checks)
- `assigned_section_ids`: tuple of class/section IDs assigned to a `FACULTY` instructor or scoped `HOD`
- `token_id` (`jti`), `issued_at` (`iat`), `expires_at` (`exp`)
- `permissions`: immutable `frozenset[str]` resolved **server-side** from `Settings.rbac_role_permissions` (never trusted blindly from client claims!)

---

## 2. Token Validation & Failure Semantics

`HS256TokenVerifier.verify()` strictly validates:
1. Server configuration present (`AUTH_JWT_SECRET >= 16` chars, else HTTP `503 AUTH_NOT_CONFIGURED` — fail-closed).
2. Bearer header structure (`Authorization: Bearer <token>`, else HTTP `401 AUTHENTICATION_REQUIRED`).
3. 3-part JWS format, header `alg == "HS256"` (rejecting `alg=none`), constant-time `hmac.compare_digest` HMAC-SHA256 signature verification.
4. Exact issuer (`iss == AUTH_JWT_ISSUER`) and audience (`aud == AUTH_JWT_AUDIENCE`) matching.
5. `exp`, `iat`, optional `nbf` time window validation with bounded `AUTH_JWT_LEEWAY_SECONDS` (`10s` default):
   - Expired (`now >= exp + leeway`) -> HTTP `401 TOKEN_EXPIRED`
   - Tampered / malformed / invalid role or claims -> HTTP `401 INVALID_TOKEN`
6. No raw tokens, signatures, or server secrets are ever included in responses or JSON audit logs.

---

## 3. Environment Configuration Contract (`backend/.env.example`)

| Variable | Default / Required | Purpose |
| --- | --- | --- |
| `AUTH_JWT_SECRET` | **Unset (Required)** | Server-side HMAC signing secret (>=32 chars recommended in staging/prod) |
| `AUTH_JWT_ISSUER` | `academiccore-auth` | Expected token issuer (`iss`) |
| `AUTH_JWT_AUDIENCE` | `academiccore-face-engine` | Expected service audience (`aud`) |
| `AUTH_JWT_LEEWAY_SECONDS` | `10` | Clock skew tolerance (`0..120s`) |
| `AUTH_TOKEN_TTL_SECONDS` | `1800` | Default developer token TTL (`30m`) |
| `RBAC_ROLE_PERMISSIONS` | Built-in secure dict | JSON override for role-to-permission assignments |
| `RATE_LIMIT_ENABLED` | `true` | Toggle sliding-window API rate limiter |
| `RATE_LIMIT_REQUESTS_PER_MINUTE` | `60` | Per-identity limit for `/api/v1/face/*` |
| `GROUP_RATE_LIMIT_REQUESTS_PER_MINUTE` | `15` | Per-identity limit for `/api/v1/group-photo/analyze` |

---

## 4. AcademicCore Integration Requirements (Without Assuming Internal Contracts)

To integrate with the main AcademicCore application in Phase 4B/5 without coupling Firestore secrets into the face-engine client:
1. **Option A — AcademicCore BFF / Token Exchange:** AcademicCore's trusted backend verifies the user's primary login session, reads authoritative `{role, department_id, assigned_section_ids}` from AcademicCore's user directory, and mints short-lived audience-scoped JWTs (`aud = academiccore-face-engine`, `TTL <= 15–30 min`) signed for this service.
2. **Option B — Firebase / OIDC JWKS Verifier Adapter:** Implement a `TokenVerifier` adapter verifying IdP RS256 signatures against public JWKS/Firebase certificates, then hydrate authoritative `{role, department_id, assigned_section_ids}` from a trusted backend role resolver (never self-asserted custom client params).
3. **Frontend Zero-Secret Rule:** The Vite frontend stores verified session Bearer tokens in React memory only (never `localStorage`, zero signing secrets in JS bundle) and relies strictly on server responses for authorization decisions.
