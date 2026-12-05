from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class BoundingBoxSchema(BaseModel):
    """Face bounding box in image pixel coordinates."""

    model_config = ConfigDict(extra="forbid")

    x: float
    y: float
    w: float
    h: float


class Point2DSchema(BaseModel):
    """2D facial landmark point in image pixel coordinates."""

    model_config = ConfigDict(extra="forbid")

    x: float
    y: float


class Landmarks5PointSchema(BaseModel):
    """Five-point facial landmarks produced by YuNet."""

    model_config = ConfigDict(extra="forbid")

    right_eye: Point2DSchema
    left_eye: Point2DSchema
    nose_tip: Point2DSchema
    right_mouth: Point2DSchema
    left_mouth: Point2DSchema


class DetectedFaceResponse(BaseModel):
    """Single detected face payload."""

    model_config = ConfigDict(extra="forbid")

    face_index: int
    bbox: BoundingBoxSchema
    detector_score: float = Field(ge=0.0, le=1.0)
    landmarks: Landmarks5PointSchema


class FaceDetectResponse(BaseModel):
    """Response payload for POST /api/v1/face/detect."""

    model_config = ConfigDict(extra="forbid")

    image_width: int
    image_height: int
    face_count: int
    faces: list[DetectedFaceResponse]
    processing_ms: float
    model: str


class EmbeddingMetadataItem(BaseModel):
    """Safe metadata for one extracted face embedding (raw vector is never returned)."""

    model_config = ConfigDict(extra="forbid")

    face_index: int
    bbox: BoundingBoxSchema
    detector_score: float = Field(ge=0.0, le=1.0)
    embedding_dim: int
    l2_norm: float
    normalized: bool
    model_id: str
    execution_provider: str
    alignment_size: list[int]


class FaceEmbeddingResponse(BaseModel):
    """Response payload for POST /api/v1/face/embedding."""

    model_config = ConfigDict(extra="forbid")

    image_width: int
    image_height: int
    face_count: int
    embeddings: list[EmbeddingMetadataItem]
    processing_ms: float
    raw_vectors_exposed: bool = False


class MatchCandidateSchema(BaseModel):
    """Candidate match score metadata (raw similarity, not a calibrated probability)."""

    model_config = ConfigDict(extra="forbid")

    student_id: str
    label: str | None = None
    similarity: float


class ThresholdConfigSchema(BaseModel):
    """Threshold configuration metadata returned with matching responses."""

    model_config = ConfigDict(extra="forbid")

    high: float
    low: float
    margin_min: float
    is_calibrated_probability: bool = False


class FaceMatchItemSchema(BaseModel):
    """Matching decision for a single detected face."""

    model_config = ConfigDict(extra="forbid")

    face_index: int
    bbox: BoundingBoxSchema
    detector_score: float = Field(ge=0.0, le=1.0)
    status: Literal["MATCHED", "UNCERTAIN", "UNKNOWN"]
    matched_student_id: str | None
    similarity_score: float | None
    is_calibrated_probability: bool = False
    duplicate_conflict: bool
    status_reason: str
    candidates: list[MatchCandidateSchema]


class FaceMatchResponse(BaseModel):
    """Response payload for POST /api/v1/face/match."""

    model_config = ConfigDict(extra="forbid")

    image_width: int
    image_height: int
    face_count: int
    enrolled_count: int
    matches: list[FaceMatchItemSchema]
    thresholds: ThresholdConfigSchema
    processing_ms: float
