from __future__ import annotations

import json
import os
import tempfile
import threading
from collections.abc import Set as AbstractSet
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Sequence

import numpy as np
from fastapi import status

from app.core.exceptions import AppError
from app.security.auth import normalize_department_code, normalize_section_code
from app.security.key_manager import BiometricAesGcmCipher, BiometricKeyProvider, EncryptedBlob
from app.services.face_matching_service import EnrolledReference

ConsentStatus = Literal["GRANTED", "WITHDRAWN"]
EnrollmentStatus = Literal["ACTIVE", "WITHDRAWN", "DELETED"]
DeletionStatus = Literal["NOT_DELETED", "DELETED"]
TEMPLATE_VERSION = "sface_2021dec_5pt112_v1"


@dataclass(frozen=True, slots=True)
class EnrollmentConsentRecord:
    """Separated non-biometric enrollment & consent ledger metadata (zero embeddings)."""

    student_id: str
    department_id: str
    section_id: str
    consent_status: ConsentStatus
    consent_timestamp: str
    consent_policy_version: str
    consent_granted_by: str
    withdrawal_timestamp: str | None
    enrollment_timestamp: str
    updated_timestamp: str
    template_version: str
    key_id: str
    sample_count: int
    enrollment_status: EnrollmentStatus
    deletion_status: DeletionStatus
    deleted_at: str | None
    vault_template_present: bool


