from __future__ import annotations

import base64
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from firebase_admin import auth as fb_auth
from pydantic import ValidationError

from app.config.settings import Settings, get_settings
from app.core.exceptions import AppError
from app.main import create_app
from app.services.identity_directory_service import FirestoreIdentityDirectory
from tests.fixtures.synthetic_faces import encode_png_bytes, make_blank_image, make_synthetic_face_a

VAULT_KEY_B64 = base64.b64encode(b"\x55" * 32).decode("ascii")


@dataclass
class _FakeDocSnapshot:
    id: str
    _data: dict[str, Any] | None

    @property
    def exists(self) -> bool:
        return self._data is not None

    def to_dict(self) -> dict[str, Any] | None:
        return dict(self._data) if self._data is not None else None


class _FakeQuery:
    def __init__(self, docs: list[_FakeDocSnapshot], filters: list[tuple[str, str, Any]] | None = None) -> None:
        self._docs = docs
        self._filters = filters or []

    def where(self, field: str, op: str, value: Any) -> "_FakeQuery":
        return _FakeQuery(self._docs, [*self._filters, (field, op, value)])

    def stream(self):
        out = []
        for doc in self._docs:
            data = doc.to_dict() or {}
            matched = True
            for field, op, value in self._filters:
                if op == "==" and data.get(field) != value:
                    matched = False
                    break
            if matched:
                out.append(doc)
        return iter(out)


class _FakeDocumentRef:
    def __init__(self, store: dict[str, dict[str, Any]], doc_id: str) -> None:
        self._store = store
        self._doc_id = doc_id

    def get(self) -> _FakeDocSnapshot:
        return _FakeDocSnapshot(id=self._doc_id, _data=self._store.get(self._doc_id))


class _FakeCollection:
    def __init__(self, store: dict[str, dict[str, Any]]) -> None:
        self._store = store

    def document(self, doc_id: str) -> _FakeDocumentRef:
        return _FakeDocumentRef(self._store, doc_id)

    def _snapshots(self) -> list[_FakeDocSnapshot]:
        return [_FakeDocSnapshot(id=k, _data=v) for k, v in self._store.items()]

    def where(self, field: str, op: str, value: Any) -> _FakeQuery:
        return _FakeQuery(self._snapshots()).where(field, op, value)

    def stream(self):
        return iter(self._snapshots())


class _FakeFirestoreClient:
    def __init__(
        self,
        *,
        users: dict[str, dict[str, Any]] | None = None,
        students: dict[str, dict[str, Any]] | None = None,
        subjects: dict[str, dict[str, Any]] | None = None,
    ) -> None:
        self._collections: dict[str, dict[str, dict[str, Any]]] = {
            "users": users or {},
            "students": students or {},
            "subjects": subjects or {},
        }

    def collection(self, name: str) -> _FakeCollection:
        return _FakeCollection(self._collections.setdefault(name, {}))


def _base_firebase_settings(tmp_path: Path, **overrides: Any) -> Settings:
    base = get_settings()
    data: dict[str, Any] = {
        "environment": "development",
        "auth_mode": "firebase",
        "identity_directory_mode": "firestore",
        "firebase_project_id": "college-dashboard-test",
        "firebase_firestore_database_id": "(default)",
        "firebase_use_adc": False,
        "yunet_model_path": base.yunet_model_path,
        "sface_model_path": base.sface_model_path,
        "yunet_expected_sha256": base.yunet_expected_sha256,
        "sface_expected_sha256": base.sface_expected_sha256,
        "verify_model_checksums": True,
        "biometric_master_key_b64": VAULT_KEY_B64,
        "biometric_vault_storage_dir": str(tmp_path / "biometric_vault"),
        "test_enrollment_storage_dir": str(tmp_path / "test_enrollments"),
        "detection_score_threshold": 0.5,
    }
    data.update(overrides)
    return Settings(**data)


