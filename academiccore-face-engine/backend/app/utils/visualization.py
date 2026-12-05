from __future__ import annotations

import cv2
import numpy as np

from app.services.group_photo_service import GroupPhotoAnalysisResult

_STATUS_COLORS_BGR: dict[str, tuple[int, int, int]] = {
    "MATCHED": (60, 180, 75),      # green
    "UNCERTAIN": (0, 185, 255),    # amber
    "UNKNOWN": (70, 70, 220),      # red
}


def render_group_analysis_debug_image(
    image_bgr: np.ndarray,
    analysis: GroupPhotoAnalysisResult,
) -> np.ndarray:
    """
    Render a sanitized development debug canvas showing bboxes, indices, quality, and match status.

    Security contract:
    - Never renders raw embeddings, student IDs, names, or PII onto the image.
    - Returns an in-memory BGR image array; caller controls optional non-production display/save.
    """
    canvas = image_bgr.copy()
    for face in analysis.faces:
        x, y, w, h = face.bbox
        p1 = (max(0, int(round(x))), max(0, int(round(y))))
        p2 = (
            min(canvas.shape[1] - 1, int(round(x + w))),
            min(canvas.shape[0] - 1, int(round(y + h))),
        )
        color = _STATUS_COLORS_BGR.get(face.match_status, (180, 180, 180))
        cv2.rectangle(canvas, p1, p2, color, 2)

        q_short = {"USABLE": "OK", "LOW_QUALITY": "LOW", "UNUSABLE": "BAD"}[face.quality.category]
        label = f"#{face.face_index} {q_short} {face.match_status}"
        text_y = max(14, p1[1] - 6)
        cv2.putText(
            canvas,
            label,
            (p1[0], text_y),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.45,
            color,
            1,
            cv2.LINE_AA,
        )
    return canvas
