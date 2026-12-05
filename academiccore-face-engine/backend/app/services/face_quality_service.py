from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, Sequence

import cv2
import numpy as np

from app.core.exceptions import AppError
from app.services.face_alignment_service import FaceAlignmentService

QualityCategory = Literal["USABLE", "LOW_QUALITY", "UNUSABLE"]


@dataclass(frozen=True, slots=True)
class FaceQualityReport:
    """Measurable heuristic quality indicators (not calibrated accuracy probabilities)."""

    category: QualityCategory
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


class FaceQualityService:
    """Evaluates measurable face-crop heuristics without silently discarding detections."""

    def __init__(
        self,
        alignment_service: FaceAlignmentService,
        min_usable_face_px: float = 28.0,
        min_low_face_px: float = 16.0,
        min_usable_blur: float = 35.0,
        min_brightness: float = 25.0,
        max_brightness: float = 235.0,
    ) -> None:
        self._alignment_service = alignment_service
        self.min_usable_face_px = float(min_usable_face_px)
        self.min_low_face_px = float(min_low_face_px)
        self.min_usable_blur = float(min_usable_blur)
        self.min_brightness = float(min_brightness)
        self.max_brightness = float(max_brightness)

    def assess_face(
        self,
        image_bgr: np.ndarray,
        bbox: tuple[float, float, float, float],
        landmarks: Sequence[Sequence[float]],
    ) -> tuple[FaceQualityReport, np.ndarray | None]:
        """Compute quality indicators and aligned crop (if alignment succeeds) for one face."""
        img_h, img_w = int(image_bgr.shape[0]), int(image_bgr.shape[1])
        x, y, w, h = bbox
        min_side_px = float(min(w, h))

        x1 = max(0, int(np.floor(x)))
        y1 = max(0, int(np.floor(y)))
        x2 = min(img_w, int(np.ceil(x + w)))
        y2 = min(img_h, int(np.ceil(y + h)))

        crop_within_bounds = (
            x >= 0.0
            and y >= 0.0
            and (x + w) <= float(img_w)
            and (y + h) <= float(img_h)
            and x1 < x2
            and y1 < y2
        )

        # Compute blur and brightness on the cropped original face region.
        if x1 < x2 and y1 < y2:
            crop = image_bgr[y1:y2, x1:x2]
            gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
            blur_score = float(cv2.Laplacian(gray, cv2.CV_64F).var())
            brightness_mean = float(np.mean(gray))
        else:
            blur_score = 0.0
            brightness_mean = 0.0

        landmarks_valid = True
        try:
            self._alignment_service.validate_landmarks(landmarks)
        except AppError:
            landmarks_valid = False

        aligned_crop: np.ndarray | None = None
        alignment_success = False
        if landmarks_valid and min_side_px >= 2.0:
            try:
                aligned_crop = self._alignment_service.align_face(image_bgr, landmarks)
                alignment_success = True
            except AppError:
                alignment_success = False

        unusable_reasons: list[str] = []
        low_quality_reasons: list[str] = []

        if min_side_px < self.min_low_face_px:
            unusable_reasons.append(
                f"Face size ({w:.1f}x{h:.1f}px) is below minimum {self.min_low_face_px:.0f}px threshold."
            )
        elif min_side_px < self.min_usable_face_px:
            low_quality_reasons.append(
                f"Small face size ({w:.1f}x{h:.1f}px < {self.min_usable_face_px:.0f}px recommended)."
            )

        if not landmarks_valid:
            unusable_reasons.append("Five-point landmarks failed geometric validity check.")
        if not alignment_success:
            unusable_reasons.append("Five-point affine alignment to 112x112 failed.")

        if x1 >= x2 or y1 >= y2:
            unusable_reasons.append("Face crop region is empty or completely outside image boundaries.")
        elif not crop_within_bounds:
            low_quality_reasons.append("Face bounding box touches or extends to image boundary.")

        if brightness_mean < 10.0 or brightness_mean > 250.0:
            unusable_reasons.append(
                f"Extreme brightness ({brightness_mean:.1f}/255) prevents usable crop analysis."
            )
        elif brightness_mean < self.min_brightness or brightness_mean > self.max_brightness:
            low_quality_reasons.append(
                f"Suboptimal brightness ({brightness_mean:.1f}/255 outside {self.min_brightness:.0f}..{self.max_brightness:.0f})."
            )

        if blur_score < self.min_usable_blur:
            low_quality_reasons.append(
                f"Low sharpness estimate (Laplacian variance {blur_score:.1f} < {self.min_usable_blur:.1f})."
            )

        if unusable_reasons:
            category: QualityCategory = "UNUSABLE"
            reasons = unusable_reasons + low_quality_reasons
        elif low_quality_reasons:
            category = "LOW_QUALITY"
            reasons = low_quality_reasons
        else:
            category = "USABLE"
            reasons = ["All measurable face quality heuristics within configured thresholds."]

        report = FaceQualityReport(
            category=category,
            bbox_width=round(w, 2),
            bbox_height=round(h, 2),
            min_side_px=round(min_side_px, 2),
            blur_score=round(blur_score, 2),
            brightness_mean=round(brightness_mean, 2),
            landmarks_valid=landmarks_valid,
            crop_within_bounds=crop_within_bounds,
            alignment_success=alignment_success,
            reasons=reasons,
            guarantees_recognition_accuracy=False,
        )
        return report, aligned_crop
