from __future__ import annotations

import json
import os
import re
import tempfile
import threading
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from fastapi import status

from app.core.exceptions import AppError
from app.services.face_matching_service import EnrolledReference

SYNTHETIC_STUDENT_ID_PATTERN = re.compile(r"^SYNTH-[A-Za-z0-9_-]{1,32}$")
EXPECTED_EMBEDDING_DIM = 128


@dataclass(frozen=True, slots=True)
class TestEnrollmentRecord:
    """Synthetic Phase 3A test enrollment record storing normalized embeddings only (never raw photos)."""

    student_id: str
    label: str
    embedding_dim: int
    model_id: str
    created_at: str
    expires_at: str
    embedding: np.ndarray


class TestEnrollmentRepository:
    __test__ = False

    """
    Temporary Phase 3A synthetic test enrollment repository.

    Limitations:
    - Intended strictly for synthetic/developer-controlled tests (student_id must match SYNTH-*).
    - Stores normalized 128-D embeddings only; raw face photos are never stored.
    - Not an academic production database; replaced in later phases by AcademicCore storage.
    """

    def __init__(
        self,
        storage_dir: str | Path,
        default_ttl_hours: int = 24,
        model_id: str = "face_recognition_sface_2021dec",
    ) -> None:
        self._storage_dir = Path(storage_dir)
        self._index_path = self._storage_dir / "synthetic_enrollments.json"
        self._default_ttl_hours = default_ttl_hours
        self._model_id = model_id
        self._lock = threading.RLock()

    @staticmethod
    def validate_student_id(student_id: str) -> str:
        """Restrict test repository IDs to safe SYNTH-* identifiers."""
        cleaned = student_id.strip()
        if not SYNTHETIC_STUDENT_ID_PATTERN.fullmatch(cleaned):
            raise AppError(
                "Test enrollment IDs must match 'SYNTH-<alphanumeric>' pattern.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INVALID_SYNTHETIC_STUDENT_ID",
            )
        return cleaned

    def _read_raw_records(self) -> dict[str, dict]:
        if not self._index_path.exists():
            return {}
        try:
            payload = json.loads(self._index_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise AppError(
                "Failed to read synthetic enrollment test store.",
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                error_code="TEST_REPOSITORY_READ_ERROR",
            ) from exc

        if not isinstance(payload, dict):
            return {}
        records = payload.get("records", {})
        return records if isinstance(records, dict) else {}

    def _write_raw_records(self, records: dict[str, dict]) -> None:
        self._storage_dir.mkdir(parents=True, exist_ok=True)
        payload = json.dumps({"records": records}, indent=2)
        tmp_path: str | None = None
        try:
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=str(self._storage_dir),
                delete=False,
                suffix=".tmp",
            ) as tmp:
                tmp.write(payload)
                tmp_path = tmp.name
            os.replace(tmp_path, self._index_path)
        finally:
            if tmp_path and os.path.exists(tmp_path):
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass

    @staticmethod
    def _is_expired(expires_at_iso: str, now: datetime) -> bool:
        try:
            expires_at = datetime.fromisoformat(expires_at_iso)
            if expires_at.tzinfo is None:
                expires_at = expires_at.replace(tzinfo=timezone.utc)
            return expires_at <= now
        except ValueError:
            return True

    def purge_expired(self, now: datetime | None = None) -> int:
        """Delete expired synthetic test enrollment records and return count removed."""
        current_time = now or datetime.now(timezone.utc)
        with self._lock:
            records = self._read_raw_records()
            kept: dict[str, dict] = {}
            removed = 0
            for key, item in records.items():
                if not isinstance(item, dict) or self._is_expired(str(item.get("expires_at", "")), current_time):
                    removed += 1
                else:
                    kept[key] = item
            if removed > 0:
                self._write_raw_records(kept)
            return removed

    def upsert(
        self,
        student_id: str,
        embedding: np.ndarray,
        label: str | None = None,
        ttl_hours: int | None = None,
    ) -> TestEnrollmentRecord:
        """Store or update one synthetic test enrollment embedding (never raw face images)."""
        clean_id = self.validate_student_id(student_id)
        vec = np.asarray(embedding, dtype=np.float32).reshape(-1)
        if vec.shape != (EXPECTED_EMBEDDING_DIM,) or not np.all(np.isfinite(vec)):
            raise AppError(
                "Enrollment embedding must be a finite 128-D vector.",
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
        normalized = (vec / norm).astype(np.float32, copy=False)

        now = datetime.now(timezone.utc)
        effective_ttl = self._default_ttl_hours if ttl_hours is None else max(1, int(ttl_hours))
        expires = now + timedelta(hours=effective_ttl)
        clean_label = (label or clean_id).strip()[:80]

        serialized = {
            "student_id": clean_id,
            "label": clean_label,
            "embedding_dim": EXPECTED_EMBEDDING_DIM,
            "model_id": self._model_id,
            "created_at": now.isoformat(),
            "expires_at": expires.isoformat(),
            "embedding": [float(x) for x in normalized.tolist()],
        }

        with self._lock:
            self.purge_expired(now=now)
            records = self._read_raw_records()
            records[clean_id] = serialized
            self._write_raw_records(records)

        return TestEnrollmentRecord(
            student_id=clean_id,
            label=clean_label,
            embedding_dim=EXPECTED_EMBEDDING_DIM,
            model_id=self._model_id,
            created_at=serialized["created_at"],
            expires_at=serialized["expires_at"],
            embedding=normalized,
        )

    def get(self, student_id: str) -> TestEnrollmentRecord | None:
        """Return one active synthetic test record or None."""
        clean_id = self.validate_student_id(student_id)
        with self._lock:
            self.purge_expired()
            records = self._read_raw_records()
            item = records.get(clean_id)
            if not item:
                return None
            return TestEnrollmentRecord(
                student_id=item["student_id"],
                label=item["label"],
                embedding_dim=int(item["embedding_dim"]),
                model_id=item["model_id"],
                created_at=item["created_at"],
                expires_at=item["expires_at"],
                embedding=np.asarray(item["embedding"], dtype=np.float32),
            )

    def list_references(self) -> list[EnrolledReference]:
        """Return all non-expired enrolled reference embeddings for matching."""
        with self._lock:
            self.purge_expired()
            records = self._read_raw_records()
            refs: list[EnrolledReference] = []
            for key in sorted(records):
                item = records[key]
                refs.append(
                    EnrolledReference(
                        student_id=item["student_id"],
                        label=item.get("label"),
                        embedding=np.asarray(item["embedding"], dtype=np.float32),
                    )
                )
            return refs

    def delete(self, student_id: str) -> bool:
        """Delete one synthetic test enrollment by ID."""
        clean_id = self.validate_student_id(student_id)
        with self._lock:
            records = self._read_raw_records()
            if clean_id not in records:
                return False
            del records[clean_id]
            self._write_raw_records(records)
            return True

    def clear_all(self) -> int:
        """Delete all synthetic test enrollments and remove the JSON file if present."""
        with self._lock:
            records = self._read_raw_records()
            count = len(records)
            if self._index_path.exists():
                self._index_path.unlink()
            return count
