from __future__ import annotations

from typing import Literal

import numpy as np
from fastapi import APIRouter, Depends, File, Form, Request, UploadFile, status
from fastapi.concurrency import run_in_threadpool

from app.config.settings import Settings, get_settings
from app.core.exceptions import AppError
from app.repositories.encrypted_biometric_repository import EnrollmentConsentRecord
from app.schemas.enrollment import (
    EnrollmentActionResponse,
    EnrollmentConsentRecordSchema,
    EnrollmentIdentityListResponse,
    EnrollmentIdentityStatusItem,
    EnrollmentSampleOutcomeSchema,
    SelfEnrollmentStatusResponse,
    TrustedStudentIdentitySchema,
)
from app.schemas.group_photo import FaceQualitySchema
from app.security.audit import emit_security_audit_event
from app.security.auth import AuthenticatedUser, normalize_department_code, normalize_section_code
from app.security.rbac import enforce_scope_access, get_current_user, require_permissions
from app.services.engine_registry import EngineServices, get_engine_services
from app.services.identity_directory_service import TrustedStudentIdentity
from app.utils.image_io import read_and_validate_upload

router = APIRouter(prefix="/enrollments", tags=["Biometric Enrollment"])


def _to_identity_schema(ident: TrustedStudentIdentity) -> TrustedStudentIdentitySchema:
    return TrustedStudentIdentitySchema(
        student_id=ident.student_id,
        display_label=ident.display_label,
        department_id=ident.department_id,
        section_id=ident.section_id,
        enrollment_eligible=ident.enrollment_eligible,
        is_synthetic=ident.is_synthetic,
        roll_number=ident.roll_number,
        semester=ident.semester,
        year=ident.year,
    )


def _to_record_schema(rec: EnrollmentConsentRecord) -> EnrollmentConsentRecordSchema:
    return EnrollmentConsentRecordSchema(
        student_id=rec.student_id,
        department_id=rec.department_id,
        section_id=rec.section_id,
        consent_status=rec.consent_status,
        consent_timestamp=rec.consent_timestamp,
        consent_policy_version=rec.consent_policy_version,
        consent_granted_by=rec.consent_granted_by,
        withdrawal_timestamp=rec.withdrawal_timestamp,
        enrollment_timestamp=rec.enrollment_timestamp,
        updated_timestamp=rec.updated_timestamp,
        template_version=rec.template_version,
        key_id=rec.key_id,
        sample_count=rec.sample_count,
        enrollment_status=rec.enrollment_status,
        deletion_status=rec.deletion_status,
        deleted_at=rec.deleted_at,
        vault_template_present=rec.vault_template_present,
    )


def _is_identity_visible_to_user(ident: TrustedStudentIdentity, user: AuthenticatedUser) -> bool:
    if user.role == "ADMIN":
        return True
    ident_dept = normalize_department_code(ident.department_id)
    ident_sec = normalize_section_code(ident.section_id)
    user_dept = normalize_department_code(user.department_id)
    user_sections = {normalize_section_code(s) for s in user.assigned_section_ids if s}

    if user.role == "HOD":
        if not user_dept or user_dept != ident_dept:
            return False
        if user_sections and ident_sec not in user_sections and "ALL" not in user_sections:
            return False
        return True
    if user.role in ("FACULTY", "LAB_ASSISTANT"):
        if user_dept and user_dept != ident_dept:
            return False
        return ident_sec in user_sections or "ALL" in user_sections
    return False


async def _decode_uploads(
    files: list[UploadFile],
    settings: Settings,
) -> list[np.ndarray]:
    if not files:
        raise AppError(
            "At least one enrollment photo must be uploaded.",
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            error_code="NO_ENROLLMENT_SAMPLES",
        )
    if len(files) > settings.enrollment_max_samples_per_student:
        raise AppError(
            f"At most {settings.enrollment_max_samples_per_student} samples are permitted per upload.",
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            error_code="TOO_MANY_ENROLLMENT_SAMPLES",
        )
    images: list[np.ndarray] = []
    for upload in files:
        img = await read_and_validate_upload(
            upload,
            settings.max_upload_size_bytes,
            min_dimension=settings.min_image_dimension,
            max_dimension=settings.max_image_dimension,
            max_pixels=settings.max_image_pixels,
        )
        images.append(img)
    return images


