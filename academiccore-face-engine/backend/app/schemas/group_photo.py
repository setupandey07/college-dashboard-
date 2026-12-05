from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.face import BoundingBoxSchema, MatchCandidateSchema, ThresholdConfigSchema


class FaceQualitySchema(BaseModel):
    """Measurable quality assessment indicators (not an accuracy guarantee)."""

    model_config = ConfigDict(extra="forbid")

    category: Literal["USABLE", "LOW_QUALITY", "UNUSABLE"]
    bbox_width: float
    bbox_height: float
    min_side_px: float
    blur_score: float
    brightness_mean: float
    landmarks_valid: bool
    crop_within_bounds: bool
    alignment_success: bool
    reasons: list[str]
    guarantees_recognition_accuracy: bool = False


class GroupDetectedFaceSchema(BaseModel):
    """Detected, deduplicated, quality-assessed, and matched face inside a group photo."""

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
    similarity_score: float | None
    is_calibrated_probability: bool = False
    duplicate_conflict: bool
    match_reason: str
    candidates: list[MatchCandidateSchema]


class GroupPhotoAnalyzeResponse(BaseModel):
    """Structured response payload for POST /api/v1/group-photo/analyze."""

    model_config = ConfigDict(extra="forbid")

    processing_id: str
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
    faces: list[GroupDetectedFaceSchema]
    thresholds: ThresholdConfigSchema
    stage_timings_ms: dict[str, float]
    processing_ms: float
    raw_vectors_exposed: bool = False
    attendance_marked: bool = False