def _sample_firestore() -> _FakeFirestoreClient:
    return _FakeFirestoreClient(
        users={
            "uid_admin": {
                "id": "uid_admin",
                "role": "admin",
                "name": "System Admin",
                "status": "active",
            },
            "uid_hod_cse": {
                "id": "uid_hod_cse",
                "role": "hod",
                "departmentCode": "CSE",
                "name": "Dr. CSE HOD",
                "status": "active",
            },
            "uid_fac_cse": {
                "id": "uid_fac_cse",
                "role": "faculty",
                "departmentCode": "CSE",
                "assignedSubjectIds": ["sub_cs301"],
                "teachingAssignments": [
                    {
                        "subjectId": "sub_cs301",
                        "subjectCode": "CS301",
                        "section": "Section A",
                        "semester": 5,
                    }
                ],
                "status": "active",
            },
            "uid_lab_cse": {
                "id": "uid_lab_cse",
                "role": "lab_assistant",
                "departmentCode": "CSE",
                "assignedSection": "Section A",
                "assignedSubjectIds": ["sub_cs302_lab"],
                "status": "active",
            },
            "uid_stu_cse_a": {
                "id": "uid_stu_cse_a",
                "role": "student",
                "name": "Aarav Sharma",
                "departmentCode": "CSE",
                "section": "Section A",
                "semester": 5,
                "regId": "22CS101",
                "email": "aarav.private@college.edu",
                "phone": "+919999999999",
                "status": "active",
            },
            "uid_inactive": {
                "id": "uid_inactive",
                "role": "faculty",
                "departmentCode": "CSE",
                "status": "inactive",
            },
            "uid_norole": {
                "id": "uid_norole",
                "departmentCode": "CSE",
                "status": "active",
            },
            "uid_stu_unassigned": {
                "id": "uid_stu_unassigned",
                "role": "student",
                "name": "Unassigned Student",
                "departmentCode": "UNASSIGNED",
                "section": "",
                "status": "active",
            },
        },
        students={
            "st_doc_101": {
                "id": "st_doc_101",
                "userId": "uid_stu_cse_a",
                "name": "Aarav Sharma",
                "rollNumber": "22CS101",
                "departmentCode": "CSE",
                "section": "A",
                "semester": 5,
                "admissionYear": 2023,
                "email": "aarav.student@college.edu",
                "phone": "+919888888888",
                "address": "Private Hostel Room 101",
                "status": "active",
            },
            "st_doc_102": {
                "id": "st_doc_102",
                "userId": "uid_stu_cse_b",
                "name": "Diya Verma",
                "rollNumber": "22CS102",
                "departmentCode": "CSE",
                "section": "B",
                "semester": 5,
                "status": "active",
            },
            "st_doc_ece": {
                "id": "st_doc_ece",
                "userId": "uid_stu_ece_a",
                "name": "Rohan Nair",
                "rollNumber": "22EC001",
                "departmentCode": "ECE",
                "section": "Section A",
                "semester": 3,
                "status": "active",
            },
            "st_doc_inactive": {
                "id": "st_doc_inactive",
                "userId": "uid_stu_inactive",
                "name": "Withdrawn Student",
                "rollNumber": "22CS999",
                "departmentCode": "CSE",
                "section": "A",
                "status": "inactive",
            },
        },
        subjects={
            "sub_cs301": {
                "id": "sub_cs301",
                "code": "CS301",
                "departmentCode": "CSE",
                "sectionFaculty": {
                    "A": {"facultyId": "uid_fac_cse", "facultyName": "Faculty A"},
                    "B": {"facultyId": "uid_other_fac", "facultyName": "Faculty B"},
                },
            },
            "sub_cs302_lab": {
                "id": "sub_cs302_lab",
                "code": "CS302L",
                "departmentCode": "CSE",
                "section": "A",
                "facultyId": "uid_lab_cse",
            },
            "sub_ec201": {
                "id": "sub_ec201",
                "code": "EC201",
                "departmentCode": "ECE",
                "section": "A",
                "facultyId": "uid_other_ece",
            },
        },
    )


def _wire_mock_firebase(
    tmp_path: Path,
    tokens: dict[str, Any],
    db: _FakeFirestoreClient | None = None,
):
    settings = _base_firebase_settings(tmp_path)
    app = create_app(settings)
    fake_db = db or _sample_firestore()
    manager = app.state.engine_services.firebase_manager

    def _fake_verify(token: str, *, check_revoked: bool = True) -> dict[str, Any]:
        entry = tokens.get(token)
        if entry is None:
            raise fb_auth.InvalidIdTokenError("Invalid signature or unknown token.")
        if isinstance(entry, Exception):
            raise entry
        return dict(entry)

    manager.verify_id_token = _fake_verify  # type: ignore[method-assign]
    manager.get_firestore_client = lambda: fake_db  # type: ignore[method-assign]
    return app


