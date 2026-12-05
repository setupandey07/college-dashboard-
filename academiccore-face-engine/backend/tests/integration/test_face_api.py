from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.config.settings import Settings, get_settings
from app.main import create_app
from app.security.auth import issue_hs256_jwt
from tests.fixtures.synthetic_faces import (
    encode_png_bytes,
    make_blank_image,
    make_synthetic_face_a,
    make_synthetic_face_b,
    make_synthetic_two_face_group,
)

TEST_AUTH_SECRET = "phase4a-test-signing-secret-32chars-minimum"


def _auth_headers() -> dict[str, str]:
    token = issue_hs256_jwt(
        secret=TEST_AUTH_SECRET,
        user_id="fac_test_01",
        role="FACULTY",
        department_id="CSE",
        assigned_section_ids=("CS-3A",),
    )
    return {"Authorization": f"Bearer {token}"}


def _build_test_settings(tmp_path: Path, **overrides) -> Settings:
    base = get_settings()
    data = {
        "yunet_model_path": base.yunet_model_path,
        "sface_model_path": base.sface_model_path,
        "yunet_expected_sha256": base.yunet_expected_sha256,
        "sface_expected_sha256": base.sface_expected_sha256,
        "verify_model_checksums": True,
        "auth_mode": "hs256_isolated",
        "auth_jwt_secret": TEST_AUTH_SECRET,
        "test_enrollment_storage_dir": str(tmp_path / "synthetic_enrollments"),
        "detection_score_threshold": 0.5,
    }
    data.update(overrides)
    return Settings(**data)


def test_face_detect_single_multi_and_blank_images(tmp_path: Path) -> None:
    app = create_app(_build_test_settings(tmp_path))
    with TestClient(app, headers=_auth_headers()) as client:
        # Single synthetic face
        resp_single = client.post(
            "/api/v1/face/detect",
            files={"file": ("face_a.png", encode_png_bytes(make_synthetic_face_a()), "image/png")},
        )
        assert resp_single.status_code == 200
        body_single = resp_single.json()
        assert body_single["face_count"] == 1
        assert len(body_single["faces"]) == 1
        assert body_single["model"] == "face_detection_yunet_2026may"

        # Multi-face composite
        resp_multi = client.post(
            "/api/v1/face/detect",
            files={"file": ("group.png", encode_png_bytes(make_synthetic_two_face_group()), "image/png")},
        )
        assert resp_multi.status_code == 200
        body_multi = resp_multi.json()
        assert body_multi["face_count"] == 2

        # Zero-face blank image
        resp_blank = client.post(
            "/api/v1/face/detect",
            files={"file": ("blank.png", encode_png_bytes(make_blank_image()), "image/png")},
        )
        assert resp_blank.status_code == 200
        assert resp_blank.json()["face_count"] == 0
        assert resp_blank.json()["faces"] == []