def _check_enroll_rate_limit(
    request: Request,
    user: AuthenticatedUser,
    settings: Settings,
    services: EngineServices,
    ident: TrustedStudentIdentity,
) -> None:
    if settings.rate_limit_enabled:
        try:
            services.rate_limiter.check_and_consume(
                f"enroll:{user.user_id}",
                settings.rate_limit_requests_per_minute,
            )
        except AppError:
            emit_security_audit_event(
                event_type="RATE_LIMIT_EXCEEDED",
                outcome="RATE_LIMITED",
                endpoint=request.url.path,
                actor_user_id=user.user_id,
                actor_role=user.role,
                section_id=ident.section_id,
                department_id=ident.department_id,
            )
            raise


def _to_sample_schemas(samples) -> list[EnrollmentSampleOutcomeSchema]:
    return [
        EnrollmentSampleOutcomeSchema(
            sample_index=s.sample_index,
            detector_score=round(s.detector_score, 6),
            quality=FaceQualitySchema(
                category=s.quality.category,
                bbox_width=s.quality.bbox_width,
                bbox_height=s.quality.bbox_height,
                min_side_px=s.quality.min_side_px,
                blur_score=s.quality.blur_score,
                brightness_mean=s.quality.brightness_mean,
                landmarks_valid=s.quality.landmarks_valid,
                crop_within_bounds=s.quality.crop_within_bounds,
                alignment_success=s.quality.alignment_success,
                reasons=s.quality.reasons,
                guarantees_recognition_accuracy=False,
            ),
        )
        for s in samples
    ]


@router.get(
    "/me",
    response_model=SelfEnrollmentStatusResponse,
    summary="Get Authenticated Student Self-Enrollment Status",
)
async def get_self_enrollment_status(
    request: Request,
    user: AuthenticatedUser = Depends(require_permissions("enrollment:read_self")),
    services: EngineServices = Depends(get_engine_services),
) -> SelfEnrollmentStatusResponse:
    res = await run_in_threadpool(services.enrollment.get_self_status, user)
    emit_security_audit_event(
        event_type="SELF_ENROLLMENT_STATUS_READ",
        outcome="ALLOWED",
        endpoint=request.url.path,
        actor_user_id=user.user_id,
        actor_role=user.role,
        section_id=res.identity.section_id,
        department_id=res.identity.department_id,
    )
    return SelfEnrollmentStatusResponse(
        identity=_to_identity_schema(res.identity),
        enrolled=res.enrolled,
        status=res.ui_status,
        record=_to_record_schema(res.record) if res.record is not None else None,
    )


@router.post(
    "/me",
    response_model=EnrollmentActionResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Student Self-Service Consent-Backed Biometric Enrollment",
)
async def create_self_enrollment(
    request: Request,
    consent_granted: bool = Form(default=False),
    consent_policy_version: str | None = Form(default=None),
    reenroll: bool = Form(default=False),
    files: list[UploadFile] = File(...),
    user: AuthenticatedUser = Depends(require_permissions("enrollment:write_self")),
    settings: Settings = Depends(get_settings),
    services: EngineServices = Depends(get_engine_services),
) -> EnrollmentActionResponse:
    identity = await run_in_threadpool(services.enrollment.resolve_verified_self_identity, user)
    _check_enroll_rate_limit(request, user, settings, services, identity)

    images = await _decode_uploads(files, settings)
    result = await run_in_threadpool(
        services.enrollment.self_enroll,
        user=user,
        images_bgr=images,
        consent_granted=consent_granted,
        consent_policy_version=consent_policy_version,
        reenroll=reenroll,
    )
    emit_security_audit_event(
        event_type="SELF_ENROLLMENT_CREATED",
        outcome="ALLOWED",
        endpoint=request.url.path,
        actor_user_id=user.user_id,
        actor_role=user.role,
        section_id=identity.section_id,
        department_id=identity.department_id,
        reason=f"student_id={identity.student_id} reenroll={reenroll} samples={result.record.sample_count}",
    )
    return EnrollmentActionResponse(
        identity=_to_identity_schema(result.identity),
        record=_to_record_schema(result.record),
        samples=_to_sample_schemas(result.samples),
    )