def test_firebase_valid_invalid_expired_revoked_and_missing_tokens(tmp_path: Path, capsys) -> None:
    tok_valid = "fb-valid-faculty-token-1234567890"
    tok_expired = "fb-expired-token-1234567890"
    tok_revoked = "fb-revoked-token-1234567890"
    tok_invalid = "fb-invalid-token-1234567890"
    tok_unknown = "fb-unknown-uid-token-1234567890"
    tok_inactive = "fb-inactive-uid-token-1234567890"
    tok_norole = "fb-norole-uid-token-1234567890"

    app = _wire_mock_firebase(
        tmp_path,
        {
            tok_valid: {"uid": "uid_fac_cse", "iat": 1700000000, "exp": 2000000000},
            tok_expired: fb_auth.ExpiredIdTokenError("expired", cause=None),
            tok_revoked: fb_auth.RevokedIdTokenError("revoked"),
            tok_unknown: {"uid": "uid_does_not_exist"},
            tok_inactive: {"uid": "uid_inactive"},
            tok_norole: {"uid": "uid_norole"},
        },
    )

    with TestClient(app) as client:
        # 1. Valid Firebase ID token
        r_ok = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_valid}"})
        assert r_ok.status_code == 200
        body = r_ok.json()
        assert body["user_id"] == "uid_fac_cse"
        assert body["role"] == "FACULTY"
        assert body["department_id"] == "CSE"
        assert body["assigned_section_ids"] == ["A"]
        assert "CS301" in body["assigned_subject_ids"]
        assert body["auth_provider"] == "firebase"

        # 2. Invalid token
        r_inv = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_invalid}"})
        assert r_inv.status_code == 401
        assert r_inv.json()["error"]["code"] == "INVALID_TOKEN"
        assert tok_invalid not in r_inv.text

        # 3. Expired token
        r_exp = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_expired}"})
        assert r_exp.status_code == 401
        assert r_exp.json()["error"]["code"] == "TOKEN_EXPIRED"

        # 4. Revoked token
        r_rev = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_revoked}"})
        assert r_rev.status_code == 401
        assert r_rev.json()["error"]["code"] == "TOKEN_REVOKED"

        # 5. Missing Authorization header
        r_missing = client.get("/api/v1/auth/me")
        assert r_missing.status_code == 401
        assert r_missing.json()["error"]["code"] == "AUTHENTICATION_REQUIRED"

        # 6. Unknown UID -> missing Firestore profile rejected fail-closed
        r_unknown = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_unknown}"})
        assert r_unknown.status_code == 403
        assert r_unknown.json()["error"]["code"] == "PROFILE_NOT_FOUND"

        # 7. Inactive account & missing role rejected fail-closed
        r_inact = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_inactive}"})
        assert r_inact.status_code == 403
        assert r_inact.json()["error"]["code"] == "ACCOUNT_INACTIVE"

        r_norole = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_norole}"})
        assert r_norole.status_code == 403
        assert r_norole.json()["error"]["code"] == "ROLE_NOT_ASSIGNED"

    logs = capsys.readouterr().out
    assert tok_valid not in logs
    assert tok_invalid not in logs
    assert tok_revoked not in logs


