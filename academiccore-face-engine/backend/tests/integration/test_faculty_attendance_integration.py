from __future__ import annotations

import base64
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from fastapi.testclient import TestClient

from app.config.settings import Settings, get_settings
from app.main import create_app
from app.services.identity_directory_service import SyntheticIdentityDirectory
from tests.fixtures.synthetic_faces import (
    encode_png_bytes,
    make_blank_image,
    make_synthetic_face_a,
    make_synthetic_face_b,
)
from tests.integration.test_self_enrollment_and_consent import (
    _WritableFakeFirestore,
    _make_angled_synthetic_face,
)

VAULT_KEY_B64 = base64.b64encode(b"\x77" * 32).decode("ascii")


def _diverse_student_files_a() -> list[tuple[str, tuple[str, bytes, str]]]:
    return [
        ("files", ("front.png", encode_png_bytes(_make_angled_synthetic_face(0)), "image/png")),
        ("files", ("left.png", encode_png_bytes(_make_angled_synthetic_face(-6)), "image/png")),
        ("files", ("right.png", encode_png_bytes(_make_angled_synthetic_face(6)), "image/png")),
    ]


def _orthogonal_unit_vec(seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    vec = rng.normal(size=128).astype(np.float32)
    return (vec / np.linalg.norm(vec)).astype(np.float32)


def _attendance_firestore_db() -> _WritableFakeFirestore:
    return _WritableFakeFirestore(
        users={
            "uid_admin": {"id": "uid_admin", "role": "admin", "name": "Admin User", "status": "active"},
            "uid_hod_cse": {
                "id": "uid_hod_cse",
                "role": "hod",
                "departmentCode": "CSE",
                "name": "HOD CSE",
                "status": "active",
            },
            "uid_fac_cse_a": {
                "id": "uid_fac_cse_a",
                "role": "faculty",
                "departmentCode": "CSE",
                "name": "Prof CSE A",
                "assignedSubjectIds": ["sub_cs501"],
                "teachingAssignments": [
                    {
                        "subjectId": "sub_cs501",
                        "subjectCode": "CS501",
                        "departmentCode": "CSE",
                        "semester": 5,
                        "section": "Section A",
                    }
                ],
                "status": "active",
            },
            "uid_fac_cse_b": {
                "id": "uid_fac_cse_b",
                "role": "faculty",
                "departmentCode": "CSE",
                "name": "Prof CSE B",
                "assignedSubjectIds": ["sub_cs501"],
                "teachingAssignments": [
                    {
                        "subjectId": "sub_cs501",
                        "subjectCode": "CS501",
                        "departmentCode": "CSE",
                        "semester": 5,
                        "section": "Section B",
                    }
                ],
                "status": "active",
            },
            "uid_fac_ece_a": {
                "id": "uid_fac_ece_a",
                "role": "faculty",
                "departmentCode": "ECE",
                "name": "Prof ECE A",
                "assignedSubjectIds": ["sub_ec301"],
                "teachingAssignments": [
                    {
                        "subjectId": "sub_ec301",
                        "subjectCode": "EC301",
                        "departmentCode": "ECE",
                        "semester": 3,
                        "section": "Section A",
                    }
                ],
                "status": "active",
            },
            # Students in CSE Sem 5 Section A
            "uid_stu_cse5a_consented": {
                "id": "uid_stu_cse5a_consented",
                "role": "student",
                "name": "Consented CSE5A",
                "departmentCode": "CSE",
                "section": "Section A",
                "semester": 5,
                "regId": "22CS101",
                "email": "secret.consented@college.edu",
                "phone": "+919000000001",
                "status": "active",
            },
            "uid_stu_cse5a_unconsented": {
                "id": "uid_stu_cse5a_unconsented",
                "role": "student",
                "name": "Unconsented CSE5A",
                "departmentCode": "CSE",
                "section": "Section A",
                "semester": 5,
                "regId": "22CS102",
                "email": "secret.unconsented@college.edu",
                "phone": "+919000000002",
                "status": "active",
            },
            "uid_stu_cse5a_withdrawn": {
                "id": "uid_stu_cse5a_withdrawn",
                "role": "student",
                "name": "Withdrawn CSE5A",
                "departmentCode": "CSE",
                "section": "Section A",
                "semester": 5,
                "regId": "22CS103",
                "status": "active",
            },
            "uid_stu_cse5a_deleted": {
                "id": "uid_stu_cse5a_deleted",
                "role": "student",
                "name": "Deleted CSE5A",
                "departmentCode": "CSE",
                "section": "Section A",
                "semester": 5,
                "regId": "22CS104",
                "status": "active",
            },
            "uid_stu_cse5a_inactive": {
                "id": "uid_stu_cse5a_inactive",
                "role": "student",
                "name": "Inactive CSE5A",
                "departmentCode": "CSE",
                "section": "Section A",
                "semester": 5,
                "regId": "22CS105",
                "status": "inactive",
            },
            # Student in SAME dept+section (CSE A), DIFFERENT semester (Sem 3)
            "uid_stu_cse3a_other_sem": {
                "id": "uid_stu_cse3a_other_sem",
                "role": "student",
                "name": "OtherSem CSE3A",
                "departmentCode": "CSE",
                "section": "Section A",
                "semester": 3,
                "regId": "23CS001",
                "status": "active",
            },
            # Student in SAME dept+sem (CSE Sem 5), DIFFERENT section (Section B)
            "uid_stu_cse5b_other_sec": {
                "id": "uid_stu_cse5b_other_sec",
                "role": "student",
                "name": "OtherSec CSE5B",
                "departmentCode": "CSE",
                "section": "Section B",
                "semester": 5,
                "regId": "22CS201",
                "status": "active",
            },
            # Student in DIFFERENT dept (ECE Sem 3 Section A)
            "uid_stu_ece3a": {
                "id": "uid_stu_ece3a",
                "role": "student",
                "name": "OtherDept ECE3A",
                "departmentCode": "ECE",
                "section": "Section A",
                "semester": 3,
                "regId": "23EC001",
                "status": "active",
            },
        },
        students={
            "st_cse5a_1": {
                "id": "st_cse5a_1",
                "userId": "uid_stu_cse5a_consented",
                "name": "Consented CSE5A",
                "rollNumber": "22CS101",
                "departmentCode": "CSE",
                "section": "Section A",
                "semester": 5,
                "email": "secret.consented@college.edu",
                "phone": "+919000000001",
                "status": "active",
            },
            "st_cse5a_2": {
                "id": "st_cse5a_2",
                "userId": "uid_stu_cse5a_unconsented",
                "name": "Unconsented CSE5A",
                "rollNumber": "22CS102",
                "departmentCode": "CSE",
                "section": "A",
                "semester": 5,
                "status": "active",
            },
            "st_cse5a_3": {
                "id": "st_cse5a_3",
                "userId": "uid_stu_cse5a_withdrawn",
                "name": "Withdrawn CSE5A",
                "rollNumber": "22CS103",
                "departmentCode": "CSE",
                "section": "A",
                "semester": 5,
                "status": "active",
            },
            "st_cse5a_4": {
                "id": "st_cse5a_4",
                "userId": "uid_stu_cse5a_deleted",
                "name": "Deleted CSE5A",
                "rollNumber": "22CS104",
                "departmentCode": "CSE",
                "section": "A",
                "semester": 5,
                "status": "active",
            },
            "st_cse5a_5": {
                "id": "st_cse5a_5",
                "userId": "uid_stu_cse5a_inactive",
                "name": "Inactive CSE5A",
                "rollNumber": "22CS105",
                "departmentCode": "CSE",
                "section": "A",
                "semester": 5,
                "status": "inactive",
            },
            "st_cse3a_1": {
                "id": "st_cse3a_1",
                "userId": "uid_stu_cse3a_other_sem",
                "name": "OtherSem CSE3A",
                "rollNumber": "23CS001",
                "departmentCode": "CSE",
                "section": "Section A",
                "semester": 3,
                "status": "active",
            },
            "st_cse5b_1": {
                "id": "st_cse5b_1",
                "userId": "uid_stu_cse5b_other_sec",
                "name": "OtherSec CSE5B",
                "rollNumber": "22CS201",
                "departmentCode": "CSE",
                "section": "Section B",
                "semester": 5,
                "status": "active",
            },
            "st_ece3a_1": {
                "id": "st_ece3a_1",
                "userId": "uid_stu_ece3a",
                "name": "OtherDept ECE3A",
                "rollNumber": "23EC001",
                "departmentCode": "ECE",
                "section": "Section A",
                "semester": 3,
                "status": "active",
            },
        },
        subjects={
            "sub_cs501": {
                "id": "sub_cs501",
                "code": "CS501",
                "name": "Distributed Systems",
                "departmentCode": "CSE",
                "semester": 5,
                "sectionFaculty": {
                    "A": {"facultyId": "uid_fac_cse_a", "facultyName": "Prof CSE A"},
                    "B": {"facultyId": "uid_fac_cse_b", "facultyName": "Prof CSE B"},
                },
                "status": "active",
            },
            "sub_cs502_only_a": {
                "id": "sub_cs502_only_a",
                "code": "CS502",
                "name": "Compiler Design (Section A Only)",
                "departmentCode": "CSE",
                "semester": 5,
                "section": "Section A",
                "facultyId": "uid_fac_cse_a",
                "status": "active",
            },
            "sub_ec301": {
                "id": "sub_ec301",
                "code": "EC301",
                "name": "Digital Signal Processing",
                "departmentCode": "ECE",
                "semester": 3,
                "section": "Section A",
                "facultyId": "uid_fac_ece_a",
                "status": "active",
            },
        },
    )


def _wire_app(tmp_path: Path, db: _WritableFakeFirestore, tokens: dict[str, dict[str, Any]]):
    base = get_settings()
    settings = Settings(
        environment="development",
        auth_mode="firebase",
        identity_directory_mode="firestore",
        firebase_project_id="college-dashboard-test",
        firebase_use_adc=False,
        yunet_model_path=base.yunet_model_path,
        sface_model_path=base.sface_model_path,
        yunet_expected_sha256=base.yunet_expected_sha256,
        sface_expected_sha256=base.sface_expected_sha256,
        verify_model_checksums=True,
        biometric_master_key_b64=VAULT_KEY_B64,
        biometric_vault_storage_dir=str(tmp_path / "biometric_vault"),
        test_enrollment_storage_dir=str(tmp_path / "test_enrollments"),
        detection_score_threshold=0.5,
        consent_sync_enabled=True,
    )
    app = create_app(settings)
    manager = app.state.engine_services.firebase_manager
    manager.verify_id_token = lambda tok, check_revoked=True: dict(tokens[tok])  # type: ignore[method-assign]
    manager.get_firestore_client = lambda: db  # type: ignore[method-assign]
    return app


def test_faculty_attendance_authorization_scope_and_fail_closed_guards(tmp_path: Path) -> None:
    """Covers Requirements 1-8 & 19: RBAC, subject/section/semester checks, missing scope, and student block."""
    db = _attendance_firestore_db()
    tokens = {
        "fb-tok-fac-cse-a-1234567890": {"uid": "uid_fac_cse_a"},
        "fb-tok-fac-cse-b-1234567890": {"uid": "uid_fac_cse_b"},
        "fb-tok-fac-ece-a-1234567890": {"uid": "uid_fac_ece_a"},
        "fb-tok-stu-cse-a-1234567890": {"uid": "uid_stu_cse5a_consented"},
        "fb-tok-hod-cse-123456789012": {"uid": "uid_hod_cse"},
    }
    app = _wire_app(tmp_path, db, tokens)
    photo_bytes = encode_png_bytes(_make_angled_synthetic_face(0))

    with TestClient(app) as client:
        # 2. Faculty from another section receives 403
        r_cross_sec = client.post(
            "/api/v1/attendance/analyze-photo",
            headers={"Authorization": "Bearer fb-tok-fac-cse-a-1234567890"},
            data={"department_id": "CSE", "section_id": "Section B", "subject_id": "sub_cs501"},
            files={"file": ("class.png", photo_bytes, "image/png")},
        )
        assert r_cross_sec.status_code == 403
        assert r_cross_sec.json()["error"]["code"] == "CROSS_SECTION_ACCESS_DENIED"

        # 3. Faculty from another department receives 403
        r_cross_dept = client.post(
            "/api/v1/attendance/analyze-photo",
            headers={"Authorization": "Bearer fb-tok-fac-ece-a-1234567890"},
            data={"department_id": "CSE", "section_id": "Section A", "subject_id": "sub_cs501"},
            files={"file": ("class.png", photo_bytes, "image/png")},
        )
        assert r_cross_dept.status_code == 403

        # 4. Unassigned subject receives 403
        r_unassigned_subj = client.post(
            "/api/v1/attendance/analyze-photo",
            headers={"Authorization": "Bearer fb-tok-fac-cse-a-1234567890"},
            data={"department_id": "CSE", "section_id": "Section A", "subject_id": "sub_cs999"},
            files={"file": ("class.png", photo_bytes, "image/png")},
        )
        assert r_unassigned_subj.status_code == 403
        assert r_unassigned_subj.json()["error"]["code"] == "CROSS_SUBJECT_ACCESS_DENIED"

        # 5. Missing/empty/non-concrete scope fields fail closed (both /attendance and /group-photo)
        r_missing_scope = client.post(
            "/api/v1/attendance/analyze-photo",
            headers={"Authorization": "Bearer fb-tok-fac-cse-a-1234567890"},
            data={"department_id": "CSE", "section_id": "ALL", "subject_id": "sub_cs501"},
            files={"file": ("class.png", photo_bytes, "image/png")},
        )
        assert r_missing_scope.status_code == 422

        r_group_missing_scope = client.post(
            "/api/v1/group-photo/analyze",
            headers={"Authorization": "Bearer fb-tok-fac-cse-a-1234567890"},
            files={"file": ("class.png", photo_bytes, "image/png")},
        )
        assert r_group_missing_scope.status_code == 422

        # 6. Wrong subject-section combination fails closed (HOD testing Section B on Section-A-only subject)
        r_wrong_subj_sec = client.post(
            "/api/v1/attendance/analyze-photo",
            headers={"Authorization": "Bearer fb-tok-hod-cse-123456789012"},
            data={"department_id": "CSE", "section_id": "Section B", "subject_id": "sub_cs502_only_a"},
            files={"file": ("class.png", photo_bytes, "image/png")},
        )
        assert r_wrong_subj_sec.status_code == 403
        assert r_wrong_subj_sec.json()["error"]["code"] == "SUBJECT_SECTION_MISMATCH"

        # 7. Wrong semester fails closed
        r_wrong_sem = client.post(
            "/api/v1/attendance/analyze-photo",
            headers={"Authorization": "Bearer fb-tok-fac-cse-a-1234567890"},
            data={
                "department_id": "CSE",
                "section_id": "Section A",
                "subject_id": "sub_cs501",
                "semester": "3",
            },
            files={"file": ("class.png", photo_bytes, "image/png")},
        )
        assert r_wrong_sem.status_code == 422
        assert r_wrong_sem.json()["error"]["code"] == "SEMESTER_MISMATCH"

        # 8. Student role cannot call faculty attendance readiness or analysis
        r_stu_ready = client.get(
            "/api/v1/attendance/roster-readiness",
            headers={"Authorization": "Bearer fb-tok-stu-cse-a-1234567890"},
            params={"department_id": "CSE", "section_id": "A", "subject_id": "sub_cs501"},
        )
        assert r_stu_ready.status_code == 403
        assert r_stu_ready.json()["error"]["code"] == "INSUFFICIENT_PERMISSIONS"

        r_stu_analyze = client.post(
            "/api/v1/attendance/analyze-photo",
            headers={"Authorization": "Bearer fb-tok-stu-cse-a-1234567890"},
            data={"department_id": "CSE", "section_id": "A", "subject_id": "sub_cs501"},
            files={"file": ("class.png", photo_bytes, "image/png")},
        )
        assert r_stu_analyze.status_code == 403
        assert r_stu_analyze.json()["error"]["code"] == "INSUFFICIENT_PERMISSIONS"

        # 19. Synthetic identities never appear in Firebase mode
        assert not isinstance(app.state.engine_services.identity_directory, SyntheticIdentityDirectory)
        assert r_stu_ready.status_code == 403


def test_selective_decryption_consent_exclusions_and_safe_attendance_analysis(tmp_path: Path) -> None:
    """
    Covers Requirements 1 & 9-19:
    - Authorized faculty analyzes Section A cleanly
    - Unconsented, withdrawn, deleted, inactive, wrong-semester, wrong-section, and cross-dept students excluded
    - Unauthorized vault templates are NEVER passed to decryption
    - Zero embeddings/keys/PII returned, zero photos persisted, zero attendance writes, zero synthetic leak
    """
    db = _attendance_firestore_db()
    tokens = {
        "fb-tok-fac-a-12345678901234": {"uid": "uid_fac_cse_a"},
        "fb-tok-fac-ece-1234567890123": {"uid": "uid_fac_ece_a"},
        "fb-tok-stu-consented-123456": {"uid": "uid_stu_cse5a_consented"},
        "fb-tok-stu-withdrawn-123456": {"uid": "uid_stu_cse5a_withdrawn"},
        "fb-tok-stu-deleted-12345678": {"uid": "uid_stu_cse5a_deleted"},
        "fb-tok-stu-othersem-1234567": {"uid": "uid_stu_cse3a_other_sem"},
        "fb-tok-stu-othersec-1234567": {"uid": "uid_stu_cse5b_other_sec"},
        "fb-tok-stu-ece-123456789012": {"uid": "uid_stu_ece3a"},
    }
    app = _wire_app(tmp_path, db, tokens)
    services = app.state.engine_services

    with TestClient(app) as client:
        # 1. Enroll active consented CSE Sem 5 Sec A student via real self-enrollment API
        r_e = client.post(
            "/api/v1/enrollments/me",
            headers={"Authorization": "Bearer fb-tok-stu-consented-123456"},
            data={"consent_granted": "true", "consent_policy_version": "v1.0-academiccore-biometric"},
            files=_diverse_student_files_a(),
        )
        assert r_e.status_code == 201

        # Seed active/excluded out-of-scope vault entries cleanly (real SFace embedding of face_b for Sec B)
        det_b = services.detection.detect_faces(make_synthetic_face_b())
        vec_b = services.embedding.extract_embedding(
            services.alignment.align_face(make_synthetic_face_b(), det_b.faces[0].landmarks)
        )
        services.biometric_vault.save_enrollment(
            student_id="uid_stu_cse5b_other_sec",
            department_id="CSE",
            section_id="B",
            embeddings=[vec_b],
            consent_policy_version="v1.0-academiccore-biometric",
            granted_by="uid_stu_cse5b_other_sec",
        )
        services.biometric_vault.save_enrollment(
            student_id="uid_stu_cse3a_other_sem",
            department_id="CSE",
            section_id="A",
            embeddings=[_orthogonal_unit_vec(101)],
            consent_policy_version="v1.0-academiccore-biometric",
            granted_by="uid_stu_cse3a_other_sem",
        )
        services.biometric_vault.save_enrollment(
            student_id="uid_stu_ece3a",
            department_id="ECE",
            section_id="A",
            embeddings=[_orthogonal_unit_vec(102)],
            consent_policy_version="v1.0-academiccore-biometric",
            granted_by="uid_stu_ece3a",
        )
        services.biometric_vault.save_enrollment(
            student_id="uid_stu_cse5a_withdrawn",
            department_id="CSE",
            section_id="A",
            embeddings=[_orthogonal_unit_vec(103)],
            consent_policy_version="v1.0-academiccore-biometric",
            granted_by="uid_stu_cse5a_withdrawn",
        )
        services.biometric_vault.save_enrollment(
            student_id="uid_stu_cse5a_deleted",
            department_id="CSE",
            section_id="A",
            embeddings=[_orthogonal_unit_vec(104)],
            consent_policy_version="v1.0-academiccore-biometric",
            granted_by="uid_stu_cse5a_deleted",
        )

        # Withdraw consent for uid_stu_cse5a_withdrawn and delete uid_stu_cse5a_deleted
        assert (
            client.post(
                "/api/v1/enrollments/me/withdraw-consent",
                headers={"Authorization": "Bearer fb-tok-stu-withdrawn-123456"},
            ).status_code
            == 200
        )
        assert (
            client.delete(
                "/api/v1/enrollments/me",
                headers={"Authorization": "Bearer fb-tok-stu-deleted-12345678"},
            ).status_code
            == 200
        )

        # Inject a synthetic record into test_enrollments with face_b vector to verify exclusion in Firebase mode
        services.test_enrollments.upsert("SYNTH-LEAK-01", vec_b, label="Forbidden Synthetic")

        # 1. Roster readiness reflects ONLY active CSE Sem 5 Sec A students (4 active: 1 consented, 1 not_enrolled, 2 withdrawn/deleted)
        r_ready = client.get(
            "/api/v1/attendance/roster-readiness",
            headers={"Authorization": "Bearer fb-tok-fac-a-12345678901234"},
            params={"department_id": "CSE", "section_id": "Section A", "subject_id": "sub_cs501"},
        )
        assert r_ready.status_code == 200
        ready_body = r_ready.json()
        assert ready_body["raw_vectors_exposed"] is False
        assert ready_body["attendance_marked"] is False
        assert ready_body["semester"] == 5
        assert ready_body["roster_summary"] == {
            "total_students": 4,
            "enrolled_consented_count": 1,
            "not_enrolled_count": 1,
            "withdrawn_count": 2,
        }
        roster_ids = {s["student_id"] for s in ready_body["students"]}
        assert roster_ids == {
            "uid_stu_cse5a_consented",
            "uid_stu_cse5a_unconsented",
            "uid_stu_cse5a_withdrawn",
            "uid_stu_cse5a_deleted",
        }
        assert "uid_stu_cse5a_inactive" not in roster_ids
        assert "uid_stu_cse3a_other_sem" not in roster_ids
        assert "uid_stu_cse5b_other_sec" not in roster_ids
        assert "uid_stu_ece3a" not in roster_ids

        # Spy on vault decryption to PROVE unrelated templates are NEVER decrypted
        decrypted_student_ids: list[str] = []
        original_decrypt = services.biometric_vault._decrypt_student_vectors

        def _spy_decrypt(meta_raw: dict, vault_raw: dict):
            decrypted_student_ids.append(str(meta_raw["student_id"]))
            return original_decrypt(meta_raw, vault_raw)

        services.biometric_vault._decrypt_student_vectors = _spy_decrypt  # type: ignore[method-assign]
        try:
            # Build classroom image with 2 faces: consented student face (angled a) + out-of-scope face_b
            canvas = np.full((360, 720, 3), 210, dtype=np.uint8)
            fa = _make_angled_synthetic_face(0)
            fb = make_synthetic_face_b()
            canvas[20:340, 20:340] = fa
            canvas[60:300, 420:660] = cv2.resize(fb, (240, 240))

            r_scan = client.post(
                "/api/v1/attendance/analyze-photo",
                headers={"Authorization": "Bearer fb-tok-fac-a-12345678901234"},
                data={
                    "department_id": "CSE",
                    "section_id": "Section A",
                    "subject_id": "CS501",
                    "semester": "5",
                },
                files={"file": ("classroom_scan.png", encode_png_bytes(canvas), "image/png")},
            )
            assert r_scan.status_code == 200
            scan_body = r_scan.json()

            # 13. CRITICAL PROOF: ONLY uid_stu_cse5a_consented was decrypted!
            assert decrypted_student_ids == ["uid_stu_cse5a_consented"]

            # Face 1 matches uid_stu_cse5a_consented; face_b MUST NOT match Section B or SYNTH-LEAK-01!
            assert scan_body["matched_student_ids"] == ["uid_stu_cse5a_consented"]
            assert scan_body["enrolled_roster_count"] == 3  # 3 samples of the 1 consented student
            statuses = {f["match_status"] for f in scan_body["faces"]}
            assert "MATCHED" in statuses
            assert statuses.issubset({"MATCHED", "UNCERTAIN", "UNKNOWN"})
            assert any(f["match_status"] in {"UNCERTAIN", "UNKNOWN"} for f in scan_body["faces"])
            for f in scan_body["faces"]:
                if f["match_status"] != "MATCHED":
                    assert f["candidate_student_id"] is None
                    assert f["candidate_student_id"] != "uid_stu_cse5b_other_sec"
                    assert f["candidate_student_id"] != "SYNTH-LEAK-01"

            # Verify explicit UNKNOWN classification (orthogonal template in ECE Sem 3 Sec A yields < threshold_low)
            decrypted_student_ids.clear()
            r_ece_unknown = client.post(
                "/api/v1/attendance/analyze-photo",
                headers={"Authorization": "Bearer fb-tok-fac-ece-1234567890123"},
                data={"department_id": "ECE", "section_id": "Section A", "subject_id": "EC301"},
                files={"file": ("unmatched_b.png", encode_png_bytes(make_synthetic_face_b()), "image/png")},
            )
            assert r_ece_unknown.status_code == 200
            ece_body = r_ece_unknown.json()
            assert decrypted_student_ids == ["uid_stu_ece3a"]
            assert ece_body["matched_student_ids"] == []
            assert len(ece_body["faces"]) == 1
            assert ece_body["faces"][0]["match_status"] == "UNKNOWN"
            assert ece_body["faces"][0]["candidate_student_id"] is None

            # 16. Zero secrets/PII in response
            serialized = r_scan.text
            assert scan_body["raw_vectors_exposed"] is False
            assert scan_body["attendance_marked"] is False
            assert scan_body["raw_photos_retained"] is False
            assert "secret.consented@college.edu" not in serialized
            assert "+919000000001" not in serialized
            assert "ciphertext_b64" not in serialized
            assert "nonce_b64" not in serialized
            assert "kek-v1" not in serialized

            # 17. Uploaded classroom photo never persisted on disk
            saved_images = [
                p
                for p in tmp_path.rglob("*")
                if p.is_file() and p.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}
            ]
            assert saved_images == []

            # 18. Attendance collections untouched in Firestore
            assert list(db.collection("attendanceSessions").stream()) == []
            assert list(db.collection("attendance").stream()) == []
            assert list(db.collection("attendanceSummaries").stream()) == []

            # Also verify /api/v1/group-photo/analyze enforces same selective decryption in Firebase mode
            decrypted_student_ids.clear()
            r_group_scoped = client.post(
                "/api/v1/group-photo/analyze",
                headers={"Authorization": "Bearer fb-tok-fac-a-12345678901234"},
                data={"department_id": "CSE", "section_id": "Section A", "subject_id": "CS501"},
                files={"file": ("classroom_scan.png", encode_png_bytes(canvas), "image/png")},
            )
            assert r_group_scoped.status_code == 200
            assert set(decrypted_student_ids).issubset({"uid_stu_cse5a_consented", "uid_stu_cse3a_other_sem"})
            assert "uid_stu_cse5b_other_sec" not in decrypted_student_ids
            assert "uid_stu_ece3a" not in decrypted_student_ids
        finally:
            services.biometric_vault._decrypt_student_vectors = original_decrypt  # type: ignore[method-assign]