@router.post(
    "/me/withdraw-consent",
    response_model=EnrollmentActionResponse,
    summary="Withdraw Own Biometric Consent and Purge Vault Template",
)
async def withdraw_self_consent(
    request: Request,
    user: AuthenticatedUser = Depends(require_permissions("enrollment:consent_self")),
    services: EngineServices = Depends(get_engine_services),
) -> EnrollmentActionResponse:
    identity = await run_in_threadpool(services.enrollment.resolve_verified_self_identity, user)
    rec = await run_in_threadpool(services.enrollment.withdraw_consent, identity=identity)
    emit_security_audit_event(
        event_type="SELF_CONSENT_WITHDRAWN",
        outcome="ALLOWED",
        endpoint=request.url.path,
        actor_user_id=user.user_id,
        actor_role=user.role,
        section_id=identity.section_id,
        department_id=identity.department_id,
        reason=f"student_id={identity.student_id}",
    )
    return EnrollmentActionResponse(
        identity=_to_identity_schema(identity),
        record=_to_record_schema(rec),
    )


@router.delete(
    "/me",
    response_model=EnrollmentActionResponse,
    summary="Delete Own Encrypted Biometric Template (Idempotent)",
)
async def delete_self_enrollment(
    request: Request,
    user: AuthenticatedUser = Depends(require_permissions("enrollment:delete_self")),
    services: EngineServices = Depends(get_engine_services),
) -> EnrollmentActionResponse:
    identity = await run_in_threadpool(services.enrollment.resolve_verified_self_identity, user)
    rec = await run_in_threadpool(
        services.enrollment.delete_enrollment_verified,
        identity=identity,
        actor_user_id=user.user_id,
        idempotent=True,
    )
    emit_security_audit_event(
        event_type="SELF_ENROLLMENT_DELETED",
        outcome="ALLOWED",
        endpoint=request.url.path,
        actor_user_id=user.user_id,
        actor_role=user.role,
        section_id=identity.section_id,
        department_id=identity.department_id,
        reason=f"student_id={identity.student_id}",
    )
    return EnrollmentActionResponse(
        identity=_to_identity_schema(identity),
        record=_to_record_schema(rec),
    )


@router.get(
    "/identities",
    response_model=EnrollmentIdentityListResponse,
    summary="List Scoped Synthetic Identities & Enrollment Status",
    description="Returns synthetic student identities permitted under caller's RBAC scope (zero embeddings).",
)
async def list_scoped_identities(
    request: Request,
    user: AuthenticatedUser = Depends(require_permissions("enrollment:read")),
    services: EngineServices = Depends(get_engine_services),
) -> EnrollmentIdentityListResponse:
    all_identities = services.identity_directory.list_identities()
    all_records = {rec.student_id: rec for rec in services.biometric_vault.list_metadata()}
    visible = [
        EnrollmentIdentityStatusItem(
            identity=_to_identity_schema(ident),
            enrollment=_to_record_schema(all_records[ident.student_id])
            if ident.student_id in all_records
            else None,
        )
        for ident in all_identities
        if _is_identity_visible_to_user(ident, user)
    ]
    emit_security_audit_event(
        event_type="ENROLLMENT_LIST_READ",
        outcome="ALLOWED",
        endpoint=request.url.path,
        actor_user_id=user.user_id,
        actor_role=user.role,
    )
    return EnrollmentIdentityListResponse(count=len(visible), identities=visible)