def test_firebase_rbac_admin_hod_faculty_lab_assistant_and_student_scopes(tmp_path: Path) -> None:
    tok_admin = "fb-admin-token-1234567890"
    tok_hod = "fb-hod-cse-token-1234567890"
    tok_fac = "fb-fac-cse-token-1234567890"
    tok_lab = "fb-lab-cse-token-1234567890"
    tok_stu = "fb-stu-cse-token-1234567890"

    app = _wire_mock_firebase(
        tmp_path,
        {
            tok_admin: {"uid": "uid_admin"},
            tok_hod: {"uid": "uid_hod_cse"},
            tok_fac: {"uid": "uid_fac_cse"},
            tok_lab: {"uid": "uid_lab_cse"},
            tok_stu: {"uid": "uid_stu_cse_a"},
        },
    )
    face_png = encode_png_bytes(make_synthetic_face_a())

    with TestClient(app) as client:
        # 8. Admin full access
        assert client.get("/api/v1/auth/policy", headers={"Authorization": f"Bearer {tok_admin}"}).status_code == 200
        r_admin_ids = client.get("/api/v1/enrollments/identities", headers={"Authorization": f"Bearer {tok_admin}"})
        assert r_admin_ids.status_code == 200
        admin_visible = {item["identity"]["student_id"] for item in r_admin_ids.json()["identities"]}
        assert {"uid_stu_cse_a", "uid_stu_cse_b", "uid_stu_ece_a"} == admin_visible

        # 9. HOD department restrictions (all sections in CSE allowed; ECE denied; policy denied)
        assert client.get("/api/v1/auth/policy", headers={"Authorization": f"Bearer {tok_hod}"}).status_code == 403
        r_hod_ids = client.get("/api/v1/enrollments/identities", headers={"Authorization": f"Bearer {tok_hod}"})
        assert r_hod_ids.status_code == 200
        hod_visible = {item["identity"]["student_id"] for item in r_hod_ids.json()["identities"]}
        assert hod_visible == {"uid_stu_cse_a", "uid_stu_cse_b"}

        assert (
            client.post(
                "/api/v1/group-photo/analyze",
                headers={"Authorization": f"Bearer {tok_hod}"},
                data={"department_id": "CSE", "section_id": "Section B"},
                files={"file": ("face.png", face_png, "image/png")},
            ).status_code
            == 200
        )
        r_hod_ece = client.post(
            "/api/v1/group-photo/analyze",
            headers={"Authorization": f"Bearer {tok_hod}"},
            data={"department_id": "ECE", "section_id": "A"},
            files={"file": ("face.png", face_png, "image/png")},
        )
        assert r_hod_ece.status_code == 403
        assert r_hod_ece.json()["error"]["code"] == "CROSS_DEPARTMENT_ACCESS_DENIED"

        # 10. Faculty subject + section restrictions ('Section A' normalizes to 'A')
        r_fac_ok = client.post(
            "/api/v1/group-photo/analyze",
            headers={"Authorization": f"Bearer {tok_fac}"},
            data={"department_id": "CSE", "section_id": "Section A", "subject_id": "CS301"},
            files={"file": ("face.png", face_png, "image/png")},
        )
        assert r_fac_ok.status_code == 200

        r_fac_wrong_subj = client.post(
            "/api/v1/group-photo/analyze",
            headers={"Authorization": f"Bearer {tok_fac}"},
            data={"department_id": "CSE", "section_id": "A", "subject_id": "CS399"},
            files={"file": ("face.png", face_png, "image/png")},
        )
        assert r_fac_wrong_subj.status_code == 403
        assert r_fac_wrong_subj.json()["error"]["code"] == "CROSS_SUBJECT_ACCESS_DENIED"

        r_fac_wrong_sec = client.post(
            "/api/v1/face/match",
            headers={"Authorization": f"Bearer {tok_fac}"},
            data={"department_id": "CSE", "section_id": "B", "subject_id": "CS301"},
            files={"file": ("face.png", face_png, "image/png")},
        )
        assert r_fac_wrong_sec.status_code == 403
        assert r_fac_wrong_sec.json()["error"]["code"] == "CROSS_SECTION_ACCESS_DENIED"

        # 11. Lab assistant restricted access (never implicitly elevated to FACULTY)
        r_lab_detect = client.post(
            "/api/v1/face/detect",
            headers={"Authorization": f"Bearer {tok_lab}"},
            data={"department_id": "CSE", "section_id": "A", "subject_id": "CS302L"},
            files={"file": ("face.png", face_png, "image/png")},
        )
        assert r_lab_detect.status_code == 200

        r_lab_list = client.get("/api/v1/enrollments/identities", headers={"Authorization": f"Bearer {tok_lab}"})
        assert r_lab_list.status_code == 200
        assert {item["identity"]["student_id"] for item in r_lab_list.json()["identities"]} == {"uid_stu_cse_a"}

        # Lab assistant MUST be denied face:embedding and enrollment:write
        r_lab_embed = client.post(
            "/api/v1/face/embedding",
            headers={"Authorization": f"Bearer {tok_lab}"},
            files={"file": ("face.png", face_png, "image/png")},
        )
        assert r_lab_embed.status_code == 403
        assert r_lab_embed.json()["error"]["code"] == "INSUFFICIENT_PERMISSIONS"

        r_lab_enroll = client.post(
            "/api/v1/enrollments",
            headers={"Authorization": f"Bearer {tok_lab}"},
            data={"student_id": "uid_stu_cse_a", "consent_granted": "true"},
            files={"files": ("face.png", face_png, "image/png")},
        )
        assert r_lab_enroll.status_code == 403
        assert r_lab_enroll.json()["error"]["code"] == "INSUFFICIENT_PERMISSIONS"

        # 12. Student self-access only (allowed by UID, student_doc_id, rollNumber; denied for peers & staff APIs)
        for self_id in ("uid_stu_cse_a", "st_doc_101", "22CS101"):
            r_self = client.get(
                f"/api/v1/auth/students/{self_id}/self-status",
                headers={"Authorization": f"Bearer {tok_stu}"},
            )
            assert r_self.status_code == 200

        r_cross_stu = client.get(
            "/api/v1/auth/students/22CS102/self-status",
            headers={"Authorization": f"Bearer {tok_stu}"},
        )
        assert r_cross_stu.status_code == 403
        assert r_cross_stu.json()["error"]["code"] == "CROSS_STUDENT_ACCESS_DENIED"
        assert (
            client.get("/api/v1/enrollments/identities", headers={"Authorization": f"Bearer {tok_stu}"}).status_code
            == 403
        )


