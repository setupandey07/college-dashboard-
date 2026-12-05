from __future__ import annotations

import base64
from pathlib import Path

import cv2
import numpy as np
from fastapi.testclient import TestClient

from app.config.settings import Settings, get_settings
from app.main import create_app
from app.security.auth import RoleName, issue_hs256_jwt
from tests.fixtures.synthetic_faces import (
    encode_png_bytes,
    make_blank_image,
    make_synthetic_face_a,
    make_synthetic_face_b,
)

JWT_SECRET = "phase4b-enrollment-auth-secret-32chars"
VAULT_KEY_B64 = base64.b64encode(b"\x44" * 32).decode("ascii")


def _sharp_face_a() -> np.ndarray:
    img = make_synthetic_face_a((320, 320))
    cv2.line(img, (115, 190), (205, 190), (30, 30, 30), 2)
    cv2.circle(img, (160, 120), 6, (25, 25, 25), 1)
    return img


def _sharp_face_b() -> np.ndarray:
    img = make_synthetic_face_b((320, 320))
    cv2.line(img, (115, 192), (205, 192), (25, 25, 25), 2)
    cv2.circle(img, (160, 122), 6, (20, 20, 20), 1)
    return img


def _enrollment_settings(tmp_path: Path, **overrides) -> Settings:
    base = get_settings()
    data = {
        "yunet_model_path": base.yunet_model_path,
        "sface_model_path": base.sface_model_path,
        "yunet_expected_sha256": base.yunet_expected_sha256,
        "sface_expected_sha256": base.sface_expected_sha256,
        "verify_model_checksums": True,
        "auth_mode": "hs256_isolated",
        "auth_jwt_secret": JWT_SECRET,
        "biometric_master_key_b64": VAULT_KEY_B64,
        "biometric_vault_storage_dir": str(tmp_path / "biometric_vault"),
        "test_enrollment_storage_dir": str(tmp_path / "test_enrollments"),
        "detection_score_threshold": 0.5,
    }
    data.update(overrides)
    return Settings(**data)


def _headers(
    role: RoleName,
    *,
    user_id: str = "usr_4b",
    department_id: str | None = "CSE",
    sections: tuple[str, ...] = ("CS-3A",),
) -> dict[str, str]:
    tok = issue_hs256_jwt(
        secret=JWT_SECRET,
        user_id=user_id,
        role=role,
        department_id=department_id,
        assigned_section_ids=sections,
    )
    return {"Authorization": f"Bearer {tok}"}


