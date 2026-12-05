from __future__ import annotations

import base64
import json
import os
from pathlib import Path

import numpy as np
import pytest

from app.config.settings import Settings
from app.core.exceptions import AppError
from app.repositories.encrypted_biometric_repository import EncryptedBiometricRepository
from app.security.key_manager import BiometricAesGcmCipher, EncryptedBlob, EnvBiometricKeyProvider


def _b64_key(byte_val: int) -> str:
    return base64.b64encode(bytes([byte_val]) * 32).decode("ascii")


def test_encrypted_vault_encrypts_decrypts_and_rotates_keys(tmp_path: Path) -> None:
    key_v1 = _b64_key(0x11)
    key_v2 = _b64_key(0x22)

    settings_v1 = Settings(
        biometric_master_key_b64=key_v1,
        biometric_active_key_id="kek-v1",
        biometric_vault_storage_dir=str(tmp_path / "vault"),
    )
    repo_v1 = EncryptedBiometricRepository(
        storage_dir=settings_v1.biometric_vault_storage_dir,
        key_provider=EnvBiometricKeyProvider(settings_v1),
    )

    vec = np.zeros(128, dtype=np.float32)
    vec[0] = 0.6
    vec[1] = 0.8

    saved = repo_v1.save_enrollment(
        student_id="SYNTH-CSE-3A-01",
        department_id="CSE",
        section_id="CS-3A",
        embeddings=[vec],
        consent_policy_version="v1.0-synthetic-pilot",
        granted_by="fac_1",
    )
    assert saved.consent_status == "GRANTED"
    assert saved.key_id == "kek-v1"
    assert saved.vault_template_present is True

    # Confirm ciphertext file on disk does not contain plaintext float values or unencrypted embeddings
    vault_text = (tmp_path / "vault" / "vault_templates.json").read_text(encoding="utf-8")
    meta_text = (tmp_path / "vault" / "consent_metadata.json").read_text(encoding="utf-8")
    assert "ciphertext_b64" in vault_text
    assert "embeddings" not in vault_text
    assert "ciphertext_b64" not in meta_text
    assert "nonce_b64" not in meta_text

    # Decryption recovers exact normalized vector
    recovered = repo_v1.get_active_student_vectors("SYNTH-CSE-3A-01")
    assert len(recovered) == 1
    assert np.allclose(recovered[0], vec, atol=1e-6)

    # Rotate keys from kek-v1 -> kek-v2 using key ring
    settings_v2 = Settings(
        biometric_master_key_b64=key_v2,
        biometric_active_key_id="kek-v2",
        biometric_previous_keys_b64={"kek-v1": key_v1},
        biometric_vault_storage_dir=str(tmp_path / "vault"),
    )
    repo_v2 = EncryptedBiometricRepository(
        storage_dir=settings_v2.biometric_vault_storage_dir,
        key_provider=EnvBiometricKeyProvider(settings_v2),
    )
    rotated = repo_v2.rotate_encryption_keys()
    assert rotated == 1
    meta_after = repo_v2.get_metadata("SYNTH-CSE-3A-01")
    assert meta_after is not None and meta_after.key_id == "kek-v2"

    # Drop v1 entirely and verify v2 still decrypts cleanly
    settings_v2_only = Settings(
        biometric_master_key_b64=key_v2,
        biometric_active_key_id="kek-v2",
        biometric_vault_storage_dir=str(tmp_path / "vault"),
    )
    repo_v2_only = EncryptedBiometricRepository(
        storage_dir=settings_v2_only.biometric_vault_storage_dir,
        key_provider=EnvBiometricKeyProvider(settings_v2_only),
    )
    recovered_v2 = repo_v2_only.get_active_student_vectors("SYNTH-CSE-3A-01")
    assert np.allclose(recovered_v2[0], vec, atol=1e-6)


