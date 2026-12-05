from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

from app.core.exceptions import AppError
from app.repositories.test_enrollment_repository import TestEnrollmentRepository
from app.utils.image_io import decode_image_bytes


def test_repository_rejects_non_synthetic_student_id(tmp_path: Path) -> None:
    repo = TestEnrollmentRepository(storage_dir=tmp_path)
    vec = np.ones(128, dtype=np.float32)
    with pytest.raises(AppError) as exc_info:
        repo.upsert(student_id="STU-2026-001", embedding=vec)
    assert exc_info.value.error_code == "INVALID_SYNTHETIC_STUDENT_ID"
    assert exc_info.value.status_code == 422


def test_repository_upsert_get_ttl_purge_and_delete(tmp_path: Path) -> None:
    repo = TestEnrollmentRepository(storage_dir=tmp_path, default_ttl_hours=1)
    vec = np.zeros(128, dtype=np.float32)
    vec[0] = 3.0
    vec[1] = 4.0

    rec = repo.upsert("SYNTH-001", vec, label="Synthetic One", ttl_hours=1)
    assert rec.embedding_dim == 128
    assert float(np.linalg.norm(rec.embedding)) == pytest.approx(1.0, abs=1e-5)

    fetched = repo.get("SYNTH-001")
    assert fetched is not None
    assert fetched.student_id == "SYNTH-001"

    # Expired purge removes records whose expires_at <= now
    future = datetime.now(timezone.utc) + timedelta(hours=2)
    removed = repo.purge_expired(now=future)
    assert removed == 1
    assert repo.list_references() == []

    # Re-add and verify explicit delete + clear_all
    repo.upsert("SYNTH-002", vec)
    repo.upsert("SYNTH-003", vec)
    assert repo.delete("SYNTH-002") is True
    assert repo.delete("SYNTH-002") is False
    assert len(repo.list_references()) == 1
    assert repo.clear_all() == 1
    assert repo.list_references() == []


def test_decode_image_bytes_rejects_empty_and_invalid_signature() -> None:
    with pytest.raises(AppError) as exc_empty:
        decode_image_bytes(b"")
    assert exc_empty.value.error_code == "EMPTY_IMAGE"

    with pytest.raises(AppError) as exc_sig:
        decode_image_bytes(b"not-a-valid-image-bytes-at-all")
    assert exc_sig.value.error_code == "UNSUPPORTED_IMAGE_FORMAT"
