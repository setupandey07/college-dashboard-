from __future__ import annotations

import base64
import binascii
import os
from dataclasses import dataclass
from typing import Protocol

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import status

from app.config.settings import Settings
from app.core.exceptions import AppError

AES_256_KEY_BYTES = 32
AES_GCM_NONCE_BYTES = 12


class BiometricKeyProvider(Protocol):
    """Interface separating master key retrieval from storage logic."""

    def get_active_key(self) -> tuple[str, bytes]:
        """Return (key_id, 32-byte key)."""

    def get_key(self, key_id: str) -> bytes:
        """Return the 32-byte key corresponding to key_id."""


def _decode_aes256_key(raw_b64: str | None) -> bytes:
    if not raw_b64 or not raw_b64.strip():
        raise AppError(
            "Biometric encryption key management is not configured.",
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            error_code="KEY_MANAGEMENT_NOT_CONFIGURED",
        )
    try:
        key_bytes = base64.b64decode(raw_b64.strip().encode("ascii"), validate=True)
    except (binascii.Error, UnicodeEncodeError) as exc:
        raise AppError(
            "Configured biometric encryption key is malformed.",
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            error_code="INVALID_ENCRYPTION_KEY",
        ) from exc

    if len(key_bytes) != AES_256_KEY_BYTES:
        raise AppError(
            "Biometric encryption key must decode to exactly 32 bytes (AES-256).",
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            error_code="INVALID_ENCRYPTION_KEY",
        )
    return key_bytes


class EnvBiometricKeyProvider:
    """Environment-backed AES-256 key ring supporting active + historical rotation keys."""

    def __init__(self, settings: Settings) -> None:
        self._active_key_id = settings.biometric_active_key_id.strip()
        self._active_key_b64 = settings.biometric_master_key_b64
        self._previous_keys_b64 = dict(settings.biometric_previous_keys_b64)

    def get_active_key(self) -> tuple[str, bytes]:
        return self._active_key_id, _decode_aes256_key(self._active_key_b64)

    def get_key(self, key_id: str) -> bytes:
        if key_id == self._active_key_id:
            return _decode_aes256_key(self._active_key_b64)
        prev = self._previous_keys_b64.get(key_id)
        if prev is None:
            raise AppError(
                f"Requested biometric encryption key '{key_id}' is unavailable.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="INVALID_ENCRYPTION_KEY",
            )
        return _decode_aes256_key(prev)


@dataclass(frozen=True, slots=True)
class EncryptedBlob:
    """Authenticated AES-256-GCM ciphertext envelope."""

    key_id: str
    nonce_b64: str
    ciphertext_b64: str


class BiometricAesGcmCipher:
    """AES-256-GCM AEAD cipher binding template ciphertext to strict identity/version AAD."""

    def __init__(self, key_provider: BiometricKeyProvider) -> None:
        self._key_provider = key_provider

    @staticmethod
    def build_aad(
        *,
        student_id: str,
        department_id: str,
        section_id: str,
        template_version: str,
        key_id: str,
    ) -> bytes:
        return f"{student_id}|{department_id}|{section_id}|{template_version}|{key_id}".encode("utf-8")

    def encrypt_bytes(
        self,
        plaintext: bytes,
        *,
        student_id: str,
        department_id: str,
        section_id: str,
        template_version: str,
    ) -> EncryptedBlob:
        key_id, key_bytes = self._key_provider.get_active_key()
        nonce = os.urandom(AES_GCM_NONCE_BYTES)
        aad = self.build_aad(
            student_id=student_id,
            department_id=department_id,
            section_id=section_id,
            template_version=template_version,
            key_id=key_id,
        )
        ciphertext = AESGCM(key_bytes).encrypt(nonce, plaintext, aad)
        return EncryptedBlob(
            key_id=key_id,
            nonce_b64=base64.b64encode(nonce).decode("ascii"),
            ciphertext_b64=base64.b64encode(ciphertext).decode("ascii"),
        )

    def decrypt_bytes(
        self,
        blob: EncryptedBlob,
        *,
        student_id: str,
        department_id: str,
        section_id: str,
        template_version: str,
    ) -> bytes:
        key_bytes = self._key_provider.get_key(blob.key_id)
        try:
            nonce = base64.b64decode(blob.nonce_b64.encode("ascii"), validate=True)
            ciphertext = base64.b64decode(blob.ciphertext_b64.encode("ascii"), validate=True)
        except (binascii.Error, UnicodeEncodeError) as exc:
            raise AppError(
                "Encrypted biometric template payload is malformed.",
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                error_code="BIOMETRIC_DECRYPTION_FAILED",
            ) from exc

        aad = self.build_aad(
            student_id=student_id,
            department_id=department_id,
            section_id=section_id,
            template_version=template_version,
            key_id=blob.key_id,
        )
        try:
            return AESGCM(key_bytes).decrypt(nonce, ciphertext, aad)
        except InvalidTag as exc:
            raise AppError(
                "Biometric template integrity or decryption key check failed.",
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                error_code="BIOMETRIC_DECRYPTION_FAILED",
            ) from exc