def test_firebase_spoofed_token_role_and_department_claims_ignored(tmp_path: Path) -> None:
    # 13 & 14: Client token tries to claim admin role & ECE department, but Firestore is authoritative.
    tok_spoof_role = "fb-spoof-role-token-1234567890"
    tok_spoof_dept = "fb-spoof-dept-token-1234567890"

    app = _wire_mock_firebase(
        tmp_path,
        {
            tok_spoof_role: {
                "uid": "uid_stu_cse_a",
                "role": "admin",
                "admin": True,
                "permissions": ["system:configure", "enrollment:write"],
                "departmentCode": "ECE",
            },
            tok_spoof_dept: {
                "uid": "uid_hod_cse",
                "role": "admin",
                "departmentCode": "ECE",
                "department": "ECE",
                "assignedSection": "ALL",
            },
        },
    )

    with TestClient(app) as client:
        r_stu = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_spoof_role}"})
        assert r_stu.status_code == 200
        assert r_stu.json()["role"] == "STUDENT"
        assert r_stu.json()["department_id"] == "CSE"
        assert (
            client.get("/api/v1/auth/policy", headers={"Authorization": f"Bearer {tok_spoof_role}"}).status_code == 403
        )

        r_hod = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_spoof_dept}"})
        assert r_hod.status_code == 200
        assert r_hod.json()["role"] == "HOD"
        assert r_hod.json()["department_id"] == "CSE"
        assert (
            client.post(
                "/api/v1/group-photo/analyze",
                headers={"Authorization": f"Bearer {tok_spoof_dept}"},
                data={"department_id": "ECE"},
                files={"file": ("b.png", encode_png_bytes(make_blank_image()), "image/png")},
            ).status_code
            == 403
        )


def test_firestore_identity_directory_pii_minimization_and_synthetic_isolation(tmp_path: Path) -> None:
    # 15. FirestoreIdentityDirectory resolves student metadata cleanly without PII leaks and rejects inactive/unassigned.
    directory = FirestoreIdentityDirectory(firestore_client=_sample_firestore())
    records = directory.list_identities()
    ids = {r.student_id for r in records}
    assert ids == {"uid_stu_cse_a", "uid_stu_cse_b", "uid_stu_ece_a"}
    assert "uid_stu_inactive" not in ids
    assert "uid_stu_unassigned" not in ids
    assert "uid_fac_cse" not in ids

    by_uid = directory.get_identity("uid_stu_cse_a")
    by_roll = directory.get_identity("22CS101")
    by_doc = directory.get_identity("st_doc_101")
    assert by_uid == by_roll == by_doc
    assert by_uid.is_synthetic is False
    assert by_uid.department_id == "CSE"
    assert by_uid.section_id == "A"
    assert by_uid.semester == 5
    assert by_uid.year == 2023

    # Inactive & unknown records fail closed
    with pytest.raises(AppError) as exc_inact:
        directory.get_identity("22CS999")
    assert exc_inact.value.error_code == "STUDENT_IDENTITY_NOT_FOUND"

    # API response must never expose email, phone, or residential address from Firestore docs
    tok_admin = "fb-admin-pii-check-token-1234567890"
    app = _wire_mock_firebase(tmp_path, {tok_admin: {"uid": "uid_admin"}})
    with TestClient(app) as client:
        resp = client.get("/api/v1/enrollments/identities", headers={"Authorization": f"Bearer {tok_admin}"})
        assert resp.status_code == 200
        raw_text = resp.text
        assert "aarav.private@college.edu" not in raw_text
        assert "aarav.student@college.edu" not in raw_text
        assert "+919999999999" not in raw_text
        assert "Private Hostel Room 101" not in raw_text


