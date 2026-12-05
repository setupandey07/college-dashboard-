from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.group_photo import FaceQualitySchema


class TrustedStudentIdentitySchema(BaseModel):
    """Non-biometric identity record safe for authorized operator selection (never exposes email/phone/address)."""

    model_config = ConfigDict(extra="forbid")

    student_id: str
    display_label: str
    department_id: str
    section_id: str
    enrollment_eligible: bool
    is_synthetic: bool = True
    roll_number: str | None = None
    semester: int | None = None
    year: int | None = None


class EnrollmentConsentRecordSchema(BaseModel):
    """Separated consent, policy, template versioning, and deletion ledger payload (never embeddings)."""

    model_config = ConfigDict(extra="forbid")

    student_id: str
    department_id: str
    section_id: str
    consent_status: Literal["GRANTED", "WITHDRAWN"]
    consent_timestamp: str
    consent_policy_version: str
    consent_granted_by: str
    withdrawal_timestamp: str | None
    enrollment_timestamp: str
    updated_timestamp: str
    template_version: str
    key_id: str
    sample_count: int
    enrollment_status: Literal["ACTIVE", "WITHDRAWN", "DELETED"]
    deletion_status: Literal["NOT_DELETED", "DELETED"]
    deleted_at: str | None
    vault_template_present: bool


class EnrollmentIdentityStatusItem(BaseModel):
    """Directory entry paired with non-biometric enrollment status."""

    model_config = ConfigDict(extra="forbid")

    identity: TrustedStudentIdentitySchema
    enrollment: EnrollmentConsentRecordSchema | None = None


class EnrollmentIdentityListResponse(BaseModel):
    """Scoped synthetic identity roster returned to authorized operators."""

    model_config = ConfigDict(extra="forbid")

    count: int
    identities: list[EnrollmentIdentityStatusItem]


class EnrollmentSampleOutcomeSchema(BaseModel):
    """Quality feedback per uploaded sample without exposing raw image or embedding data."""

    model_config = ConfigDict(extra="forbid")

    sample_index: int
    detector_score: float = Field(ge=0.0, le=1.0)
    quality: FaceQualitySchema


class EnrollmentActionResponse(BaseModel):
    """Structured response for enrollment creation, update, consent withdrawal, or deletion."""

    model_config = ConfigDict(extra="forbid")

    identity: TrustedStudentIdentitySchema
    record: EnrollmentConsentRecordSchema
    samples: list[EnrollmentSampleOutcomeSchema] = Field(default_factory=list)
    raw_embeddings_exposed: bool = False
    raw_photos_retained: bool = False


class SelfEnrollmentStatusResponse(BaseModel):
    """Non-biometric self-enrollment status payload for authenticated student view."""

    model_config = ConfigDict(extra="forbid")

    identity: TrustedStudentIdentitySchema
    enrolled: bool
    status: Literal["NOT_ENROLLED", "ENROLLED", "WITHDRAWN"]
    record: EnrollmentConsentRecordSchema | None = None
    raw_embeddings_exposed: bool = False
    raw_photos_retained: bool = False