def test_enrollment_auth_consent_identity_and_quality_guards(tmp_path: Path) -> None:
    app = create_app(_enrollment_settings(tmp_path))
    sharp_png = encode_png_bytes(_sharp_face_a())
    blurry_png = encode_png_bytes(cv2.GaussianBlur(_sharp_face_a(), (21, 21), 8.0))
    blank_png = encode_png_bytes(make_blank_image())

    fac_headers = _headers("FACULTY", user_id="fac_cs3a", sections=("CS-3A",))
    stu_headers = _headers("STUDENT", user_id="SYNTH-CSE-3A-01", sections=())
    hod_headers = _headers("HOD", user_id="hod_cse", department_id="CSE", sections=("CS-3A", "CS-3B"))

    with TestClient(app) as client:
        # 1. Unauthorized enrollment attempts (no auth, STUDENT, HOD)
        assert (
            client.post(
                "/api/v1/enrollments",
                data={"student_id": "SYNTH-CSE-3A-01", "consent_granted": "true"},
                files=[("files", ("a.png", sharp_png, "image/png"))],
            ).status_code
            == 401
        )
        assert (
            client.post(
                "/api/v1/enrollments",
                headers=stu_headers,
                data={"student_id": "SYNTH-CSE-3A-01", "consent_granted": "true"},
                files=[("files", ("a.png", sharp_png, "image/png"))],
            ).status_code
            == 403
        )
        assert (
            client.post(
                "/api/v1/enrollments",
                headers=hod_headers,
                data={"student_id": "SYNTH-CSE-3A-01", "consent_granted": "true"},
                files=[("files", ("a.png", sharp_png, "image/png"))],
            ).status_code
            == 403
        )

        # 2. Cross-section denial (CS-3A faculty cannot enroll CS-3B student)
        r_cross = client.post(
            "/api/v1/enrollments",
            headers=fac_headers,
            data={"student_id": "SYNTH-CSE-3B-01", "consent_granted": "true"},
            files=[("files", ("a.png", sharp_png, "image/png"))],
        )
        assert r_cross.status_code == 403
        assert r_cross.json()["error"]["code"] == "CROSS_SECTION_ACCESS_DENIED"

        # 3. Missing consent fails cleanly (never implied by photo upload)
        r_noconsent = client.post(
            "/api/v1/enrollments",
            headers=fac_headers,
            data={"student_id": "SYNTH-CSE-3A-01", "consent_granted": "false"},
            files=[("files", ("a.png", sharp_png, "image/png"))],
        )
        assert r_noconsent.status_code == 422
        assert r_noconsent.json()["error"]["code"] == "CONSENT_REQUIRED"

        # 4. Invalid/non-synthetic and unknown student identity rejected
        r_real_id = client.post(
            "/api/v1/enrollments",
            headers=fac_headers,
            data={"student_id": "USN-2026-001", "consent_granted": "true"},
            files=[("files", ("a.png", sharp_png, "image/png"))],
        )
        assert r_real_id.status_code == 422
        assert r_real_id.json()["error"]["code"] == "INVALID_STUDENT_IDENTITY"

        r_unknown_id = client.post(
            "/api/v1/enrollments",
            headers=fac_headers,
            data={"student_id": "SYNTH-UNKNOWN-99", "consent_granted": "true"},
            files=[("files", ("a.png", sharp_png, "image/png"))],
        )
        assert r_unknown_id.status_code == 404
        assert r_unknown_id.json()["error"]["code"] == "STUDENT_IDENTITY_NOT_FOUND"

        # 5. Low-quality blurry photo and zero-face photo rejected with diagnostic codes
        r_blur = client.post(
            "/api/v1/enrollments",
            headers=fac_headers,
            data={"student_id": "SYNTH-CSE-3A-01", "consent_granted": "true"},
            files=[("files", ("blur.png", blurry_png, "image/png"))],
        )
        assert r_blur.status_code == 422
        assert r_blur.json()["error"]["code"] == "INSUFFICIENT_FACE_QUALITY"

        r_blank = client.post(
            "/api/v1/enrollments",
            headers=fac_headers,
            data={"student_id": "SYNTH-CSE-3A-01", "consent_granted": "true"},
            files=[("files", ("blank.png", blank_png, "image/png"))],
        )
        assert r_blank.status_code == 422
        assert r_blank.json()["error"]["code"] == "NO_FACE_DETECTED"