def test_production_missing_credentials_and_cors_fail_closed(tmp_path: Path) -> None:
    # 16. Production guardrails fail closed cleanly.
    with pytest.raises(ValidationError):
        Settings(environment="production", auth_mode="hs256_isolated")
    with pytest.raises(ValidationError):
        Settings(environment="staging", identity_directory_mode="synthetic")

    prod_settings = _base_firebase_settings(
        tmp_path,
        environment="production",
        firebase_credentials_json=None,
        firebase_service_account_path=None,
        firebase_use_adc=False,
    )
    app = create_app(prod_settings)
    with TestClient(app) as client:
        # Health stays reachable without leaking config details
        assert client.get("/api/v1/health").status_code == 200

        # Protected auth fails closed with 503 FIREBASE_AUTH_UNAVAILABLE
        r_auth = client.get(
            "/api/v1/auth/me",
            headers={"Authorization": "Bearer some-arbitrary-firebase-jwt-token-12345"},
        )
        assert r_auth.status_code == 503
        assert r_auth.json()["error"]["code"] == "FIREBASE_AUTH_UNAVAILABLE"

        # CORS allows AcademicCore Main Website local dev origin and blocks untrusted origins
        r_cors_ok = client.options(
            "/api/v1/health",
            headers={
                "Origin": "http://localhost:3000",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert r_cors_ok.status_code == 200
        assert r_cors_ok.headers.get("access-control-allow-origin") == "http://localhost:3000"

        r_cors_block = client.options(
            "/api/v1/health",
            headers={
                "Origin": "https://evil.example.com",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert r_cors_block.headers.get("access-control-allow-origin") is None


def test_firebase_preseeded_faculty_fallback_by_uid_field_and_verified_email(tmp_path: Path) -> None:
    fake_db = _FakeFirestoreClient(
        users={
            # Pre-seeded faculty doc ID != Firebase Auth UID (resolved via verified token email)
            "fac_eee_hansh_doc": {
                "role": "faculty",
                "departmentCode": "EEE",
                "email": "hansh.eee@nitandhra.ac.in",
                "status": "active",
            },
            # Pre-seeded faculty doc ID != Firebase Auth UID (resolved via uid field)
            "fac_eee_uid_doc": {
                "uid": "auth_uid_via_field",
                "role": "faculty",
                "departmentCode": "EEE",
                "email": "uidfield.eee@nitandhra.ac.in",
                "status": "active",
            },
            # Ambiguous duplicate email docs -> must fail closed
            "dup_doc_1": {
                "role": "faculty",
                "departmentCode": "EEE",
                "email": "dup.eee@nitandhra.ac.in",
                "status": "active",
            },
            "dup_doc_2": {
                "role": "faculty",
                "departmentCode": "EEE",
                "email": "dup.eee@nitandhra.ac.in",
                "status": "active",
            },
            # Email match bound to a different UID -> must fail closed
            "other_uid_doc": {
                "uid": "some_other_uid",
                "role": "faculty",
                "departmentCode": "EEE",
                "email": "conflict.eee@nitandhra.ac.in",
                "status": "active",
            },
        },
        subjects={
            "sub_ee2051": {
                "id": "sub_ee2051",
                "code": "EE2051",
                "departmentCode": "EEE",
                "section": "Section B",
                "facultyId": "fac_eee_hansh_doc",
            },
        },
    )

    tok_email_fallback = "fb-hansh-email-fallback-1234567890"
    tok_uid_field = "fb-uid-field-fallback-1234567890"
    tok_dup = "fb-dup-email-token-1234567890"
    tok_conflict = "fb-conflict-uid-token-1234567890"
    tok_missing = "fb-missing-profile-token-1234567890"

    app = _wire_mock_firebase(
        tmp_path,
        {
            tok_email_fallback: {
                "uid": "auth_uid_hansh",
                "email": "hansh.eee@nitandhra.ac.in",
                "iat": 1700000000,
                "exp": 2000000000,
            },
            tok_uid_field: {
                "uid": "auth_uid_via_field",
                "email": "uidfield.eee@nitandhra.ac.in",
                "iat": 1700000000,
                "exp": 2000000000,
            },
            tok_dup: {
                "uid": "auth_uid_dup",
                "email": "dup.eee@nitandhra.ac.in",
                "iat": 1700000000,
                "exp": 2000000000,
            },
            tok_conflict: {
                "uid": "auth_uid_attacker",
                "email": "conflict.eee@nitandhra.ac.in",
                "iat": 1700000000,
                "exp": 2000000000,
            },
            tok_missing: {
                "uid": "auth_uid_missing",
                "email": "nobody@nitandhra.ac.in",
                "iat": 1700000000,
                "exp": 2000000000,
            },
        },
        db=fake_db,
    )

    with TestClient(app) as client:
        # 1. Pre-seeded faculty resolved via verified token email & subject assigned to doc ID
        r_email = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_email_fallback}"})
        assert r_email.status_code == 200
        body = r_email.json()
        assert body["user_id"] == "auth_uid_hansh"
        assert body["role"] == "FACULTY"
        assert body["department_id"] == "EEE"
        assert "SUB_EE2051" in body["assigned_subject_ids"]
        assert "EE2051" in body["assigned_subject_ids"]

        # 2. Pre-seeded faculty resolved via uid field fallback
        r_uid = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_uid_field}"})
        assert r_uid.status_code == 200
        assert r_uid.json()["user_id"] == "auth_uid_via_field"

        # 3. Ambiguous duplicate email docs fail closed (403)
        r_dup = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_dup}"})
        assert r_dup.status_code == 403
        assert r_dup.json()["error"]["code"] == "PROFILE_AMBIGUOUS"

        # 4. Email bound to another UID fails closed (403)
        r_conflict = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_conflict}"})
        assert r_conflict.status_code == 403
        assert r_conflict.json()["error"]["code"] == "PROFILE_CONFLICT"

        # 5. Missing profile fails closed (403)
        r_missing = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_missing}"})
        assert r_missing.status_code == 403
        assert r_missing.json()["error"]["code"] == "PROFILE_NOT_FOUND"


