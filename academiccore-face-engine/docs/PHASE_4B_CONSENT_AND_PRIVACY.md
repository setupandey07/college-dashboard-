# Phase 4B — Biometric Consent & Privacy Controls

## 1. Explicit Consent Enforcement

- Uploading one or more face photographs **never implies consent**.
- `POST /api/v1/enrollments` and `PUT /api/v1/enrollments/{student_id}` require `consent_granted=true` (`422 CONSENT_REQUIRED` otherwise).
- [StudentRegistrationPage.tsx](file:///c:/Users/LENOVO/Downloads/dashboard/academiccore-face-engine/frontend/src/pages/StudentRegistrationPage.tsx) defaults the consent checkbox to unchecked and binds each submission to an explicit policy version (`v1.0-synthetic-pilot`).

## 2. Tracked Consent & Lifecycle Fields

Every student record persists:
- `student_id` (`SYNTH-*` test identifier)
- `consent_status` (`GRANTED` | `WITHDRAWN`)
- `consent_timestamp` & `consent_policy_version`
- `consent_granted_by` (`AuthenticatedUser.user_id`)
- `withdrawal_timestamp`
- `enrollment_timestamp` & `updated_timestamp`
- `template_version` & `key_id`
- `enrollment_status` (`ACTIVE` | `WITHDRAWN` | `DELETED`)
- `deletion_status` (`NOT_DELETED` | `DELETED`) & `deleted_at`

## 3. Consent Withdrawal & Right to Erasure

- Students (for their own `student_id`) or authorized faculty/admin operators may call `POST /api/v1/enrollments/{student_id}/withdraw-consent`.
- Withdrawal immediately purges the student's ciphertext entry from `vault_templates.json` and flips `consent_status=WITHDRAWN`, `enrollment_status=WITHDRAWN`, `deletion_status=DELETED`.
- Matching queries (`list_active_references()`) enforce `consent_status == "GRANTED"`, `enrollment_status == "ACTIVE"`, and `deletion_status == "NOT_DELETED"`, ensuring withdrawn or deleted students immediately stop matching in `/api/v1/face/match` and `/api/v1/group-photo/analyze`.
- Security audit events (`ENROLLMENT_CREATED`, `ENROLLMENT_UPDATED`, `CONSENT_WITHDRAWN`, `ENROLLMENT_DELETED`) log actor metadata only—never raw encryption keys, tokens, images, or embeddings.
