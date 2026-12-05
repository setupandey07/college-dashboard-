from __future__ import annotations

import time
from pathlib import Path

from fastapi.testclient import TestClient

from app.config.settings import Settings, get_settings
from app.main import create_app
from app.security.auth import RoleName, issue_hs256_jwt
from tests.fixtures.synthetic_faces import encode_png_bytes, make_blank_image, make_synthetic_face_a

SECURITY_TEST_SECRET = "phase4a-security-test-secret-key-min32"


def _security_settings(tmp_path: Path, **overrides) -> Settings:
    base = get_settings()
    data = {
        "yunet_model_path": base.yunet_model_path,
        "sface_model_path": base.sface_model_path,
        "yunet_expected_sha256": base.yunet_expected_sha256,
        "sface_expected_sha256": base.sface_expected_sha256,
        "verify_model_checksums": True,
        "auth_mode": "hs256_isolated",
        "auth_jwt_secret": SECURITY_TEST_SECRET,
        "detection_score_threshold": 0.5,
        "test_enrollment_storage_dir": str(tmp_path / "sec_enrollments"),
    }
    data.update(overrides)
    return Settings(**data)


def _mint(
    role: RoleName,
    *,
    user_id: str = "usr_test",
    department_id: str | None = "CSE",
    sections: tuple[str, ...] = ("CS-3A",),
    secret: str = SECURITY_TEST_SECRET,
    ttl_seconds: int = 1800,
    expires_at: int | None = None,
) -> str:
    return issue_hs256_jwt(
        secret=secret,
        user_id=user_id,
        role=role,
        department_id=department_id,
        assigned_section_ids=sections,
        ttl_seconds=ttl_seconds,
        expires_at=expires_at,
    )


def test_missing_authentication_fails_closed_across_protected_endpoints(tmp_path: Path) -> None:
    app = create_app(_security_settings(tmp_path))
    blank_png = encode_png_bytes(make_blank_image())

    with TestClient(app) as client:
        # Health endpoint remains public without exposing sensitive config
        health = client.get("/api/v1/health")
        assert health.status_code == 200
        assert "X-Correlation-ID" in health.headers

        for method, path, kwargs in (
            ("GET", "/api/v1/auth/me", {}),
            ("GET", "/api/v1/auth/policy", {}),
            ("GET", "/api/v1/auth/students/STU-1/self-status", {}),
            ("POST", "/api/v1/face/detect", {"files": {"file": ("blank.png", blank_png, "image/png")}}),
            ("POST", "/api/v1/face/embedding", {"files": {"file": ("blank.png", blank_png, "image/png")}}),
            ("POST", "/api/v1/face/match", {"files": {"file": ("blank.png", blank_png, "image/png")}}),
            ("POST", "/api/v1/group-photo/analyze", {"files": {"file": ("blank.png", blank_png, "image/png")}}),
        ):
            resp = client.request(method, path, **kwargs)
            assert resp.status_code == 401
            assert resp.json()["error"]["code"] == "AUTHENTICATION_REQUIRED"
            assert "X-Correlation-ID" in resp.headers
            assert SECURITY_TEST_SECRET not in resp.text


def test_invalid_and_expired_tokens_are_rejected_without_leakage(tmp_path: Path) -> None:
    app = create_app(_security_settings(tmp_path))
    blank_png = encode_png_bytes(make_blank_image())

    wrong_secret_token = _mint("FACULTY", secret="different-wrong-secret-key-min-32chars")
    expired_token = _mint("FACULTY", expires_at=int(time.time()) - 120)

    with TestClient(app) as client:
        # Malformed token
        resp_malformed = client.get("/api/v1/auth/me", headers={"Authorization": "Bearer not.a.jwt"})
        assert resp_malformed.status_code == 401
        assert resp_malformed.json()["error"]["code"] == "INVALID_TOKEN"

        # Wrong signature
        resp_sig = client.post(
            "/api/v1/face/detect",
            headers={"Authorization": f"Bearer {wrong_secret_token}"},
            files={"file": ("blank.png", blank_png, "image/png")},
        )
        assert resp_sig.status_code == 401
        assert resp_sig.json()["error"]["code"] == "INVALID_TOKEN"
        assert wrong_secret_token not in resp_sig.text

        # Expired token
        resp_exp = client.post(
            "/api/v1/group-photo/analyze",
            headers={"Authorization": f"Bearer {expired_token}"},
            files={"file": ("blank.png", blank_png, "image/png")},
        )
        assert resp_exp.status_code == 401
        assert resp_exp.json()["error"]["code"] == "TOKEN_EXPIRED"


def test_missing_server_secret_fails_closed_503(tmp_path: Path) -> None:
    app = create_app(_security_settings(tmp_path, auth_jwt_secret=None))
    token = _mint("ADMIN")
    with TestClient(app) as client:
        resp = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert resp.status_code == 503
        assert resp.json()["error"]["code"] == "AUTH_NOT_CONFIGURED"


