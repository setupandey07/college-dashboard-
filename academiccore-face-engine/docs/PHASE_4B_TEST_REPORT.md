# Phase 4B — Security & Enrollment Test Report

**Branch:** `feature/academiccore-face-engine`  
**Suites Executed:**
- Unit: `tests/unit/test_encrypted_vault.py` + all Phase 3A–3B unit suites
- Integration: `tests/integration/test_enrollment_api.py` + all Phase 1–4A integration suites
- Frontend: `npm --prefix academiccore-face-engine\frontend run lint` & `build`

---

## 1. Covered Phase 4B Test Cases (All Passed)

1. **Unauthorized Enrollment:** Missing auth (`401`), `STUDENT` (`403`), and `HOD` (`403`) rejected cleanly.
2. **Cross-Section Access Denial:** `CS-3A` faculty rejected (`403 CROSS_SECTION_ACCESS_DENIED`) when targeting `SYNTH-CSE-3B-01`; scoped roster hides other sections/departments.
3. **Missing Consent:** `consent_granted=false` with valid photo upload rejected (`422 CONSENT_REQUIRED`).
4. **Invalid Student Identity:** Non-synthetic ID (`USN-2026-001`) rejected (`422 INVALID_STUDENT_IDENTITY`); unregistered ID rejected (`404 STUDENT_IDENTITY_NOT_FOUND`).
5. **Low-Quality & Invalid Face Photos:** Heavy blur (`422 INSUFFICIENT_FACE_QUALITY`) and zero-face image (`422 NO_FACE_DETECTED`) rejected cleanly.
6. **Encrypted Storage Verification:** Confirmed `vault_templates.json` contains AES-256-GCM ciphertext/nonce without plaintext vectors, separated from `consent_metadata.json`.
7. **Decryption Correctness & Key Rotation:** Exact 128-D vector recovery verified across both initial `kek-v1` and rotated `kek-v2`.
8. **Invalid / Missing Keys & AAD Tamper:** Unset/short keys fail closed (`503 KEY_MANAGEMENT_NOT_CONFIGURED` / `INVALID_ENCRYPTION_KEY`); wrong key or swapped `student_id` AAD raises `500 BIOMETRIC_DECRYPTION_FAILED`.
9. **Multi-Sample & Duplicate Enrollment:** Rejects re-enrollment of active ID (`409 ENROLLMENT_ALREADY_EXISTS`) and cross-ID same face (`409 DUPLICATE_BIOMETRIC_IDENTITY`).
10. **Enrollment Update:** `PUT /api/v1/enrollments/{student_id}` (`mode=append`) updates sample count (`2 -> 3`) and preserves original creation timestamp.
11. **Consent Withdrawal Verification:** Purges ciphertext blob (`vault_template_present=false`) and stops matching immediately (`UNKNOWN`).
12. **Verified Deletion:** `DELETE /api/v1/enrollments/{student_id}` removes ciphertext from `vault_templates.json` and marks `deletion_status=DELETED`.
13. **Zero Sensitive Leakage:** Responses & captured JSON audit logs contain zero AES keys, zero JWT secrets, zero raw images, and zero raw embeddings.
