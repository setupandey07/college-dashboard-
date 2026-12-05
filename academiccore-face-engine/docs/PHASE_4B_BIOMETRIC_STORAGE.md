# Phase 4B — Encrypted Biometric Template Storage & Key Management

## 1. Cryptographic Design (`app/security/key_manager.py`)

- **Cipher:** `AES-256-GCM` authenticated encryption via `cryptography==46.0.7` (`cryptography.hazmat.primitives.ciphers.aead.AESGCM`).
- **Key Provider Interface (`BiometricKeyProvider`):**
  - Decouples storage from secret injection; currently backed by `EnvBiometricKeyProvider` reading `BIOMETRIC_MASTER_KEY_B64` (exact 32 bytes base64), `BIOMETRIC_ACTIVE_KEY_ID`, and optional `BIOMETRIC_PREVIOUS_KEYS_B64` historical key ring.
  - **Fail-Closed Policy:** Unset, blank, or malformed keys raise HTTP `503 KEY_MANAGEMENT_NOT_CONFIGURED` / `INVALID_ENCRYPTION_KEY`. No plaintext fallback exists. Never hardcode keys in source or `.env.example`.
- **Authenticated Associated Data (AAD) & Nonce:**
  - Fresh 96-bit CSPRNG nonce (`os.urandom(12)`) per encryption.
  - AAD binds `student_id | department_id | section_id | template_version | key_id`, causing AES-GCM authentication to fail (`500 BIOMETRIC_DECRYPTION_FAILED`) if ciphertext is swapped between students or tampered with.

## 2. Physical Separation of Biometric Vault vs. Consent Metadata (`encrypted_biometric_repository.py`)

| File (under gitignored `storage/biometric_vault/`) | Contents | Exposed to Standard Profile Reads? |
| --- | --- | --- |
| `consent_metadata.json` | `student_id`, `department_id`, `section_id`, `consent_status`, `consent_timestamp`, `consent_policy_version`, `consent_granted_by`, `withdrawal_timestamp`, `enrollment_timestamp`, `updated_timestamp`, `template_version`, `key_id`, `sample_count`, `enrollment_status`, `deletion_status`, `deleted_at` | Metadata only (zero floats/vectors) |
| `vault_templates.json` | Encrypted AES-256-GCM blobs (`nonce_b64`, `ciphertext_b64`, `key_id`, `template_version`) | Never serialized in API responses |

## 3. Versioning, Rotation, and Verified Deletion

- **Template Versioning:** All Phase 4B templates carry `template_version = "sface_2021dec_5pt112_v1"`.
- **Key Rotation:** `EncryptedBiometricRepository.rotate_encryption_keys()` decrypts older ciphertext using `biometric_previous_keys_b64` and re-encrypts atomically under `biometric_active_key_id`.
- **Verified Deletion:** Both `withdraw_consent()` and `delete_enrollment()` delete the student key from `vault_templates.json`, perform atomic `os.replace`, re-read `vault_templates.json` to assert absence (`DELETION_VERIFICATION_FAILED` otherwise), and record `vault_template_present = false`.
- **No Raw Photo Storage:** Enrollment photos are decoded purely in RAM and discarded immediately after embedding generation.
