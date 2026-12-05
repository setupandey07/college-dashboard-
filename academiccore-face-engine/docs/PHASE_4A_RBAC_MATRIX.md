# Phase 4A — Role-Based Access Control (RBAC) Matrix

All permissions below are defined in `Settings.rbac_role_permissions` (`backend/app/config/settings.py`) and enforced server-side via `require_permissions(...)` and `enforce_scope_access(...)` (`backend/app/security/rbac.py`).

## 1. Permission Matrix by Role

| Permission / Endpoint | `ADMIN` | `HOD` | `FACULTY` | `STUDENT` | Enforcement Scope |
| --- | :---: | :---: | :---: | :---: | --- |
| `GET /api/v1/health` | Public | Public | Public | Public | Minimal status payload only (no secrets) |
| `GET /api/v1/auth/me` | Allow | Allow | Allow | Allow | Returns caller's verified identity & resolved permissions |
| `GET /api/v1/auth/policy` (`system:configure`) | Allow | Deny (403) | Deny (403) | Deny (403) | System configuration & policy inspection |
| `POST /api/v1/face/detect` (`face:detect`) | Allow | Allow (Dept) | Allow (Section) | Deny (403) | Biometric preprocessing; scoped when section/dept supplied |
| `POST /api/v1/face/embedding` (`face:embedding`) | Allow | Deny (403) | Allow (Section) | Deny (403) | Restricted to authorized enrollment/pipeline operators |
| `POST /api/v1/face/match` (`face:match`) | Allow | Allow (Dept) | Allow (Section) | Deny (403) | 1:N matching; cross-section denied (403) |
| `POST /api/v1/group-photo/analyze` (`group:analyze`) | Allow | Allow (Dept) | Allow (Section) | Deny (403) | Classroom group analysis; cross-section/dept denied (403) |
| `GET /api/v1/auth/students/{id}/self-status` (`attendance:self_read`) | Allow | Deny (403)* | Deny (403)* | Allow (Self Only) | `STUDENT` denied (403) if `{id} != token.sub` |

*\*Note: Under default `rbac_role_permissions`, `attendance:self_read` is assigned to `ADMIN` and `STUDENT` cleanly demonstrating least-privilege separation; roles can be customized via `RBAC_ROLE_PERMISSIONS` environment configuration.*

---

## 2. Server-Side Scope Isolation Rules (`enforce_scope_access`)

- **Cross-Section Isolation (`FACULTY`):** When `section_id` is supplied, it must exist in `user.assigned_section_ids`, otherwise HTTP `403 CROSS_SECTION_ACCESS_DENIED` + `AUTHZ_DENIED` audit log.
- **Cross-Department Isolation (`HOD`):** When `department_id` is supplied, it must match `user.department_id`, otherwise HTTP `403 CROSS_DEPARTMENT_ACCESS_DENIED`. If `user.assigned_section_ids` is non-empty on an `HOD` token, `section_id` must also fall inside that list.
- **Self-Only Student Isolation (`STUDENT`):** `target_student_id` must match `user.user_id` (`sub`), otherwise HTTP `403 CROSS_STUDENT_ACCESS_DENIED`. Students cannot access any biometric face detection, embedding, or group-photo route.
- **Frontend Role Boundary:** [Sidebar.tsx](file:///c:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/frontend/src/components/layout/Sidebar.tsx) and [PermissionGateNotice.tsx](file:///c:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/frontend/src/components/common/PermissionGateNotice.tsx) surface UX cues only and never act as a security control.
