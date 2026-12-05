from __future__ import annotations

import base64
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from fastapi.testclient import TestClient

from app.config.settings import Settings, get_settings
from app.main import create_app
from tests.fixtures.synthetic_faces import (
    encode_png_bytes,
    make_synthetic_face_a,
    make_synthetic_two_face_group,
)
from tests.integration.test_firebase_auth_and_identity import (
    _FakeFirestoreClient,
    _wire_mock_firebase,
)

VAULT_KEY_B64 = base64.b64encode(b"\x66" * 32).decode("ascii")


def _make_angled_synthetic_face(yaw_shift_px: int) -> np.ndarray:
    """Create a crisp synthetic face with controlled nose/mouth yaw offset across angles."""
    h, w = (320, 320)
    img = np.full((h, w, 3), 210, dtype=np.uint8)
    cx, cy = w // 2, h // 2
    cv2.ellipse(img, (cx, cy), (65, 85), 0, 0, 360, (175, 195, 225), -1)
    cv2.ellipse(img, (cx + yaw_shift_px // 2, cy + 20), (50, 55), 0, 0, 360, (160, 180, 210), -1)
    # Eyes + sockets + high-contrast pupils for clean Laplacian sharpness
    cv2.circle(img, (cx - 28, cy - 22), 14, (140, 155, 185), -1)
    cv2.circle(img, (cx + 28, cy - 22), 14, (140, 155, 185), -1)
    cv2.circle(img, (cx - 28, cy - 22), 7, (250, 250, 250), -1)
    cv2.circle(img, (cx + 28, cy - 22), 7, (250, 250, 250), -1)
    cv2.circle(img, (cx - 28, cy - 22), 3, (25, 25, 25), -1)
    cv2.circle(img, (cx + 28, cy - 22), 3, (25, 25, 25), -1)
    # Nose & mouth shifted conservatively to emulate front / left / right capture angles
    nx = cx + yaw_shift_px
    cv2.ellipse(img, (nx, cy + 8), (8, 18), 0, 0, 360, (125, 145, 185), -1)
    cv2.ellipse(img, (nx, cy + 44), (22, 8), 0, 0, 180, (70, 75, 140), 4)
    cv2.line(img, (nx - 18, cy + 44), (nx + 18, cy + 44), (35, 35, 35), 2)
    cv2.ellipse(img, (cx - 28, cy - 38), (16, 4), 0, 180, 360, (45, 40, 40), 3)
    cv2.ellipse(img, (cx + 28, cy - 38), (16, 4), 0, 180, 360, (45, 40, 40), 3)
    cv2.circle(img, (nx, cy + 6), 5, (30, 30, 30), 1)
    return img


def _diverse_student_files() -> list[tuple[str, tuple[str, bytes, str]]]:
    front_png = encode_png_bytes(_make_angled_synthetic_face(0))
    left_png = encode_png_bytes(_make_angled_synthetic_face(-7))
    right_png = encode_png_bytes(_make_angled_synthetic_face(7))
    return [
        ("files", ("front.png", front_png, "image/png")),
        ("files", ("left.png", left_png, "image/png")),
        ("files", ("right.png", right_png, "image/png")),
    ]


class _WritableFakeDocumentRef:
    def __init__(self, store: dict[str, dict[str, Any]], doc_id: str) -> None:
        self._store = store
        self._doc_id = doc_id

    def get(self):
        from tests.integration.test_firebase_auth_and_identity import _FakeDocSnapshot

        return _FakeDocSnapshot(id=self._doc_id, _data=self._store.get(self._doc_id))

    def set(self, data: dict[str, Any], merge: bool = False) -> None:
        if merge and self._doc_id in self._store:
            merged = dict(self._store[self._doc_id])
            merged.update(data)
            self._store[self._doc_id] = merged
        else:
            self._store[self._doc_id] = dict(data)


class _WritableFakeCollection:
    def __init__(self, store: dict[str, dict[str, Any]]) -> None:
        self._store = store

    def document(self, doc_id: str) -> _WritableFakeDocumentRef:
        return _WritableFakeDocumentRef(self._store, doc_id)

    def _snapshots(self):
        from tests.integration.test_firebase_auth_and_identity import _FakeDocSnapshot

        return [_FakeDocSnapshot(id=k, _data=v) for k, v in self._store.items()]

    def where(self, field: str, op: str, value: Any):
        from tests.integration.test_firebase_auth_and_identity import _FakeQuery

        return _FakeQuery(self._snapshots()).where(field, op, value)

    def stream(self):
        return iter(self._snapshots())


class _WritableFakeFirestore(_FakeFirestoreClient):
    def __init__(self, *, fail_consent_writes: bool = False, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self._collections["biometricConsent"] = {}
        self.fail_consent_writes = fail_consent_writes

    def collection(self, name: str):  # type: ignore[override]
        col = _WritableFakeCollection(self._collections.setdefault(name, {}))
        if name == "biometricConsent" and self.fail_consent_writes:
            class _FailingCollection(_WritableFakeCollection):
                def document(self, doc_id: str):
                    class _FailRef:
                        def set(self, *_args, **_kwargs):
                            raise RuntimeError("Simulated Firestore write outage")

                    return _FailRef()

            return _FailingCollection(self._collections[name])
        return col


def _build_db(*, fail_consent_writes: bool = False) -> _WritableFakeFirestore:
    return _WritableFakeFirestore(
        fail_consent_writes=fail_consent_writes,
        users={
            "uid_stu_1": {
                "id": "uid_stu_1",
                "role": "student",
                "name": "Aarav Sharma",
                "departmentCode": "CSE",
                "section": "Section A",
                "semester": 5,
                "regId": "22CS101",
                "status": "active",
            },
            "uid_stu_2": {
                "id": "uid_stu_2",
                "role": "student",
                "name": "Diya Verma",
                "departmentCode": "CSE",
                "section": "Section B",
                "semester": 5,
                "regId": "22CS102",
                "status": "active",
            },
            "uid_stu_inactive": {
                "id": "uid_stu_inactive",
                "role": "student",
                "name": "Inactive Student",
                "departmentCode": "CSE",
                "section": "Section A",
                "semester": 5,
                "status": "inactive",
            },
            "uid_stu_unassigned": {
                "id": "uid_stu_unassigned",
                "role": "student",
                "name": "Incomplete Student",
                "departmentCode": "UNASSIGNED",
                "section": "",
                "status": "active",
            },
            "uid_fac_cse": {
                "id": "uid_fac_cse",
                "role": "faculty",
                "departmentCode": "CSE",
                "assignedSection": "Section A",
                "assignedSubjectIds": ["CS301"],
                "status": "active",
            },
        },
        students={
            "st_doc_1": {
                "id": "st_doc_1",
                "userId": "uid_stu_1",
                "name": "Aarav Sharma",
                "rollNumber": "22CS101",
                "departmentCode": "CSE",
                "section": "A",
                "semester": 5,
                "admissionYear": 2023,
                "email": "private@student.nitandhra.ac.in",
                "status": "active",
            },
            "st_doc_2": {
                "id": "st_doc_2",
                "userId": "uid_stu_2",
                "name": "Diya Verma",
                "rollNumber": "22CS102",
                "departmentCode": "CSE",
                "section": "B",
                "semester": 5,
                "status": "active",
            },
        },
    )


def _wire_app(tmp_path: Path, db: _WritableFakeFirestore, tokens: dict[str, Any]):
    base = get_settings()
    settings = Settings(
        environment="development",
        auth_mode="firebase",
        identity_directory_mode="firestore",
        firebase_project_id="college-dashboard-test",
        firebase_use_adc=False,
        consent_sync_enabled=True,
        yunet_model_path=base.yunet_model_path,
        sface_model_path=base.sface_model_path,
        yunet_expected_sha256=base.yunet_expected_sha256,
        sface_expected_sha256=base.sface_expected_sha256,
        verify_model_checksums=True,
        biometric_master_key_b64=VAULT_KEY_B64,
        biometric_vault_storage_dir=str(tmp_path / "biometric_vault"),
        test_enrollment_storage_dir=str(tmp_path / "test_enrollments"),
        detection_score_threshold=0.5,
    )
    app = create_app(settings)
    manager = app.state.engine_services.firebase_manager

    def _fake_verify(token: str, *, check_revoked: bool = True) -> dict[str, Any]:
        entry = tokens.get(token)
        if entry is None:
            from firebase_admin import auth as fb_auth

            raise fb_auth.InvalidIdTokenError("Invalid Firebase token")
        return dict(entry)

    manager.verify_id_token = _fake_verify  # type: ignore[method-assign]
    manager.get_firestore_client = lambda: db  # type: ignore[method-assign]
    return app


def test_student_self_enrollment_consent_sync_restart_persistence_withdrawal_and_deletion(
    tmp_path: Path,
) -> None:
    tok_s1 = "fb-student-one-token-1234567890"
    tok_s2 = "fb-student-two-token-1234567890"
    tok_fac = "fb-faculty-cse-token-1234567890"
    tok_inactive = "fb-student-inactive-1234567890"
    tok_unassigned = "fb-student-unassigned-1234567890"

    db = _build_db()
    tokens = {
        tok_s1: {"uid": "uid_stu_1"},
        tok_s2: {"uid": "uid_stu_2"},
        tok_fac: {"uid": "uid_fac_cse"},
        tok_inactive: {"uid": "uid_stu_inactive"},
        tok_unassigned: {"uid": "uid_stu_unassigned"},
    }
    app = _wire_app(tmp_path, db, tokens)

    with TestClient(app) as client:
        # Initial self status -> NOT_ENROLLED cleanly (HTTP 200)
        r_init = client.get("/api/v1/enrollments/me", headers={"Authorization": f"Bearer {tok_s1}"})
        assert r_init.status_code == 200
        assert r_init.json()["enrolled"] is False
        assert r_init.json()["status"] == "NOT_ENROLLED"

        # Invalid token rejected
        r_bad = client.get("/api/v1/enrollments/me", headers={"Authorization": "Bearer invalid-firebase-token-0000"})
        assert r_bad.status_code == 401
        assert r_bad.json()["error"]["code"] == "INVALID_TOKEN"

        # Inactive & unassigned students rejected fail-closed
        assert (
            client.get("/api/v1/enrollments/me", headers={"Authorization": f"Bearer {tok_inactive}"}).status_code
            == 403
        )
        r_unassigned = client.get(
            "/api/v1/enrollments/me", headers={"Authorization": f"Bearer {tok_unassigned}"}
        )
        assert r_unassigned.status_code == 403
        assert r_unassigned.json()["error"]["code"] == "INCOMPLETE_STUDENT_PROFILE"

        # Consent missing rejected
        r_noconsent = client.post(
            "/api/v1/enrollments/me",
            headers={"Authorization": f"Bearer {tok_s1}"},
            data={"consent_granted": "false"},
            files=_diverse_student_files(),
        )
        assert r_noconsent.status_code == 422
        assert r_noconsent.json()["error"]["code"] == "CONSENT_REQUIRED"

        # Valid student self-enrollment succeeds and syncs Firestore biometricConsent/{uid}
        r_enroll = client.post(
            "/api/v1/enrollments/me",
            headers={"Authorization": f"Bearer {tok_s1}"},
            data={
                "consent_granted": "true",
                "consent_policy_version": "v1.0-academiccore-biometric",
            },
            files=_diverse_student_files(),
        )
        assert r_enroll.status_code == 201
        body = r_enroll.json()
        assert body["identity"]["student_id"] == "uid_stu_1"
        assert body["record"]["enrollment_status"] == "ACTIVE"
        assert body["record"]["consent_status"] == "GRANTED"
        assert body["record"]["sample_count"] == 3
        assert body["record"]["vault_template_present"] is True
        assert body["raw_embeddings_exposed"] is False
        assert body["raw_photos_retained"] is False
        assert "private@student.nitandhra.ac.in" not in r_enroll.text

        # Verify Firestore biometricConsent/{uid} ledger contains metadata ONLY (zero vectors/images/keys)
        consent_doc = db._collections["biometricConsent"]["uid_stu_1"]
        assert consent_doc["studentUid"] == "uid_stu_1"
        assert consent_doc["studentDocumentId"] == "st_doc_1"
        assert consent_doc["departmentCode"] == "CSE"
        assert consent_doc["section"] == "A"
        assert consent_doc["consentStatus"] == "GRANTED"
        assert consent_doc["enrollmentStatus"] == "ACTIVE"
        assert consent_doc["sampleCount"] == 3
        for forbidden in ("embedding", "embeddings", "vectors", "ciphertext", "image"):
            assert forbidden not in consent_doc

        # Cross-student isolation: student 2 cannot read/withdraw/delete student 1 via ID routes or write via /enrollments
        assert (
            client.get("/api/v1/enrollments/uid_stu_1", headers={"Authorization": f"Bearer {tok_s2}"}).status_code
            == 403
        )
        assert (
            client.post(
                "/api/v1/enrollments/uid_stu_1/withdraw-consent",
                headers={"Authorization": f"Bearer {tok_s2}"},
            ).status_code
            == 403
        )
        assert (
            client.delete("/api/v1/enrollments/uid_stu_1", headers={"Authorization": f"Bearer {tok_s2}"}).status_code
            == 403
        )
        assert (
            client.post(
                "/api/v1/enrollments",
                headers={"Authorization": f"Bearer {tok_s2}"},
                data={"student_id": "uid_stu_1", "consent_granted": "true"},
                files=_diverse_student_files(),
            ).status_code
            == 403
        )

        # Faculty still can inspect scoped identities in Section A
        r_fac_list = client.get("/api/v1/enrollments/identities", headers={"Authorization": f"Bearer {tok_fac}"})
        assert r_fac_list.status_code == 200
        assert any(i["identity"]["student_id"] == "uid_stu_1" for i in r_fac_list.json()["identities"])

    # Simulate backend restart with a brand-new FastAPI app pointing at the same vault dir
    restarted_app = _wire_app(tmp_path, db, tokens)
    with TestClient(restarted_app) as restarted_client:
        r_after_restart = restarted_client.get(
            "/api/v1/enrollments/me", headers={"Authorization": f"Bearer {tok_s1}"}
        )
        assert r_after_restart.status_code == 200
        assert r_after_restart.json()["enrolled"] is True
        assert r_after_restart.json()["status"] == "ENROLLED"
        assert r_after_restart.json()["record"]["vault_template_present"] is True

        # Active template matches probe image
        front_png = encode_png_bytes(_make_angled_synthetic_face(0))
        r_match_on = restarted_client.post(
            "/api/v1/face/match",
            headers={"Authorization": f"Bearer {tok_fac}"},
            data={"department_id": "CSE", "section_id": "A"},
            files={"file": ("probe.png", front_png, "image/png")},
        )
        assert r_match_on.status_code == 200
        assert r_match_on.json()["matches"][0]["status"] == "MATCHED"
        assert r_match_on.json()["matches"][0]["matched_student_id"] == "uid_stu_1"

        # Withdraw consent immediately disables matching & syncs Firestore
        r_withdraw = restarted_client.post(
            "/api/v1/enrollments/me/withdraw-consent",
            headers={"Authorization": f"Bearer {tok_s1}"},
        )
        assert r_withdraw.status_code == 200
        assert r_withdraw.json()["record"]["consent_status"] == "WITHDRAWN"
        assert r_withdraw.json()["record"]["vault_template_present"] is False
        assert db._collections["biometricConsent"]["uid_stu_1"]["consentStatus"] == "WITHDRAWN"

        r_match_off = restarted_client.post(
            "/api/v1/face/match",
            headers={"Authorization": f"Bearer {tok_fac}"},
            data={"department_id": "CSE", "section_id": "A"},
            files={"file": ("probe.png", front_png, "image/png")},
        )
        assert r_match_off.status_code == 200
        assert r_match_off.json()["matches"][0]["status"] == "UNKNOWN"

        # Permanent deletion & idempotency
        r_del1 = restarted_client.delete("/api/v1/enrollments/me", headers={"Authorization": f"Bearer {tok_s1}"})
        assert r_del1.status_code == 200
        assert r_del1.json()["record"]["deletion_status"] == "DELETED"
        assert r_del1.json()["record"]["vault_template_present"] is False
        assert db._collections["biometricConsent"]["uid_stu_1"]["enrollmentStatus"] == "DELETED"

        r_del2 = restarted_client.delete("/api/v1/enrollments/me", headers={"Authorization": f"Bearer {tok_s1}"})
        assert r_del2.status_code == 200
        assert r_del2.json()["record"]["deletion_status"] == "DELETED"


def test_self_enrollment_quality_duplicates_pose_diversity_and_sync_failure_rollback(
    tmp_path: Path,
) -> None:
    tok_s1 = "fb-student-quality-token-1234567890"
    db = _build_db(fail_consent_writes=False)
    app = _wire_app(tmp_path, db, {tok_s1: {"uid": "uid_stu_1"}})

    front_img = _make_angled_synthetic_face(0)
    front_png = encode_png_bytes(front_img)
    blurry_png = encode_png_bytes(cv2.GaussianBlur(front_img, (21, 21), 8.0))
    multi_face_png = encode_png_bytes(make_synthetic_two_face_group())

    with TestClient(app) as client:
        # 1. Blurry sample rejected
        r_blur = client.post(
            "/api/v1/enrollments/me",
            headers={"Authorization": f"Bearer {tok_s1}"},
            data={"consent_granted": "true"},
            files=[
                ("files", ("blur.png", blurry_png, "image/png")),
                ("files", ("l.png", encode_png_bytes(_make_angled_synthetic_face(-7)), "image/png")),
                ("files", ("r.png", encode_png_bytes(_make_angled_synthetic_face(7)), "image/png")),
            ],
        )
        assert r_blur.status_code == 422
        assert r_blur.json()["error"]["code"] == "INSUFFICIENT_FACE_QUALITY"

        # 2. Multi-face image rejected
        r_multi = client.post(
            "/api/v1/enrollments/me",
            headers={"Authorization": f"Bearer {tok_s1}"},
            data={"consent_granted": "true"},
            files=[
                ("files", ("multi.png", multi_face_png, "image/png")),
                ("files", ("l.png", encode_png_bytes(_make_angled_synthetic_face(-7)), "image/png")),
                ("files", ("r.png", encode_png_bytes(_make_angled_synthetic_face(7)), "image/png")),
            ],
        )
        assert r_multi.status_code == 422
        assert r_multi.json()["error"]["code"] == "MULTIPLE_FACES_IN_ENROLLMENT_IMAGE"

        # 3. Duplicate samples rejected
        r_dup = client.post(
            "/api/v1/enrollments/me",
            headers={"Authorization": f"Bearer {tok_s1}"},
            data={"consent_granted": "true"},
            files=[
                ("files", ("f1.png", front_png, "image/png")),
                ("files", ("f2.png", front_png, "image/png")),
                ("files", ("r.png", encode_png_bytes(_make_angled_synthetic_face(7)), "image/png")),
            ],
        )
        assert r_dup.status_code == 422
        assert r_dup.json()["error"]["code"] == "DUPLICATE_ENROLLMENT_SAMPLE"

        # 4. Different pixels (brightness jitter) at the EXACT SAME fixed pose rejected for low pose diversity
        front_bright_a = encode_png_bytes(np.clip(front_img.astype(np.int16) + 12, 0, 255).astype(np.uint8))
        front_bright_b = encode_png_bytes(np.clip(front_img.astype(np.int16) - 12, 0, 255).astype(np.uint8))
        r_fixed_pose = client.post(
            "/api/v1/enrollments/me",
            headers={"Authorization": f"Bearer {tok_s1}"},
            data={"consent_granted": "true"},
            files=[
                ("files", ("f1.png", front_png, "image/png")),
                ("files", ("f2.png", front_bright_a, "image/png")),
                ("files", ("f3.png", front_bright_b, "image/png")),
            ],
        )
        assert r_fixed_pose.status_code == 422
        assert r_fixed_pose.json()["error"]["code"] == "INSUFFICIENT_POSE_DIVERSITY"

        # 5. Enroll valid samples first so we can verify rollback preserves prior enrollment on sync outage
        r_ok = client.post(
            "/api/v1/enrollments/me",
            headers={"Authorization": f"Bearer {tok_s1}"},
            data={"consent_granted": "true"},
            files=_diverse_student_files(),
        )
        assert r_ok.status_code == 201
        initial_updated_ts = r_ok.json()["record"]["updated_timestamp"]

        # 6. Simulate Firestore consent sync outage during re-enrollment: fails closed & rolls back local vault
        db.fail_consent_writes = True
        r_sync_fail = client.post(
            "/api/v1/enrollments/me",
            headers={"Authorization": f"Bearer {tok_s1}"},
            data={"consent_granted": "true", "reenroll": "true"},
            files=_diverse_student_files(),
        )
        assert r_sync_fail.status_code == 503
        assert r_sync_fail.json()["error"]["code"] == "CONSENT_SYNC_FAILED"

        # Verify previous active enrollment was rolled back cleanly (not overwritten or deleted!)
        r_preserved = client.get("/api/v1/enrollments/me", headers={"Authorization": f"Bearer {tok_s1}"})
        assert r_preserved.status_code == 200
        assert r_preserved.json()["record"]["enrollment_status"] == "ACTIVE"
        assert r_preserved.json()["record"]["updated_timestamp"] == initial_updated_ts


def test_concurrent_self_enrollments_prevent_duplicate_biometrics_across_students(
    tmp_path: Path,
) -> None:
    import concurrent.futures

    tok_s1 = "fb-concurrent-s1-token-1234567890"
    tok_s2 = "fb-concurrent-s2-token-1234567890"
    db = _build_db(fail_consent_writes=False)
    app = _wire_app(tmp_path, db, {tok_s1: {"uid": "uid_stu_1"}, tok_s2: {"uid": "uid_stu_2"}})

    def _enroll(token: str) -> int:
        with TestClient(app) as client:
            resp = client.post(
                "/api/v1/enrollments/me",
                headers={"Authorization": f"Bearer {token}"},
                data={"consent_granted": "true"},
                files=_diverse_student_files(),
            )
            return resp.status_code

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(_enroll, tok_s1)
        f2 = pool.submit(_enroll, tok_s2)
        statuses = sorted([f1.result(), f2.result()])

    # Exactly one student succeeds (201) and the concurrent duplicate identity fails closed (409)
    assert statuses == [201, 409]


def test_unapproved_policy_version_and_missing_firebase_uid_rejected_fail_closed(
    tmp_path: Path,
) -> None:
    import pytest
    from app.core.exceptions import AppError
    from app.repositories.encrypted_biometric_repository import EnrollmentConsentRecord
    from app.security.auth import AuthenticatedUser
    from app.services.consent_sync_service import BiometricConsentSyncService
    from app.services.identity_directory_service import TrustedStudentIdentity

    tok_s1 = "fb-policy-test-s1-token-1234567890"
    db = _build_db(fail_consent_writes=False)
    app = _wire_app(tmp_path, db, {tok_s1: {"uid": "uid_stu_1"}})

    with TestClient(app) as client:
        for bad_policy in ("arbitrary-client-policy-v99", "v1.0-synthetic-pilot", "   "):
            r_bad_policy = client.post(
                "/api/v1/enrollments/me",
                headers={"Authorization": f"Bearer {tok_s1}"},
                data={
                    "consent_granted": "true",
                    "consent_policy_version": bad_policy,
                },
                files=_diverse_student_files(),
            )
            assert r_bad_policy.status_code == 422
            assert r_bad_policy.json()["error"]["code"] == "INVALID_CONSENT_POLICY_VERSION"

    # Missing firebase_uid on a non-synthetic identity must fail closed and never fall back to student_id
    missing_uid_ident = TrustedStudentIdentity(
        student_id="st_doc_orphan",
        display_label="Orphan Student (22CS900)",
        department_id="CSE",
        section_id="A",
        enrollment_eligible=True,
        is_synthetic=False,
        firebase_uid=None,
        student_doc_id="st_doc_orphan",
    )

    enrollment_svc = app.state.engine_services.enrollment
    original_get_identity = enrollment_svc._identities.get_identity
    original_get_identity_by_uid = getattr(enrollment_svc._identities, "get_identity_by_uid", None)
    try:
        enrollment_svc._identities.get_identity = lambda _sid: missing_uid_ident  # type: ignore[method-assign]
        if original_get_identity_by_uid is not None:
            enrollment_svc._identities.get_identity_by_uid = lambda _uid: missing_uid_ident  # type: ignore[method-assign]
        fake_user = AuthenticatedUser(
            user_id="st_doc_orphan",
            role="STUDENT",
            department_id="CSE",
            assigned_section_ids=("A",),
            token_id=None,
            issued_at=100,
            expires_at=9999999999,
            permissions=frozenset({"enrollment:read_self", "enrollment:write_self"}),
            auth_provider="firebase",
        )
        with pytest.raises(AppError) as exc_info:
            enrollment_svc.resolve_verified_self_identity(fake_user)
        assert exc_info.value.status_code == 403
        assert exc_info.value.error_code == "IDENTITY_UID_MISSING"
    finally:
        enrollment_svc._identities.get_identity = original_get_identity  # type: ignore[method-assign]
        if original_get_identity_by_uid is not None:
            enrollment_svc._identities.get_identity_by_uid = original_get_identity_by_uid  # type: ignore[method-assign]

    dummy_record = EnrollmentConsentRecord(
        student_id="st_doc_orphan",
        department_id="CSE",
        section_id="A",
        consent_status="GRANTED",
        consent_timestamp="2026-12-05T12:00:00Z",
        consent_policy_version="v1.0-academiccore-biometric",
        consent_granted_by="st_doc_orphan",
        withdrawal_timestamp=None,
        enrollment_timestamp="2026-12-05T12:00:00Z",
        updated_timestamp="2026-12-05T12:00:00Z",
        template_version="sface_2021dec_5pt112_v1",
        key_id="kek-v1",
        sample_count=3,
        enrollment_status="ACTIVE",
        deletion_status="NOT_DELETED",
        deleted_at=None,
        vault_template_present=True,
    )
    with pytest.raises(AppError) as sync_exc:
        BiometricConsentSyncService.build_firestore_payload(
            identity=missing_uid_ident,
            record=dummy_record,
        )
    assert sync_exc.value.error_code == "IDENTITY_UID_MISSING"


def test_phase_4c32a_security_remediation_regressions(tmp_path: Path) -> None:
    """Verify Findings 1, 2, 4, and 6 from Phase 4C.3.2A fail closed with regression coverage."""
    import pytest
    from pydantic import ValidationError

    from app.services.engine_registry import build_engine_services
    from app.services.identity_directory_service import (
        FirestoreIdentityDirectory,
        SyntheticIdentityDirectory,
        TrustedStudentIdentity,
    )
    from tests.integration.test_firebase_auth_and_identity import _base_firebase_settings

    # Finding 1: synthetic identity directory is forbidden whenever auth_mode == "firebase" (even in development)
    with pytest.raises(ValidationError):
        _base_firebase_settings(tmp_path, environment="development", identity_directory_mode="synthetic")

    # Finding 1 defense-in-depth in engine_registry.build_engine_services even if Settings validators were bypassed
    base_settings = _base_firebase_settings(tmp_path)
    bypassed = base_settings.model_copy(update={"identity_directory_mode": "synthetic"})
    with pytest.raises(ValueError, match="Synthetic identity directory"):
        build_engine_services(bypassed)

    # Finding 4: synthetic pilot consent policy is rejected whenever auth_mode == "firebase"
    with pytest.raises(ValidationError):
        _base_firebase_settings(tmp_path, consent_policy_version="v1.0-synthetic-pilot")
    with pytest.raises(ValidationError):
        _base_firebase_settings(
            tmp_path,
            approved_consent_policy_versions=["v1.0-academiccore-biometric", "v1.0-synthetic-pilot"],
        )
    with pytest.raises(ValidationError):
        _base_firebase_settings(
            tmp_path,
            consent_policy_version="v2.0-unlisted",
            approved_consent_policy_versions=["v1.0-academiccore-biometric"],
        )

    # Finding 2: TrustedStudentIdentity defaults is_synthetic=False; SyntheticIdentityDirectory marks True explicitly
    default_ident = TrustedStudentIdentity(
        student_id="st_real_1",
        display_label="Real Student",
        department_id="CSE",
        section_id="A",
    )
    assert default_ident.is_synthetic is False
    synthetic_records = SyntheticIdentityDirectory().list_identities()
    assert len(synthetic_records) == 5
    assert all(record.is_synthetic is True for record in synthetic_records)

    # Finding 6: FirestoreIdentityDirectory isolates firebase_uid lookups from colliding rollNumber / student_doc_id
    colliding_db = _FakeFirestoreClient(
        users={
            "uid_student_a": {
                "id": "uid_student_a",
                "role": "student",
                "name": "Student Alpha",
                "departmentCode": "CSE",
                "section": "A",
                "status": "active",
            },
            "uid_student_b": {
                "id": "uid_student_b",
                "role": "student",
                "name": "Student Beta",
                "departmentCode": "CSE",
                "section": "B",
                "status": "active",
            },
        },
        students={
            "st_a": {
                "id": "st_a",
                "userId": "uid_student_a",
                "name": "Student Alpha",
                "rollNumber": "uid_student_b",
                "departmentCode": "CSE",
                "section": "A",
                "status": "active",
            },
            "st_b": {
                "id": "st_b",
                "userId": "uid_student_b",
                "name": "Student Beta",
                "rollNumber": "22CS099",
                "departmentCode": "CSE",
                "section": "B",
                "status": "active",
            },
        },
    )
    directory = FirestoreIdentityDirectory(firestore_client=colliding_db)
    resolved_by_uid = directory.get_identity_by_uid("uid_student_b")
    resolved_by_generic = directory.get_identity("uid_student_b")
    assert resolved_by_uid.firebase_uid == "uid_student_b"
    assert resolved_by_uid.student_doc_id == "st_b"
    assert resolved_by_generic.firebase_uid == "uid_student_b"
    assert resolved_by_generic.student_doc_id == "st_b"



