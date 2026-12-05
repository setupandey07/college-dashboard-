from __future__ import annotations

import threading
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
from fastapi import status

from app.core.exceptions import AppError
from app.utils.image_io import verify_model_file


@dataclass(frozen=True, slots=True)
class DetectedFace:
    """Single face detection output from OpenCV YuNet."""

    face_index: int
    bbox: tuple[float, float, float, float]  # x, y, w, h in image pixels
    detector_score: float
    landmarks: tuple[
        tuple[float, float],
        tuple[float, float],
        tuple[float, float],
        tuple[float, float],
        tuple[float, float],
    ]  # right_eye, left_eye, nose_tip, right_mouth, left_mouth


@dataclass(frozen=True, slots=True)
class FaceDetectionResult:
    """Structured result for face detection on one image."""

    image_width: int
    image_height: int
    faces: list[DetectedFace]


class FaceDetectionService:
    """CPU-first OpenCV YuNet face detection service with 5-point landmarks."""

    def __init__(
        self,
        model_path: str | Path,
        expected_sha256: str | None = None,
        verify_checksum: bool = True,
        score_threshold: float = 0.6,
        nms_threshold: float = 0.3,
        top_k: int = 5000,
    ) -> None:
        self._model_path = Path(model_path)
        self._expected_sha256 = expected_sha256
        self._verify_checksum = verify_checksum
        self._score_threshold = score_threshold
        self._nms_threshold = nms_threshold
        self._top_k = top_k
        self._lock = threading.Lock()
        self._detector: cv2.FaceDetectorYN | None = None

    def _ensure_detector_loaded(self) -> cv2.FaceDetectorYN:
        """Verify and lazily initialize the singleton FaceDetectorYN instance."""
        if self._detector is not None:
            return self._detector

        verified_path = verify_model_file(
            self._model_path,
            expected_sha256=self._expected_sha256,
            verify_checksum=self._verify_checksum,
        )
        try:
            detector = cv2.FaceDetectorYN.create(
                model=str(verified_path),
                config="",
                input_size=(320, 320),
                score_threshold=float(self._score_threshold),
                nms_threshold=float(self._nms_threshold),
                top_k=int(self._top_k),
                backend_id=cv2.dnn.DNN_BACKEND_OPENCV,
                target_id=cv2.dnn.DNN_TARGET_CPU,
            )
        except Exception as exc:  # noqa: BLE001
            raise AppError(
                "Failed to initialize YuNet face detector.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="DETECTOR_INIT_FAILED",
            ) from exc

        if detector is None:
            raise AppError(
                "YuNet face detector returned empty instance.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="DETECTOR_INIT_FAILED",
            )

        self._detector = detector
        return self._detector

    def initialize(self) -> None:
        """Pre-load the detector during application startup."""
        with self._lock:
            self._ensure_detector_loaded()

    @property
    def is_loaded(self) -> bool:
        """Return whether the underlying YuNet model is currently initialized."""
        return self._detector is not None

    def detect_faces(
        self,
        image_bgr: np.ndarray,
        score_threshold: float | None = None,
    ) -> FaceDetectionResult:
        """Detect faces and 5-point landmarks in a decoded BGR uint8 image."""
        if (
            not isinstance(image_bgr, np.ndarray)
            or image_bgr.ndim != 3
            or image_bgr.shape[2] != 3
            or image_bgr.dtype != np.uint8
            or image_bgr.size == 0
        ):
            raise AppError(
                "Input image must be a non-empty 3-channel uint8 BGR array.",
                status_code=status.HTTP_400_BAD_REQUEST,
                error_code="INVALID_IMAGE_ARRAY",
            )

        height, width = int(image_bgr.shape[0]), int(image_bgr.shape[1])
        effective_threshold = (
            self._score_threshold if score_threshold is None else float(score_threshold)
        )
        if not 0.05 <= effective_threshold <= 0.99:
            raise AppError(
                "Detection score threshold must be between 0.05 and 0.99.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INVALID_DETECTION_THRESHOLD",
            )

        contig_bgr = (
            image_bgr if image_bgr.flags["C_CONTIGUOUS"] else np.ascontiguousarray(image_bgr)
        )
        with self._lock:
            detector = self._ensure_detector_loaded()
            detector.setScoreThreshold(effective_threshold)
            detector.setInputSize((width, height))
            _, raw_faces = detector.detect(contig_bgr)

        if raw_faces is None or len(raw_faces) == 0:
            return FaceDetectionResult(image_width=width, image_height=height, faces=[])

        rows = np.asarray(raw_faces, dtype=np.float32)
        if rows.ndim == 1:
            rows = rows.reshape(1, -1)

        parsed_rows: list[tuple[float, tuple[float, float, float, float], tuple[tuple[float, float], ...]]] = []
        for row in rows:
            if row.shape[0] < 15 or not np.all(np.isfinite(row[:15])):
                continue

            x, y, w, h = (float(row[0]), float(row[1]), float(row[2]), float(row[3]))
            clamped_x = max(0.0, min(x, float(width)))
            clamped_y = max(0.0, min(y, float(height)))
            clamped_w = max(0.0, min(w, float(width) - clamped_x))
            clamped_h = max(0.0, min(h, float(height) - clamped_y))
            if clamped_w <= 1.0 or clamped_h <= 1.0:
                continue

            landmarks = (
                (float(row[4]), float(row[5])),
                (float(row[6]), float(row[7])),
                (float(row[8]), float(row[9])),
                (float(row[10]), float(row[11])),
                (float(row[12]), float(row[13])),
            )
            score = float(np.clip(row[14], 0.0, 1.0))
            parsed_rows.append((score, (clamped_x, clamped_y, clamped_w, clamped_h), landmarks))

        parsed_rows.sort(key=lambda item: (-item[0], item[1][0], item[1][1]))
        detected = [
            DetectedFace(
                face_index=idx,
                bbox=bbox,
                detector_score=score,
                landmarks=landmarks,
            )
            for idx, (score, bbox, landmarks) in enumerate(parsed_rows)
        ]
        return FaceDetectionResult(
            image_width=width,
            image_height=height,
            faces=detected,
        )