@router.post(
    "",
    response_model=EnrollmentActionResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create Consent-Backed Encrypted Student Enrollment",
)
async def create_enrollment(
    request: Request,
    student_id: str = Form(...),
    consent_granted: bool = Form(default=False),
    consent_policy_version: str | None = Form(default=None),
    files: list[UploadFile] = File(...),
    user: AuthenticatedUser = Depends(require_permissions("enrollment:write")),
    settings: Settings = Depends(get_settings),
    services: EngineServices = Depends(get_engine_services),
) -> EnrollmentActionResponse:
    identity = services.enrollment.resolve_identity(student_id)
    enforce_scope_access(
        user=user,
        endpoint=request.url.path,
        section_id=identity.section_id,
        department_id=identity.department_id,
    )
    _check_enroll_rate_limit(request, user, settings, services, identity)

    images = await _decode_uploads(files, settings)
    result = await run_in_threadpool(
        services.enrollment.enroll_student,
        student_id=identity.student_id,
        images_bgr=images,
        consent_granted=consent_granted,
        consent_policy_version=consent_policy_version,
        actor_user_id=user.user_id,
    )
    emit_security_audit_event(
        event_type="ENROLLMENT_CREATED",
        outcome="ALLOWED",
        endpoint=request.url.path,
        actor_user_id=user.user_id,
        actor_role=user.role,
        section_id=identity.section_id,
        department_id=identity.department_id,
        reason=f"student_id={identity.student_id} samples={result.record.sample_count}",
    )
    return EnrollmentActionResponse(
        identity=_to_identity_schema(result.identity),
        record=_to_record_schema(result.record),
        samples=[
            EnrollmentSampleOutcomeSchema(
                sample_index=s.sample_index,
                detector_score=round(s.detector_score, 6),
                quality=FaceQualitySchema(
                    category=s.quality.category,
                    bbox_width=s.quality.bbox_width,
                    bbox_height=s.quality.bbox_height,
                    min_side_px=s.quality.min_side_px,
                    blur_score=s.quality.blur_score,
                    brightness_mean=s.quality.brightness_mean,
                    landmarks_valid=s.quality.landmarks_valid,
                    crop_within_bounds=s.quality.crop_within_bounds,
                    alignment_success=s.quality.alignment_success,
                    reasons=s.quality.reasons,
                    guarantees_recognition_accuracy=False,
                ),
            )
            for s in result.samples
        ],
    )


@router.put(
    "/{student_id}",
    response_model=EnrollmentActionResponse,
    summary="Update Active Student Enrollment Samples",
)
async def update_enrollment(
    student_id: str,
    request: Request,
    consent_granted: bool = Form(default=False),
    consent_policy_version: str | None = Form(default=None),
    mode: Literal["replace", "append"] = Form(default="replace"),
    files: list[UploadFile] = File(...),
    user: AuthenticatedUser = Depends(require_permissions("enrollment:write")),
    settings: Settings = Depends(get_settings),
    services: EngineServices = Depends(get_engine_services),
) -> EnrollmentActionResponse:
    identity = services.enrollment.resolve_identity(student_id)
    enforce_scope_access(
        user=user,
        endpoint=request.url.path,
        section_id=identity.section_id,
        department_id=identity.department_id,
    )
    _check_enroll_rate_limit(request, user, settings, services, identity)

    images = await _decode_uploads(files, settings)
    result = await run_in_threadpool(
        services.enrollment.update_enrollment,
        student_id=identity.student_id,
        images_bgr=images,
        consent_granted=consent_granted,
        consent_policy_version=consent_policy_version,
        actor_user_id=user.user_id,
        mode=mode,
    )
    emit_security_audit_event(
        event_type="ENROLLMENT_UPDATED",
        outcome="ALLOWED",
        endpoint=request.url.path,
        actor_user_id=user.user_id,
        actor_role=user.role,
        section_id=identity.section_id,
        department_id=identity.department_id,
        reason=f"student_id={identity.student_id} mode={mode} samples={result.record.sample_count}",
    )
    return EnrollmentActionResponse(
        identity=_to_identity_schema(result.identity),
        record=_to_record_schema(result.record),
        samples=[
            EnrollmentSampleOutcomeSchema(
                sample_index=s.sample_index,
                detector_score=round(s.detector_score, 6),
                quality=FaceQualitySchema(
                    category=s.quality.category,
                    bbox_width=s.quality.bbox_width,
                    bbox_height=s.quality.bbox_height,
                    min_side_px=s.quality.min_side_px,
                    blur_score=s.quality.blur_score,
                    brightness_mean=s.quality.brightness_mean,
                    landmarks_valid=s.quality.landmarks_valid,
                    crop_within_bounds=s.quality.crop_within_bounds,
                    alignment_success=s.quality.alignment_success,
                    reasons=s.quality.reasons,
                    guarantees_recognition_accuracy=False,
                ),
            )
            for s in result.samples
        ],
    )