def test_full_enrollment_lifecycle_duplicate_update_withdrawal_delete_and_no_leaks(
    tmp_path: Path, capsys
) -> None:
    app = create_app(_enrollment_settings(tmp_path))
    face_a_png = encode_png_bytes(_sharp_face_a())
    face_b_png = encode_png_bytes(_sharp_face_b())

    fac_headers = _headers("FACULTY", user_id="fac_cs3a", sections=("CS-3A",))
    stu_self_headers = _headers("STUDENT", user_id="SYNTH-CSE-3A-01", sections=())

    with TestClient(app) as client:
        # Scoped roster shows only CS-3A synthetic students for this faculty
        r_list = client.get("/api/v1/enrollments/identities", headers=fac_headers)
        assert r_list.status_code == 200
        returned_ids = [item["identity"]["student_id"] for item in r_list.json()["identities"]]
        assert set(returned_ids) == {"SYNTH-CSE-3A-01", "SYNTH-CSE-3A-02", "SYNTH-CSE-3A-03"}

        # Multi-sample enrollment succeeds (2 samples of sharp face A)
        r_enroll = client.post(
            "/api/v1/enrollments",
            headers=fac_headers,
            data={"student_id": "SYNTH-CSE-3A-01", "consent_granted": "true"},
            files=[
                ("files", ("a1.png", face_a_png, "image/png")),
                ("files", ("a2.png", face_a_png, "image/png")),
            ],
        )
        assert r_enroll.status_code == 201
        enroll_body = r_enroll.json()
        assert enroll_body["record"]["consent_status"] == "GRANTED"
        assert enroll_body["record"]["enrollment_status"] == "ACTIVE"
        assert enroll_body["record"]["sample_count"] == 2
        assert enroll_body["record"]["vault_template_present"] is True
        assert enroll_body["raw_embeddings_exposed"] is False
        assert enroll_body["raw_photos_retained"] is False
        assert VAULT_KEY_B64 not in r_enroll.text

        # Duplicate enrollment on same student_id blocked
        r_dup_id = client.post(
            "/api/v1/enrollments",
            headers=fac_headers,
            data={"student_id": "SYNTH-CSE-3A-01", "consent_granted": "true"},
            files=[("files", ("a.png", face_a_png, "image/png"))],
        )
        assert r_dup_id.status_code == 409
        assert r_dup_id.json()["error"]["code"] == "ENROLLMENT_ALREADY_EXISTS"

        # Duplicate biometric face on a DIFFERENT student_id blocked
        r_dup_face = client.post(
            "/api/v1/enrollments",
            headers=fac_headers,
            data={"student_id": "SYNTH-CSE-3A-02", "consent_granted": "true"},
            files=[("files", ("a.png", face_a_png, "image/png"))],
        )
        assert r_dup_face.status_code == 409
        assert r_dup_face.json()["error"]["code"] == "DUPLICATE_BIOMETRIC_IDENTITY"

        # Matching against group-photo endpoint resolves consented encrypted vault record
        r_match = client.post(
            "/api/v1/face/match",
            headers=fac_headers,
            data={"section_id": "CS-3A"},
            files={"file": ("probe.png", face_a_png, "image/png")},
        )
        assert r_match.status_code == 200
        assert r_match.json()["matches"][0]["status"] == "MATCHED"
        assert r_match.json()["matches"][0]["matched_student_id"] == "SYNTH-CSE-3A-01"

        # Update enrollment (append + replace)
        r_update = client.put(
            "/api/v1/enrollments/SYNTH-CSE-3A-01",
            headers=fac_headers,
            data={"consent_granted": "true", "mode": "append"},
            files=[("files", ("a3.png", face_a_png, "image/png"))],
        )
        assert r_update.status_code == 200
        assert r_update.json()["record"]["sample_count"] == 3

        # Student self-consent withdrawal immediately purges encrypted vault template
        r_withdraw = client.post(
            "/api/v1/enrollments/SYNTH-CSE-3A-01/withdraw-consent",
            headers=stu_self_headers,
        )
        assert r_withdraw.status_code == 200
        w_rec = r_withdraw.json()["record"]
        assert w_rec["consent_status"] == "WITHDRAWN"
        assert w_rec["deletion_status"] == "DELETED"
        assert w_rec["vault_template_present"] is False

        # After consent withdrawal, student no longer matches in /face/match
        r_match_after = client.post(
            "/api/v1/face/match",
            headers=fac_headers,
            data={"section_id": "CS-3A"},
            files={"file": ("probe.png", face_a_png, "image/png")},
        )
        assert r_match_after.status_code == 200
        assert r_match_after.json()["matches"][0]["status"] == "UNKNOWN"

        # Enroll second student with face B, then verify DELETE
        r_enroll_b = client.post(
            "/api/v1/enrollments",
            headers=fac_headers,
            data={"student_id": "SYNTH-CSE-3A-02", "consent_granted": "true"},
            files=[("files", ("b.png", face_b_png, "image/png"))],
        )
        assert r_enroll_b.status_code == 201

        r_del = client.delete("/api/v1/enrollments/SYNTH-CSE-3A-02", headers=fac_headers)
        assert r_del.status_code == 200
        assert r_del.json()["record"]["enrollment_status"] == "DELETED"
        assert r_del.json()["record"]["deletion_status"] == "DELETED"
        assert r_del.json()["record"]["vault_template_present"] is False

    # Logs must never leak vault key, tokens, or raw biometric blobs
    out = capsys.readouterr().out
    assert VAULT_KEY_B64 not in out
    assert JWT_SECRET not in out
    assert "ENROLLMENT_CREATED" in out
    assert "CONSENT_WITHDRAWN" in out
    assert "ENROLLMENT_DELETED" in out