def test_face_embedding_returns_safe_metadata_without_raw_vectors(tmp_path: Path) -> None:
    app = create_app(_build_test_settings(tmp_path))
    with TestClient(app, headers=_auth_headers()) as client:
        resp = client.post(
            "/api/v1/face/embedding",
            files={"file": ("face_a.png", encode_png_bytes(make_synthetic_face_a()), "image/png")},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["raw_vectors_exposed"] is False
        assert data["face_count"] == 1
        item = data["embeddings"][0]
        assert item["embedding_dim"] == 128
        assert item["normalized"] is True
        assert 0.99 <= item["l2_norm"] <= 1.01
        assert item["execution_provider"] == "CPUExecutionProvider"
        assert "embedding" not in item
        assert "vector" not in item


def test_face_match_endpoint_matched_unknown_and_no_duplicates(tmp_path: Path) -> None:
    app = create_app(_build_test_settings(tmp_path))
    services = app.state.engine_services

    # Enroll face A and face B via internal synthetic test repository (no public /enroll route)
    img_a = make_synthetic_face_a()
    det_a = services.detection.detect_faces(img_a)
    aligned_a = services.alignment.align_face(img_a, det_a.faces[0].landmarks)
    vec_a = services.embedding.extract_embedding(aligned_a)
    services.test_enrollments.upsert("SYNTH-ALICE", vec_a, label="Synthetic Alice")

    img_b = make_synthetic_face_b()
    det_b = services.detection.detect_faces(img_b)
    aligned_b = services.alignment.align_face(img_b, det_b.faces[0].landmarks)
    vec_b = services.embedding.extract_embedding(aligned_b)

    with TestClient(app, headers=_auth_headers()) as client:
        # Query with enrolled face A -> MATCHED
        resp_match = client.post(
            "/api/v1/face/match",
            files={"file": ("face_a.png", encode_png_bytes(img_a), "image/png")},
        )
        assert resp_match.status_code == 200
        match_data = resp_match.json()
        assert match_data["face_count"] == 1
        assert match_data["thresholds"]["is_calibrated_probability"] is False
        assert match_data["matches"][0]["status"] == "MATCHED"
        assert match_data["matches"][0]["matched_student_id"] == "SYNTH-ALICE"
        assert match_data["matches"][0]["is_calibrated_probability"] is False

        # Enroll face B as well, then test multi-face match -> 1-to-1 distinct assignment
        services.test_enrollments.upsert("SYNTH-BOB", vec_b, label="Synthetic Bob")
        resp_group = client.post(
            "/api/v1/face/match",
            files={"file": ("group.png", encode_png_bytes(make_synthetic_two_face_group()), "image/png")},
        )
        assert resp_group.status_code == 200
        group_matches = resp_group.json()["matches"]
        assert len(group_matches) == 2
        matched_ids = [m["matched_student_id"] for m in group_matches if m["status"] == "MATCHED"]
        assert len(matched_ids) == len(set(matched_ids))

        # Clear enrollments and query -> UNKNOWN
        services.test_enrollments.clear_all()
        resp_empty = client.post(
            "/api/v1/face/match",
            files={"file": ("face_b.png", encode_png_bytes(img_b), "image/png")},
        )
        assert resp_empty.status_code == 200
        assert resp_empty.json()["matches"][0]["status"] == "UNKNOWN"
        assert resp_empty.json()["matches"][0]["matched_student_id"] is None


def test_upload_validation_and_error_responses_do_not_leak_tracebacks(tmp_path: Path) -> None:
    app = create_app(_build_test_settings(tmp_path, max_upload_size_bytes=1024))
    with TestClient(app, headers=_auth_headers()) as client:
        # Invalid extension / spoofed binary payload -> 400 structured error
        resp_bad = client.post(
            "/api/v1/face/detect",
            files={"file": ("malware.exe", b"MZ" + b"\x00" * 50, "application/octet-stream")},
        )
        assert resp_bad.status_code == 400
        payload_bad = resp_bad.json()
        assert payload_bad["error"]["code"] == "UNSUPPORTED_IMAGE_FORMAT"
        assert "Traceback" not in resp_bad.text

        # Oversized payload (> 1024 bytes) -> 413 structured error
        resp_big = client.post(
            "/api/v1/face/detect",
            files={"file": ("large.png", b"\x89PNG\r\n\x1a\n" + b"\x00" * 2048, "image/png")},
        )
        assert resp_big.status_code == 413
        payload_big = resp_big.json()
        assert payload_big["error"]["code"] == "IMAGE_TOO_LARGE"
        assert "Traceback" not in resp_big.text


def test_missing_model_returns_503_without_traceback_leak(tmp_path: Path) -> None:
    app = create_app(
        _build_test_settings(
            tmp_path,
            yunet_model_path=str(tmp_path / "does_not_exist.onnx"),
        )
    )
    with TestClient(app, headers=_auth_headers()) as client:
        resp = client.post(
            "/api/v1/face/detect",
            files={"file": ("face_a.png", encode_png_bytes(make_synthetic_face_a()), "image/png")},
        )
        assert resp.status_code == 503
        body = resp.json()
        assert body["error"]["code"] == "MODEL_NOT_FOUND"
        assert "Traceback" not in resp.text
