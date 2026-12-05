from __future__ import annotations

from typing import Sequence

import cv2
import numpy as np
from fastapi import status

from app.core.exceptions import AppError

# Standard 112x112 5-point facial landmark reference template (ArcFace / SFace canonical geometry)
SFACE_REFERENCE_LANDMARKS_112 = np.array(
    [
        [38.2946, 51.6963],  # right eye center
        [73.5318, 51.5014],  # left eye center
        [56.0252, 71.7366],  # nose tip
        [41.5493, 92.3655],  # right mouth corner
        [70.7299, 92.2041],  # left mouth corner
    ],
    dtype=np.float32,
)
ALIGNED_FACE_SIZE = (112, 112)


class FaceAlignmentService:
    """5-point similarity affine alignment producing canonical 112x112 BGR crops."""

    def __init__(self, output_size: tuple[int, int] = ALIGNED_FACE_SIZE) -> None:
        if output_size != ALIGNED_FACE_SIZE:
            raise ValueError("SFace alignment output size must be (112, 112).")
        self._output_size = output_size
        self._reference_landmarks = SFACE_REFERENCE_LANDMARKS_112

    @staticmethod
    def validate_landmarks(landmarks: Sequence[Sequence[float]] | np.ndarray) -> np.ndarray:
        """Validate 5-point facial landmarks as finite, non-degenerate (5, 2) float32 coordinates."""
        try:
            pts = np.asarray(landmarks, dtype=np.float32)
        except (TypeError, ValueError) as exc:
            raise AppError(
                "Facial landmarks could not be converted to numeric coordinates.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INVALID_LANDMARKS",
            ) from exc

        if pts.shape != (5, 2) or not np.all(np.isfinite(pts)):
            raise AppError(
                "Facial alignment requires 5 finite (x, y) landmarks.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INVALID_LANDMARKS",
            )

        eye_distance = float(np.linalg.norm(pts[1] - pts[0]))
        spread = float(np.max(np.std(pts, axis=0)))
        if eye_distance < 1.0 or spread < 1.0:
            raise AppError(
                "Facial landmarks are degenerate and cannot support affine alignment.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INVALID_LANDMARKS",
            )

        return pts

    def align_face(
        self,
        image_bgr: np.ndarray,
        landmarks: Sequence[Sequence[float]] | np.ndarray,
    ) -> np.ndarray:
        """Warp an input BGR image into an aligned 112x112x3 uint8 BGR crop."""
        if (
            not isinstance(image_bgr, np.ndarray)
            or image_bgr.ndim != 3
            or image_bgr.shape[2] != 3
            or image_bgr.dtype != np.uint8
            or image_bgr.size == 0
        ):
            raise AppError(
                "Alignment input image must be a non-empty 3-channel uint8 BGR array.",
                status_code=status.HTTP_400_BAD_REQUEST,
                error_code="INVALID_IMAGE_ARRAY",
            )

        src_pts = self.validate_landmarks(landmarks)
        matrix, _ = cv2.estimateAffinePartial2D(
            src_pts,
            self._reference_landmarks,
            method=cv2.LMEDS,
        )
        if matrix is None or matrix.shape != (2, 3) or not np.all(np.isfinite(matrix)):
            raise AppError(
                "Failed to estimate similarity affine transform for face alignment.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="ALIGNMENT_FAILED",
            )

        aligned = cv2.warpAffine(
            image_bgr,
            matrix,
            self._output_size,
            flags=cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_CONSTANT,
            borderValue=(0, 0, 0),
        )
        if aligned.shape != (112, 112, 3) or aligned.dtype != np.uint8:
            raise AppError(
                "Aligned face crop did not match expected 112x112x3 uint8 format.",
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                error_code="ALIGNMENT_FAILED",
            )

        return aligned
