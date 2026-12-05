from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.face import BoundingBoxSchema, MatchCandidateSchema, ThresholdConfigSchema
from app.schemas.group_photo import FaceQualitySchema


class AttendanceRosterSummarySchema(BaseModel):
    """Non-biometric consent & enrollment readiness counts for an authorized section roster."""

    model_config = ConfigDict(extra="forbid")

    total_students: int = Field(ge=0)
    enrolled_consented_count: int = Field(ge=0)
    not_enrolled_count: int = Field(ge=0)
    withdrawn_count: int = Field(ge=0)


class AttendanceRosterStudentSchema(BaseModel):
    """Authorized student roster entry for attendance reconciliation (zero private PII or vectors)."""

    model_config = ConfigDict(extra="forbid")

    student_id: str
    student_doc_id: str | None = None
    roll_number: str | None = None
    display_label: str
    department_id: str
    section_id: str
    semester: int | None = None
    biometric_status: Literal["ENROLLED_CONSENTED", "NOT_ENROLLED", "WITHDRAWN"]
    consent_status: Literal["GRANTED", "WITHDRAWN", "NONE"]
    eligible_for_matching: bool


class AttendanceRosterReadinessResponse(BaseModel):
    """Response payload for GET /api/v1/attendance/roster-readiness."""

    model_config = ConfigDict(extra="forbid")

    subject_id: str
    subject_code: str
    subject_name: str
    department_id: str
    section_id: str
    semester: int | None = None
    roster_summary: AttendanceRosterSummarySchema
    students: list[AttendanceRosterStudentSchema]
    raw_vectors_exposed: bool = False
    attendance_marked: bool = False


class AttendanceDetectedFaceSchema(BaseModel):
    """Face detection and section-scoped matching classification inside a classroom photo."""

    model_config = ConfigDict(extra="forbid")

    face_index: int
    bbox: BoundingBoxSchema
    detector_score: float = Field(ge=0.0, le=1.0)
    primary_tile_id: str
    source_tile_ids: list[str]
    suppressed_duplicates: int
    quality: FaceQualitySchema
    match_status: Literal["MATCHED", "UNCERTAIN", "UNKNOWN"]
    candidate_student_id: str | None
    candidate_student_doc_id: str | None = None
    candidate_roll_number: str | None = None
    candidate_display_label: str | None = None
    similarity_score: float | None
    is_calibrated_probability: bool = False
    duplicate_conflict: bool
    match_reason: str
    candidates: list[MatchCandidateSchema]


class AttendancePhotoAnalyzeResponse(BaseModel):
    """Structured response for POST /api/v1/attendance/analyze-photo."""

    model_config = ConfigDict(extra="forbid")

    processing_id: str
    subject_id: str
    subject_code: str
    subject_name: str
    department_id: str
    section_id: str
    semester: int | None = None
    image_width: int
    image_height: int
    working_width: int
    working_height: int
    was_resized: bool
    tiling_enabled: bool
    tile_count: int
    total_detected_faces: int
    unique_detected_faces: int
    duplicate_detections_removed: int
    enrolled_roster_count: int
    roster_summary: AttendanceRosterSummarySchema
    matched_student_ids: list[str]
    roster: list[AttendanceRosterStudentSchema]
    faces: list[AttendanceDetectedFaceSchema]
    thresholds: ThresholdConfigSchema
    stage_timings_ms: dict[str, float]
    processing_ms: float
    raw_vectors_exposed: bool = False
    attendance_marked: bool = False
    raw_photos_retained: bool = False