def test_invalid_key_aad_tamper_and_fail_closed_behavior(tmp_path: Path) -> None:
    # Missing key fails closed
    repo_nokey = EncryptedBiometricRepository(
        storage_dir=tmp_path / "vault_nokey",
        key_provider=EnvBiometricKeyProvider(Settings(biometric_master_key_b64=None)),
    )
    with pytest.raises(AppError) as exc_missing:
        repo_nokey.save_enrollment(
            student_id="SYNTH-CSE-3A-01",
            department_id="CSE",
            section_id="CS-3A",
            embeddings=[np.ones(128, dtype=np.float32)],
            consent_policy_version="v1.0",
            granted_by="fac_1",
        )
    assert exc_missing.value.error_code == "KEY_MANAGEMENT_NOT_CONFIGURED"

    # Malformed short key fails closed
    bad_provider = EnvBiometricKeyProvider(
        Settings(biometric_master_key_b64=base64.b64encode(b"short-key").decode("ascii"))
    )
    with pytest.raises(AppError) as exc_bad:
        bad_provider.get_active_key()
    assert exc_bad.value.error_code == "INVALID_ENCRYPTION_KEY"

    # Wrong key or swapped AAD fails GCM authentication tag verification
    valid_key = _b64_key(0x55)
    wrong_key = _b64_key(0x99)
    cipher_good = BiometricAesGcmCipher(
        EnvBiometricKeyProvider(Settings(biometric_master_key_b64=valid_key))
    )
    cipher_wrong = BiometricAesGcmCipher(
        EnvBiometricKeyProvider(Settings(biometric_master_key_b64=wrong_key))
    )
    blob = cipher_good.encrypt_bytes(
        b"secret-vector",
        student_id="SYNTH-CSE-3A-01",
        department_id="CSE",
        section_id="CS-3A",
        template_version="v1",
    )
    with pytest.raises(AppError) as exc_wrong_key:
        cipher_wrong.decrypt_bytes(
            blob,
            student_id="SYNTH-CSE-3A-01",
            department_id="CSE",
            section_id="CS-3A",
            template_version="v1",
        )
    assert exc_wrong_key.value.error_code == "BIOMETRIC_DECRYPTION_FAILED"

    with pytest.raises(AppError) as exc_aad:
        cipher_good.decrypt_bytes(
            blob,
            student_id="SYNTH-CSE-3A-02",  # tampered student AAD!
            department_id="CSE",
            section_id="CS-3A",
            template_version="v1",
        )
    assert exc_aad.value.error_code == "BIOMETRIC_DECRYPTION_FAILED"


def test_consent_withdrawal_and_verified_deletion_purge_vault(tmp_path: Path) -> None:
    repo = EncryptedBiometricRepository(
        storage_dir=tmp_path / "vault_del",
        key_provider=EnvBiometricKeyProvider(Settings(biometric_master_key_b64=_b64_key(0x33))),
    )
    vec = np.ones(128, dtype=np.float32) / np.sqrt(128.0)
    repo.save_enrollment(
        student_id="SYNTH-CSE-3A-01",
        department_id="CSE",
        section_id="CS-3A",
        embeddings=[vec],
        consent_policy_version="v1.0",
        granted_by="fac_1",
    )

    withdrawn = repo.withdraw_consent("SYNTH-CSE-3A-01")
    assert withdrawn.consent_status == "WITHDRAWN"
    assert withdrawn.deletion_status == "DELETED"
    assert withdrawn.vault_template_present is False
    assert repo.list_active_references() == []

    # Re-enroll and verify explicit deletion removes vault ciphertext entry
    repo.save_enrollment(
        student_id="SYNTH-CSE-3A-02",
        department_id="CSE",
        section_id="CS-3A",
        embeddings=[vec],
        consent_policy_version="v1.0",
        granted_by="fac_1",
    )
    deleted = repo.delete_enrollment("SYNTH-CSE-3A-02")
    assert deleted.enrollment_status == "DELETED"
    assert deleted.deletion_status == "DELETED"
    assert deleted.vault_template_present is False
    vault_data = json.loads((tmp_path / "vault_del" / "vault_templates.json").read_text(encoding="utf-8"))
    assert "SYNTH-CSE-3A-02" not in vault_data["records"]
