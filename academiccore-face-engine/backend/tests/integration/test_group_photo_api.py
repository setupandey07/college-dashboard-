from __future__ import annotations

import asyncio
import struct
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.config.settings import Settings, get_settings
from app.main import create_app
from app.security.auth import issue_hs256_jwt
from tests.fixtures.synthetic_faces import (
    encode_png_bytes,
    make_blank_image,
    make_synthetic_group_grid,
    make_synthetic_two_face_group,
)

TEST_AUTH_SECRET = "phase4a-group-test-signing-secret-32chars"


def _auth_headers() -> dict[str, str]:
    token = issue_hs256_jwt(
        secret=TEST_AUTH_SECRET,
        user_id="fac_group_01",
        role="FACULTY",
        department_id="CSE",
        assigned_section_ids=("CS-3A",),
    )
    return {"Authorization": f"Bearer {token}"}


def _group_settings(tmp_path: Path, **overrides) -> Settings:
    base = get_settings()
    data = {
        "yunet_model_path": base.yunet_model_path,
        "sface_model_path": base.sface_model_path,
        "yunet_expected_sha256": base.yunet_expected_sha256,
        "sface_expected_sha256": base.sface_expected_sha256,
        "verify_model_checksums": True,
        "auth_mode": "hs256_isolated",
        "auth_jwt_secret": TEST_AUTH_SECRET,
        "detection_score_threshold": 0.5,
        "tile_width": 400,
        "tile_height": 400,
        "tile_overlap_ratio": 0.25,
        "max_concurrent_group_analyses": 2,
        "test_enrollment_storage_dir": str(tmp_path / "group_enroll"),
    }
    data.update(overrides)
    return Settings(**data)


def test_group_photo_analyze_tiled_and_blank_and_no_pii_leaks(tmp_path: Path) -> None:
    app = create_app(_group_settings(tmp_path))
    services = app.state.engine_services

    group_img, _ = make_synthetic_group_grid(4, cols=2, cell_width=240, cell_height=240)
    det = services.detection.detect_faces(group_img)
    aligned = services.alignment.align_face(group_img, det.faces[0].landmarks)
    vec = services.embedding.extract_embedding(aligned)
    services.test_enrollments.upsert("SYNTH-GRP-01", vec, label="Synthetic Group Member")

    with TestClient(app, headers=_auth_headers()) as client:
        resp = client.post(
            "/api/v1/group-photo/analyze",
            files={"file": ("classroom.png", encode_png_bytes(group_img), "image/png")},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["processing_id"].startswith("grp_")
        assert body["image_width"] == 480
        assert body["image_height"] == 480
        assert body["tiling_enabled"] is True
        assert body["tile_count"] >= 4
        assert body["unique_detected_faces"] == 4
        assert body["duplicate_detections_removed"] == (
            body["total_detected_faces"] - body["unique_detected_faces"]
        )
        assert body["raw_vectors_exposed"] is False
        assert body["attendance_marked"] is False
        for face_item in body["faces"]:
            assert "embedding" not in face_item
            assert "vector" not in face_item

        # Empty image -> clean 0-face payload
        resp_blank = client.post(
            "/api/v1/group-photo/analyze",
            files={"file": ("blank.png", encode_png_bytes(make_blank_image()), "image/png")},
        )
        assert resp_blank.status_code == 200
        assert resp_blank.json()["unique_detected_faces"] == 0
        assert resp_blank.json()["faces"] == []


def test_group_photo_validation_decompression_bomb_and_face_limit(tmp_path: Path) -> None:
    app = create_app(
        _group_settings(
            tmp_path,
            group_max_upload_size_bytes=2048,
            group_analysis_max_faces=1,
        )
    )
    with TestClient(app, headers=_auth_headers()) as client:
        # Decompression bomb PNG header rejected cleanly (400 INVALID_IMAGE_DIMENSIONS)
        ihdr = struct.pack(">IIBBBBB", 15000, 15000, 8, 2, 0, 0, 0)
        bomb_png = b"\x89PNG\r\n\x1a\n" + struct.pack(">I", 13) + b"IHDR" + ihdr + b"\x00\x00\x00\x00"
        resp_bomb = client.post(
            "/api/v1/group-photo/analyze",
            files={"file": ("bomb.png", bomb_png, "image/png")},
        )
        assert resp_bomb.status_code == 400
        assert resp_bomb.json()["error"]["code"] == "INVALID_IMAGE_DIMENSIONS"
        assert "Traceback" not in resp_bomb.text

        # Oversized byte stream -> 413 IMAGE_TOO_LARGE
        resp_big = client.post(
            "/api/v1/group-photo/analyze",
            files={"file": ("huge.png", b"\x89PNG\r\n\x1a\n" + b"\x00" * 4096, "image/png")},
        )
        assert resp_big.status_code == 413
        assert resp_big.json()["error"]["code"] == "IMAGE_TOO_LARGE"

    # Memory / face count safety guard (max_faces=1 on a 2-face image)
    app_face_cap = create_app(_group_settings(tmp_path, group_analysis_max_faces=1))
    two_faces = encode_png_bytes(make_synthetic_two_face_group())
    with TestClient(app_face_cap, headers=_auth_headers()) as client_cap:
        resp_cap = client_cap.post(
            "/api/v1/group-photo/analyze",
            files={"file": ("two.png", two_faces, "image/png")},
        )
        assert resp_cap.status_code == 422
        assert resp_cap.json()["error"]["code"] == "TOO_MANY_FACES_DETECTED"


def test_group_photo_concurrent_requests_bounded_semaphore(tmp_path: Path) -> None:
    app = create_app(_group_settings(tmp_path, max_concurrent_group_analyses=2))
    payload = encode_png_bytes(make_synthetic_two_face_group())

    async def _run_concurrent() -> list[httpx.Response]:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport,
            base_url="http://testserver",
            headers=_auth_headers(),
        ) as client:
            tasks = [
                client.post(
                    "/api/v1/group-photo/analyze",
                    files={"file": (f"concurrent_{i}.png", payload, "image/png")},
                )
                for i in range(4)
            ]
            return await asyncio.gather(*tasks)

    responses = asyncio.run(_run_concurrent())
    assert len(responses) == 4
    for resp in responses:
        assert resp.status_code == 200
        assert resp.json()["unique_detected_faces"] == 2