@router.get(
    "/{student_id}",
    response_model=EnrollmentActionResponse,
    summary="Read Student Consent & Enrollment Metadata",
)
async def get_enrollment_status(
    student_id: str,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
    services: EngineServices = Depends(get_engine_services),
) -> EnrollmentActionResponse:
    identity = services.enrollment.resolve_identity(student_id)
    if "enrollment:read" in user.permissions:
        enforce_scope_access(
            user=user,
            endpoint=request.url.path,
            section_id=identity.section_id,
            department_id=identity.department_id,
        )
    elif "enrollment:consent_self" in user.permissions:
        enforce_scope_access(
            user=user,
            endpoint=request.url.path,
            target_student_id=identity.student_id,
        )
    else:
        raise AppError(
            "You do not have permission to view this enrollment record.",
            status_code=status.HTTP_403_FORBIDDEN,
            error_code="INSUFFICIENT_PERMISSIONS",
        )

    rec = services.biometric_vault.get_metadata(identity.student_id)
    if rec is None:
        raise AppError(
            f"No enrollment record found for student '{identity.student_id}'.",
            status_code=status.HTTP_404_NOT_FOUND,
            error_code="ENROLLMENT_NOT_FOUND",
        )
    return EnrollmentActionResponse(
        identity=_to_identity_schema(identity),
        record=_to_record_schema(rec),
    )


@router.post(
    "/{student_id}/withdraw-consent",
    response_model=EnrollmentActionResponse,
    summary="Withdraw Biometric Consent and Purge Vault Template",
)
async def withdraw_consent(
    student_id: str,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
    services: EngineServices = Depends(get_engine_services),
) -> EnrollmentActionResponse:
    identity = services.enrollment.resolve_identity(student_id)
    if "enrollment:write" in user.permissions:
        enforce_scope_access(
            user=user,
            endpoint=request.url.path,
            section_id=identity.section_id,
            department_id=identity.department_id,
        )
    elif "enrollment:consent_self" in user.permissions:
        enforce_scope_access(
            user=user,
            endpoint=request.url.path,
            target_student_id=identity.student_id,
        )
    else:
        emit_security_audit_event(
            event_type="AUTHZ_DENIED",
            outcome="DENIED",
            endpoint=request.url.path,
            actor_user_id=user.user_id,
            actor_role=user.role,
            reason="Unauthorized consent withdrawal attempt.",
        )
        raise AppError(
            "You do not have permission to withdraw biometric consent for this student.",
            status_code=status.HTTP_403_FORBIDDEN,
            error_code="INSUFFICIENT_PERMISSIONS",
        )

    rec = await run_in_threadpool(services.enrollment.withdraw_consent, identity=identity)
    emit_security_audit_event(
        event_type="CONSENT_WITHDRAWN",
        outcome="ALLOWED",
        endpoint=request.url.path,
        actor_user_id=user.user_id,
        actor_role=user.role,
        section_id=identity.section_id,
        department_id=identity.department_id,
        reason=f"student_id={identity.student_id}",
    )
    return EnrollmentActionResponse(
        identity=_to_identity_schema(identity),
        record=_to_record_schema(rec),
    )


@router.delete(
    "/{student_id}",
    response_model=EnrollmentActionResponse,
    summary="Delete Encrypted Biometric Template and Verify Purge",
)
async def delete_enrollment(
    student_id: str,
    request: Request,
    user: AuthenticatedUser = Depends(require_permissions("enrollment:delete")),
    services: EngineServices = Depends(get_engine_services),
) -> EnrollmentActionResponse:
    identity = services.enrollment.resolve_identity(student_id)
    enforce_scope_access(
        user=user,
        endpoint=request.url.path,
        section_id=identity.section_id,
        department_id=identity.department_id,
    )
    rec = await run_in_threadpool(
        services.enrollment.delete_enrollment_verified,
        identity=identity,
        actor_user_id=user.user_id,
        idempotent=False,
    )
    emit_security_audit_event(
        event_type="ENROLLMENT_DELETED",
        outcome="ALLOWED",
        endpoint=request.url.path,
        actor_user_id=user.user_id,
        actor_role=user.role,
        section_id=identity.section_id,
        department_id=identity.department_id,
        reason=f"student_id={identity.student_id}",
    )
    return EnrollmentActionResponse(
        identity=_to_identity_schema(identity),
        record=_to_record_schema(rec),
    )