def test_identity_collision_firestore_revocation_override_and_uncertain_blank_safety(tmp_path: Path) -> None:
    """
    Covers Requirements 10, 14, 15:
    - Roll number colliding with another UID never resolves cross-student
    - External Firestore biometricConsent revocation blocks matching without decrypting vault
    - UNCERTAIN / UNKNOWN classifications never populate matched_student_ids
    """
    db = _attendance_firestore_db()
    # Add colliding rollNumber + secondary UID in CSE Sem 5 Sec A
    db._collections["users"]["uid_stu_cse5a_collide"] = {
        "id": "uid_stu_cse5a_collide",
        "role": "student",
        "name": "Collider Student",
        "departmentCode": "CSE",
        "section": "Section A",
        "semester": 5,
        "regId": "uid_stu_cse5a_consented",
        "status": "active",
    }
    db._collections["students"]["st_cse5a_collide"] = {
        "id": "st_cse5a_collide",
        "userId": "uid_stu_cse5a_collide",
        "name": "Collider Student",
        "rollNumber": "uid_stu_cse5a_consented",
        "departmentCode": "CSE",
        "section": "Section A",
        "semester": 5,
        "status": "active",
    }

    tokens = {
        "fb-tok-fac-a-collision-12345": {"uid": "uid_fac_cse_a"},
        "fb-tok-stu-1-collision-1234": {"uid": "uid_stu_cse5a_consented"},
        "fb-tok-stu-collide-12345678": {"uid": "uid_stu_cse5a_collide"},
    }
    app = _wire_app(tmp_path, db, tokens)
    services = app.state.engine_services

    with TestClient(app) as client:
        # Enroll both students with distinct faces (face A via API, face B synced directly to vault + ledger)
        assert (
            client.post(
                "/api/v1/enrollments/me",
                headers={"Authorization": "Bearer fb-tok-stu-1-collision-1234"},
                data={"consent_granted": "true", "consent_policy_version": "v1.0-academiccore-biometric"},
                files=_diverse_student_files_a(),
            ).status_code
            == 201
        )
        det_b = services.detection.detect_faces(make_synthetic_face_b())
        vec_b = services.embedding.extract_embedding(
            services.alignment.align_face(make_synthetic_face_b(), det_b.faces[0].landmarks)
        )
        collide_rec = services.biometric_vault.save_enrollment(
            student_id="uid_stu_cse5a_collide",
            department_id="CSE",
            section_id="A",
            embeddings=[vec_b],
            consent_policy_version="v1.0-academiccore-biometric",
            granted_by="uid_stu_cse5a_collide",
        )
        collide_ident = services.identity_directory.get_identity_by_uid("uid_stu_cse5a_collide")
        services.consent_sync.sync_record(identity=collide_ident, record=collide_rec)

        # Scan with face_b -> MUST match uid_stu_cse5a_collide ONLY, never uid_stu_cse5a_consented
        r_collide = client.post(
            "/api/v1/attendance/analyze-photo",
            headers={"Authorization": "Bearer fb-tok-fac-a-collision-12345"},
            data={"department_id": "CSE", "section_id": "A", "subject_id": "sub_cs501"},
            files={"file": ("face_b.png", encode_png_bytes(make_synthetic_face_b()), "image/png")},
        )
        assert r_collide.status_code == 200
        assert r_collide.json()["matched_student_ids"] == ["uid_stu_cse5a_collide"]

        # Simulate borderline UNCERTAIN threshold + verify UNCERTAIN never enters matched_student_ids
        # and verify UNKNOWN when no consented students match (e.g. orthogonal/unmatched probe)
        original_high = services.matching.threshold_high
        original_low = services.matching.threshold_low
        services.matching.threshold_high = 0.99
        services.matching.threshold_low = 0.05
        try:
            slightly_blurred = cv2.GaussianBlur(_make_angled_synthetic_face(0), (5, 5), 1.4)
            r_uncertain = client.post(
                "/api/v1/attendance/analyze-photo",
                headers={"Authorization": "Bearer fb-tok-fac-a-collision-12345"},
                data={"department_id": "CSE", "section_id": "A", "subject_id": "sub_cs501"},
                files={"file": ("face_a_blur.png", encode_png_bytes(slightly_blurred), "image/png")},
            )
            assert r_uncertain.status_code == 200
            u_body = r_uncertain.json()
            assert u_body["matched_student_ids"] == []
            assert len(u_body["faces"]) == 1
            assert u_body["faces"][0]["match_status"] == "UNCERTAIN"
            assert u_body["faces"][0]["candidate_student_id"] is None
        finally:
            services.matching.threshold_high = original_high
            services.matching.threshold_low = original_low

        # Simulate external Firestore consent revocation on uid_stu_cse5a_collide
        db._collections["biometricConsent"]["uid_stu_cse5a_collide"]["consentStatus"] = "WITHDRAWN"
        db._collections["biometricConsent"]["uid_stu_cse5a_collide"]["enrollmentStatus"] = "WITHDRAWN"

        decrypted_after_revoke: list[str] = []
        orig_dec = services.biometric_vault._decrypt_student_vectors
        services.biometric_vault._decrypt_student_vectors = lambda m, v: (  # type: ignore[method-assign]
            decrypted_after_revoke.append(str(m["student_id"])) or orig_dec(m, v)
        )
        try:
            r_after = client.post(
                "/api/v1/attendance/analyze-photo",
                headers={"Authorization": "Bearer fb-tok-fac-a-collision-12345"},
                data={"department_id": "CSE", "section_id": "A", "subject_id": "sub_cs501"},
                files={"file": ("blank.png", encode_png_bytes(make_blank_image()), "image/png")},
            )
            assert r_after.status_code == 200
            assert "uid_stu_cse5a_collide" not in decrypted_after_revoke
            assert r_after.json()["roster_summary"]["withdrawn_count"] >= 1
        finally:
            services.biometric_vault._decrypt_student_vectors = orig_dec  # type: ignore[method-assign]