class EncryptedBiometricRepository:
    """
    AES-256-GCM encrypted biometric vault separated from consent/profile metadata.

    Stores:
    - consent_metadata.json: non-biometric consent, policy, version, enrollment & deletion ledger.
    - vault_templates.json: AES-256-GCM encrypted 128-D embeddings bound to identity/version AAD.
    """

    def __init__(
        self,
        *,
        storage_dir: str | Path,
        key_provider: BiometricKeyProvider,
    ) -> None:
        self._storage_dir = Path(storage_dir)
        self._metadata_path = self._storage_dir / "consent_metadata.json"
        self._vault_path = self._storage_dir / "vault_templates.json"
        self._key_provider = key_provider
        self._cipher = BiometricAesGcmCipher(key_provider)
        self._lock = threading.RLock()

    @staticmethod
    def _read_json_map(path: Path) -> dict[str, dict]:
        if not path.exists():
            return {}
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise AppError(
                "Failed to read biometric repository storage.",
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                error_code="BIOMETRIC_STORAGE_READ_ERROR",
            ) from exc
        records = payload.get("records", {}) if isinstance(payload, dict) else {}
        return records if isinstance(records, dict) else {}

    def _write_json_map(self, path: Path, records: dict[str, dict]) -> None:
        self._storage_dir.mkdir(parents=True, exist_ok=True)
        serialized = json.dumps({"records": records}, indent=2)
        tmp_path: str | None = None
        try:
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=str(self._storage_dir),
                delete=False,
                suffix=".tmp",
            ) as tmp:
                tmp.write(serialized)
                tmp_path = tmp.name
            os.replace(tmp_path, path)
        finally:
            if tmp_path and os.path.exists(tmp_path):
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass

    @staticmethod
    def _to_metadata_record(
        raw: dict,
        *,
        vault_present: bool,
    ) -> EnrollmentConsentRecord:
        return EnrollmentConsentRecord(
            student_id=str(raw["student_id"]),
            department_id=str(raw["department_id"]),
            section_id=str(raw["section_id"]),
            consent_status=raw["consent_status"],
            consent_timestamp=str(raw["consent_timestamp"]),
            consent_policy_version=str(raw["consent_policy_version"]),
            consent_granted_by=str(raw["consent_granted_by"]),
            withdrawal_timestamp=raw.get("withdrawal_timestamp"),
            enrollment_timestamp=str(raw["enrollment_timestamp"]),
            updated_timestamp=str(raw["updated_timestamp"]),
            template_version=str(raw["template_version"]),
            key_id=str(raw["key_id"]),
            sample_count=int(raw["sample_count"]),
            enrollment_status=raw["enrollment_status"],
            deletion_status=raw["deletion_status"],
            deleted_at=raw.get("deleted_at"),
            vault_template_present=vault_present,
        )

    def has_key_configured(self) -> bool:
        """Return whether an active 256-bit encryption key is validly configured."""
        try:
            self._key_provider.get_active_key()
            return True
        except AppError:
            return False

    def has_any_vault_records(self) -> bool:
        """Return whether encrypted biometric vault contains stored entries."""
        with self._lock:
            return len(self._read_json_map(self._vault_path)) > 0

    def save_enrollment(
        self,
        *,
        student_id: str,
        department_id: str,
        section_id: str,
        embeddings: Sequence[np.ndarray],
        consent_policy_version: str,
        granted_by: str,
        preserve_created_timestamp: bool = False,
    ) -> EnrollmentConsentRecord:
        """Encrypt 128-D embeddings via AES-256-GCM and record separated consent ledger."""
        if not embeddings:
            raise AppError(
                "At least one validated embedding sample is required.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INVALID_EMBEDDING",
            )

        serialized_vectors: list[list[float]] = []
        for emb in embeddings:
            vec = np.asarray(emb, dtype=np.float32).reshape(-1)
            if vec.shape != (128,) or not np.all(np.isfinite(vec)):
                raise AppError(
                    "Enrollment requires valid 128-D normalized embeddings.",
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    error_code="INVALID_EMBEDDING",
                )
            norm = float(np.linalg.norm(vec))
            if norm <= 1e-8:
                raise AppError(
                    "Zero-norm embedding cannot be enrolled.",
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    error_code="INVALID_EMBEDDING",
                )
            unit = (vec / norm).astype(np.float32, copy=False)
            serialized_vectors.append([float(v) for v in unit.tolist()])

        plaintext = json.dumps(
            {
                "template_version": TEMPLATE_VERSION,
                "embedding_dim": 128,
                "embeddings": serialized_vectors,
            },
            separators=(",", ":"),
        ).encode("utf-8")

        # Fail closed cleanly before modifying metadata or vault files
        encrypted_blob = self._cipher.encrypt_bytes(
            plaintext,
            student_id=student_id,
            department_id=department_id,
            section_id=section_id,
            template_version=TEMPLATE_VERSION,
        )

        now_iso = datetime.now(timezone.utc).isoformat()
        with self._lock:
            metadata = self._read_json_map(self._metadata_path)
            vault = self._read_json_map(self._vault_path)
            existing = metadata.get(student_id)
            created_at = (
                str(existing["enrollment_timestamp"])
                if preserve_created_timestamp and existing and existing.get("enrollment_status") == "ACTIVE"
                else now_iso
            )

            vault[student_id] = {
                "student_id": student_id,
                "department_id": department_id,
                "section_id": section_id,
                "key_id": encrypted_blob.key_id,
                "template_version": TEMPLATE_VERSION,
                "nonce_b64": encrypted_blob.nonce_b64,
                "ciphertext_b64": encrypted_blob.ciphertext_b64,
                "sample_count": len(serialized_vectors),
                "updated_at": now_iso,
            }
            meta_entry = {
                "student_id": student_id,
                "department_id": department_id,
                "section_id": section_id,
                "consent_status": "GRANTED",
                "consent_timestamp": now_iso,
                "consent_policy_version": consent_policy_version,
                "consent_granted_by": granted_by,
                "withdrawal_timestamp": None,
                "enrollment_timestamp": created_at,
                "updated_timestamp": now_iso,
                "template_version": TEMPLATE_VERSION,
                "key_id": encrypted_blob.key_id,
                "sample_count": len(serialized_vectors),
                "enrollment_status": "ACTIVE",
                "deletion_status": "NOT_DELETED",
                "deleted_at": None,
            }
            metadata[student_id] = meta_entry
            self._write_json_map(self._vault_path, vault)
            self._write_json_map(self._metadata_path, metadata)

        return self._to_metadata_record(meta_entry, vault_present=True)

    def get_metadata(self, student_id: str) -> EnrollmentConsentRecord | None:
        """Return non-biometric enrollment & consent ledger metadata for student_id."""
        with self._lock:
            metadata = self._read_json_map(self._metadata_path)
            vault = self._read_json_map(self._vault_path)
            raw = metadata.get(student_id)
            if not raw:
                return None
            return self._to_metadata_record(raw, vault_present=student_id in vault)

    def list_metadata(self) -> list[EnrollmentConsentRecord]:
        """List all non-biometric enrollment & consent records without decrypting embeddings."""
        with self._lock:
            metadata = self._read_json_map(self._metadata_path)
            vault = self._read_json_map(self._vault_path)
            return [
                self._to_metadata_record(metadata[key], vault_present=key in vault)
                for key in sorted(metadata)
            ]

    def get_consent_metadata_map(
        self,
        student_ids: Sequence[str] | None = None,
    ) -> dict[str, EnrollmentConsentRecord]:
        """Return non-biometric consent metadata keyed by student_id without decrypting templates."""
        with self._lock:
            metadata = self._read_json_map(self._metadata_path)
            vault = self._read_json_map(self._vault_path)
            keys = sorted(set(student_ids)) if student_ids is not None else sorted(metadata)
            out: dict[str, EnrollmentConsentRecord] = {}
            for key in keys:
                raw = metadata.get(key)
                if raw is not None:
                    out[key] = self._to_metadata_record(raw, vault_present=key in vault)
            return out

    def _decrypt_student_vectors(self, meta_raw: dict, vault_raw: dict) -> list[np.ndarray]:
        blob = EncryptedBlob(
            key_id=str(vault_raw["key_id"]),
            nonce_b64=str(vault_raw["nonce_b64"]),
            ciphertext_b64=str(vault_raw["ciphertext_b64"]),
        )
        plaintext = self._cipher.decrypt_bytes(
            blob,
            student_id=str(meta_raw["student_id"]),
            department_id=str(meta_raw["department_id"]),
            section_id=str(meta_raw["section_id"]),
            template_version=str(vault_raw["template_version"]),
        )
        try:
            decoded = json.loads(plaintext.decode("utf-8"))
            raw_vectors = decoded["embeddings"]
            vectors = [np.asarray(v, dtype=np.float32) for v in raw_vectors]
        except Exception as exc:  # noqa: BLE001
            raise AppError(
                "Decrypted biometric payload structure is invalid.",
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                error_code="BIOMETRIC_DECRYPTION_FAILED",
            ) from exc

        for vec in vectors:
            if vec.shape != (128,) or not np.all(np.isfinite(vec)):
                raise AppError(
                    "Decrypted biometric vector failed integrity validation.",
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    error_code="BIOMETRIC_DECRYPTION_FAILED",
                )
        return vectors

    def get_active_student_vectors(self, student_id: str) -> list[np.ndarray]:
        """Decrypt active consented embeddings for one student (fail closed on missing consent/key)."""
        with self._lock:
            metadata = self._read_json_map(self._metadata_path)
            vault = self._read_json_map(self._vault_path)
            meta = metadata.get(student_id)
            v_item = vault.get(student_id)
            if (
                not meta
                or not v_item
                or meta.get("consent_status") != "GRANTED"
                or meta.get("enrollment_status") != "ACTIVE"
                or meta.get("deletion_status") != "NOT_DELETED"
            ):
                return []
            return self._decrypt_student_vectors(meta, v_item)

    def list_active_references(
        self,
        *,
        label_lookup: dict[str, str] | None = None,
        allowed_student_ids: AbstractSet[str] | None = None,
        department_id: str | None = None,
        section_id: str | None = None,
    ) -> list[EnrolledReference]:
        """
        Selectively decrypt actively consented biometric templates matching scope filters.

        CRITICAL: Student ID, department, section, consent, active, and non-deleted filters
        MUST pass BEFORE AES-GCM decryption is invoked so unrelated templates are never decrypted.
        """
        norm_dept = normalize_department_code(department_id) if department_id else ""
        norm_sec = normalize_section_code(section_id) if section_id else ""

        with self._lock:
            metadata = self._read_json_map(self._metadata_path)
            vault = self._read_json_map(self._vault_path)
            refs: list[EnrolledReference] = []
            for key in sorted(metadata):
                if allowed_student_ids is not None and key not in allowed_student_ids:
                    continue
                meta = metadata[key]
                v_item = vault.get(key)
                if (
                    not v_item
                    or meta.get("consent_status") != "GRANTED"
                    or meta.get("enrollment_status") != "ACTIVE"
                    or meta.get("deletion_status") != "NOT_DELETED"
                ):
                    continue
                if norm_dept and normalize_department_code(meta.get("department_id")) != norm_dept:
                    continue
                if norm_sec and norm_sec != "ALL":
                    if normalize_section_code(meta.get("section_id")) != norm_sec:
                        continue
                vectors = self._decrypt_student_vectors(meta, v_item)
                label = label_lookup.get(key, key) if label_lookup else key
                for vec in vectors:
                    refs.append(EnrolledReference(student_id=key, embedding=vec, label=label))
            return refs

    def rotate_encryption_keys(self) -> int:
        """Re-encrypt all stored vault templates under the current active key_id."""
        active_key_id, _ = self._key_provider.get_active_key()
        now_iso = datetime.now(timezone.utc).isoformat()
        rotated = 0

        with self._lock:
            metadata = self._read_json_map(self._metadata_path)
            vault = self._read_json_map(self._vault_path)
            for student_id, v_item in list(vault.items()):
                meta = metadata.get(student_id)
                if not meta or v_item.get("key_id") == active_key_id:
                    continue
                vectors = self._decrypt_student_vectors(meta, v_item)
                plaintext = json.dumps(
                    {
                        "template_version": str(v_item["template_version"]),
                        "embedding_dim": 128,
                        "embeddings": [[float(x) for x in vec.tolist()] for vec in vectors],
                    },
                    separators=(",", ":"),
                ).encode("utf-8")
                new_blob = self._cipher.encrypt_bytes(
                    plaintext,
                    student_id=student_id,
                    department_id=str(meta["department_id"]),
                    section_id=str(meta["section_id"]),
                    template_version=str(v_item["template_version"]),
                )
                v_item["key_id"] = new_blob.key_id
                v_item["nonce_b64"] = new_blob.nonce_b64
                v_item["ciphertext_b64"] = new_blob.ciphertext_b64
                v_item["updated_at"] = now_iso
                meta["key_id"] = new_blob.key_id
                meta["updated_timestamp"] = now_iso
                rotated += 1

            if rotated > 0:
                self._write_json_map(self._vault_path, vault)
                self._write_json_map(self._metadata_path, metadata)
        return rotated

    def withdraw_consent(self, student_id: str) -> EnrollmentConsentRecord:
        """Record consent withdrawal and immediately purge any encrypted template from the vault."""
        now_iso = datetime.now(timezone.utc).isoformat()
        with self._lock:
            metadata = self._read_json_map(self._metadata_path)
            vault = self._read_json_map(self._vault_path)
            meta = metadata.get(student_id)
            if not meta:
                raise AppError(
                    f"No enrollment record found for student '{student_id}'.",
                    status_code=status.HTTP_404_NOT_FOUND,
                    error_code="ENROLLMENT_NOT_FOUND",
                )

            vault.pop(student_id, None)
            meta["consent_status"] = "WITHDRAWN"
            meta["withdrawal_timestamp"] = now_iso
            meta["enrollment_status"] = "WITHDRAWN"
            meta["deletion_status"] = "DELETED"
            meta["deleted_at"] = now_iso
            meta["updated_timestamp"] = now_iso
            meta["sample_count"] = 0

            self._write_json_map(self._vault_path, vault)
            self._write_json_map(self._metadata_path, metadata)

            # Verify vault purge after write
            verified_vault = self._read_json_map(self._vault_path)
            if student_id in verified_vault:
                raise AppError(
                    "Biometric template deletion verification failed after consent withdrawal.",
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    error_code="DELETION_VERIFICATION_FAILED",
                )

            return self._to_metadata_record(meta, vault_present=False)

    def snapshot_student_state(self, student_id: str) -> tuple[str, dict | None, dict | None]:
        """Capture encrypted vault and metadata entries before a mutation for safe rollback."""
        with self._lock:
            metadata = self._read_json_map(self._metadata_path)
            vault = self._read_json_map(self._vault_path)
            raw_meta = dict(metadata[student_id]) if student_id in metadata else None
            raw_vault = dict(vault[student_id]) if student_id in vault else None
            return (student_id, raw_meta, raw_vault)

    def restore_student_state(self, snapshot: tuple[str, dict | None, dict | None]) -> None:
        """Restore prior metadata and encrypted vault entries if post-write synchronization fails."""
        student_id, raw_meta, raw_vault = snapshot
        with self._lock:
            metadata = self._read_json_map(self._metadata_path)
            vault = self._read_json_map(self._vault_path)
            if raw_meta is None:
                metadata.pop(student_id, None)
            else:
                metadata[student_id] = raw_meta
            if raw_vault is None:
                vault.pop(student_id, None)
            else:
                vault[student_id] = raw_vault
            self._write_json_map(self._vault_path, vault)
            self._write_json_map(self._metadata_path, metadata)

    def delete_enrollment_idempotent(
        self,
        *,
        student_id: str,
        department_id: str,
        section_id: str,
        consent_policy_version: str,
        actor_user_id: str,
    ) -> EnrollmentConsentRecord:
        """Idempotently delete encrypted biometric templates and mark verified DELETED state."""
        now_iso = datetime.now(timezone.utc).isoformat()
        with self._lock:
            metadata = self._read_json_map(self._metadata_path)
            vault = self._read_json_map(self._vault_path)
            vault.pop(student_id, None)
            existing = metadata.get(student_id)
            meta = dict(existing) if existing else {
                "student_id": student_id,
                "department_id": department_id,
                "section_id": section_id,
                "consent_status": "WITHDRAWN",
                "consent_timestamp": now_iso,
                "consent_policy_version": consent_policy_version,
                "consent_granted_by": actor_user_id,
                "withdrawal_timestamp": now_iso,
                "enrollment_timestamp": now_iso,
                "template_version": TEMPLATE_VERSION,
                "key_id": self._key_provider._active_key_id if hasattr(self._key_provider, "_active_key_id") else "kek-v1",
            }
            meta["consent_status"] = "WITHDRAWN"
            meta["withdrawal_timestamp"] = meta.get("withdrawal_timestamp") or now_iso
            meta["enrollment_status"] = "DELETED"
            meta["deletion_status"] = "DELETED"
            meta["deleted_at"] = meta.get("deleted_at") or now_iso
            meta["updated_timestamp"] = now_iso
            meta["sample_count"] = 0
            metadata[student_id] = meta

            self._write_json_map(self._vault_path, vault)
            self._write_json_map(self._metadata_path, metadata)

            verified_vault = self._read_json_map(self._vault_path)
            if student_id in verified_vault:
                raise AppError(
                    "Biometric template deletion verification failed.",
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    error_code="DELETION_VERIFICATION_FAILED",
                )
            return self._to_metadata_record(meta, vault_present=False)

    def delete_enrollment(self, student_id: str) -> EnrollmentConsentRecord:
        """Permanently purge encrypted biometric template and mark verified deletion status."""
        now_iso = datetime.now(timezone.utc).isoformat()
        with self._lock:
            metadata = self._read_json_map(self._metadata_path)
            vault = self._read_json_map(self._vault_path)
            meta = metadata.get(student_id)
            if not meta:
                raise AppError(
                    f"No enrollment record found for student '{student_id}'.",
                    status_code=status.HTTP_404_NOT_FOUND,
                    error_code="ENROLLMENT_NOT_FOUND",
                )

            vault.pop(student_id, None)
            meta["enrollment_status"] = "DELETED"
            meta["deletion_status"] = "DELETED"
            meta["deleted_at"] = now_iso
            meta["updated_timestamp"] = now_iso
            meta["sample_count"] = 0

            self._write_json_map(self._vault_path, vault)
            self._write_json_map(self._metadata_path, metadata)

            verified_vault = self._read_json_map(self._vault_path)
            if student_id in verified_vault:
                raise AppError(
                    "Biometric template deletion verification failed.",
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    error_code="DELETION_VERIFICATION_FAILED",
                )

            return self._to_metadata_record(meta, vault_present=False)