def test_firebase_preseeded_student_fallback_and_dept_prefix_normalization(tmp_path: Path) -> None:
    fake_db = _FakeFirestoreClient(
        users={
            # Pre-seeded student doc ID != Auth UID, resolved via verified email
            "preseeded_stu_doc": {
                "role": "student",
                "departmentCode": "EEE",
                "section": "Section B",
                "semester": 3,
                "regId": "525077",
                "email": "525077@student.nitandhra.ac.in",
                "status": "active",
            },
        },
        students={
            # Pre-seeded students doc with empty userId and 'dept-eee' departmentId
            "stu_legacy_525077": {
                "name": "SETU PANDEY",
                "rollNumber": "525077",
                "email": "525077@student.nitandhra.ac.in",
                "departmentId": "dept-eee",
                "section": "Section B",
                "semester": 3,
                "admissionYear": 2025,
                "status": "active",
            },
        },
    )

    tok_stu = "fb-preseeded-student-token-1234567890"
    app = _wire_mock_firebase(
        tmp_path,
        {
            tok_stu: {
                "uid": "auth_uid_525077",
                "email": "525077@student.nitandhra.ac.in",
                "iat": 1700000000,
                "exp": 2000000000,
            },
        },
        db=fake_db,
    )

    with TestClient(app) as client:
        r_me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_stu}"})
        assert r_me.status_code == 200
        assert r_me.json()["role"] == "STUDENT"
        assert r_me.json()["department_id"] == "EEE"

        r_self = client.get("/api/v1/enrollments/me", headers={"Authorization": f"Bearer {tok_stu}"})
        assert r_self.status_code == 200
        ident = r_self.json()["identity"]
        assert ident["department_id"] == "EEE"
        assert ident["section_id"] == "B"
        assert ident["roll_number"] == "525077"