def test_rbac_role_permissions_and_cross_section_and_student_isolation(tmp_path: Path, capsys) -> None:
    app = create_app(_security_settings(tmp_path))
    face_png = encode_png_bytes(make_synthetic_face_a())

    admin_tok = _mint("ADMIN", user_id="adm_1")
    hod_tok = _mint("HOD", user_id="hod_cse", department_id="CSE", sections=("CS-3A", "CS-3B"))
    fac_tok = _mint("FACULTY", user_id="fac_cse_a", department_id="CSE", sections=("CS-3A",))
    stu_tok = _mint("STUDENT", user_id="STU-101", department_id="CSE", sections=())

    with TestClient(app) as client:
        # STUDENT denied from all face/group/admin endpoints
        for endpoint in (
            "/api/v1/face/detect",
            "/api/v1/face/embedding",
            "/api/v1/face/match",
            "/api/v1/group-photo/analyze",
        ):
            r = client.post(
                endpoint,
                headers={"Authorization": f"Bearer {stu_tok}"},
                files={"file": ("face.png", face_png, "image/png")},
            )
            assert r.status_code == 403
            assert r.json()["error"]["code"] == "INSUFFICIENT_PERMISSIONS"

        # STUDENT allowed self-status ONLY for self, denied cross-student
        r_self_ok = client.get(
            "/api/v1/auth/students/STU-101/self-status",
            headers={"Authorization": f"Bearer {stu_tok}"},
        )
        assert r_self_ok.status_code == 200
        assert r_self_ok.json()["biometric_enrollment_active"] is False

        r_self_deny = client.get(
            "/api/v1/auth/students/STU-102/self-status",
            headers={"Authorization": f"Bearer {stu_tok}"},
        )
        assert r_self_deny.status_code == 403
        assert r_self_deny.json()["error"]["code"] == "CROSS_STUDENT_ACCESS_DENIED"

        # HOD denied system:configure and face:embedding, allowed department monitoring & group-photo
        assert client.get("/api/v1/auth/policy", headers={"Authorization": f"Bearer {hod_tok}"}).status_code == 403
        assert (
            client.post(
                "/api/v1/face/embedding",
                headers={"Authorization": f"Bearer {hod_tok}"},
                files={"file": ("face.png", face_png, "image/png")},
            ).status_code
            == 403
        )
        r_hod_group_ok = client.post(
            "/api/v1/group-photo/analyze",
            headers={"Authorization": f"Bearer {hod_tok}"},
            data={"department_id": "CSE", "section_id": "CS-3B"},
            files={"file": ("face.png", face_png, "image/png")},
        )
        assert r_hod_group_ok.status_code == 200

        # HOD denied cross-department access
        r_hod_cross_dept = client.post(
            "/api/v1/group-photo/analyze",
            headers={"Authorization": f"Bearer {hod_tok}"},
            data={"department_id": "ECE"},
            files={"file": ("face.png", face_png, "image/png")},
        )
        assert r_hod_cross_dept.status_code == 403
        assert r_hod_cross_dept.json()["error"]["code"] == "CROSS_DEPARTMENT_ACCESS_DENIED"

        # FACULTY allowed on assigned CS-3A, denied cross-section CS-3B
        r_fac_ok = client.post(
            "/api/v1/group-photo/analyze",
            headers={"Authorization": f"Bearer {fac_tok}", "X-Correlation-ID": "trace-corr-1234"},
            data={"section_id": "CS-3A"},
            files={"file": ("face.png", face_png, "image/png")},
        )
        assert r_fac_ok.status_code == 200
        assert r_fac_ok.headers["X-Correlation-ID"] == "trace-corr-1234"

        r_fac_cross = client.post(
            "/api/v1/face/match",
            headers={"Authorization": f"Bearer {fac_tok}"},
            data={"section_id": "CS-3B"},
            files={"file": ("face.png", face_png, "image/png")},
        )
        assert r_fac_cross.status_code == 403
        assert r_fac_cross.json()["error"]["code"] == "CROSS_SECTION_ACCESS_DENIED"

        # ADMIN allowed to inspect RBAC policy and call protected routes
        r_admin_policy = client.get("/api/v1/auth/policy", headers={"Authorization": f"Bearer {admin_tok}"})
        assert r_admin_policy.status_code == 200
        assert "FACULTY" in r_admin_policy.json()["role_permissions"]

    # Security logs must never leak secrets, tokens, or raw biometric blobs
    log_text = capsys.readouterr().out
    assert "Security audit event" in log_text
    assert "trace-corr-1234" in log_text
    assert SECURITY_TEST_SECRET not in log_text
    assert admin_tok not in log_text
    assert fac_tok not in log_text
    assert stu_tok not in log_text


def test_rate_limiting_enforces_429_without_internal_leak(tmp_path: Path) -> None:
    app = create_app(_security_settings(tmp_path, rate_limit_requests_per_minute=2))
    fac_tok = _mint("FACULTY", user_id="fac_rl_01", sections=("CS-3A",))
    blank_png = encode_png_bytes(make_blank_image())

    with TestClient(app, headers={"Authorization": f"Bearer {fac_tok}"}) as client:
        assert client.post("/api/v1/face/detect", files={"file": ("b.png", blank_png, "image/png")}).status_code == 200
        assert client.post("/api/v1/face/detect", files={"file": ("b.png", blank_png, "image/png")}).status_code == 200
        r3 = client.post("/api/v1/face/detect", files={"file": ("b.png", blank_png, "image/png")})
        assert r3.status_code == 429
        assert r3.json()["error"]["code"] == "RATE_LIMIT_EXCEEDED"
