from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np
from fastapi import status

from app.core.exceptions import AppError
from app.services.face_detection_service import DetectedFace

Point2D = tuple[float, float]
BBox = tuple[float, float, float, float]


@dataclass(frozen=True, slots=True)
class ResizeTransform:
    """Coordinate mapping metadata between original photo and resized working canvas."""

    original_width: int
    original_height: int
    working_width: int
    working_height: int
    scale_x: float
    scale_y: float
    was_resized: bool


@dataclass(frozen=True, slots=True)
class ImageTile:
    """Single overlapping tile window referencing the working image without full-frame duplication."""

    tile_id: str
    row: int
    col: int
    offset_x: int
    offset_y: int
    width: int
    height: int
    has_left_seam: bool
    has_top_seam: bool
    has_right_seam: bool
    has_bottom_seam: bool
    image_view: np.ndarray


class ImageTilingService:
    """Configurable overlapping image tiling with original coordinate preservation."""

    def __init__(
        self,
        tile_width: int = 640,
        tile_height: int = 640,
        overlap_ratio: float = 0.25,
        max_image_side: int | None = None,
    ) -> None:
        if tile_width < 64 or tile_height < 64:
            raise ValueError("Tile width and height must be at least 64 pixels.")
        if not (0.0 <= overlap_ratio < 0.85):
            raise ValueError("overlap_ratio must be in [0.0, 0.85).")
        if max_image_side is not None and max_image_side < 64:
            raise ValueError("max_image_side must be at least 64 pixels when provided.")

        self.tile_width = int(tile_width)
        self.tile_height = int(tile_height)
        self.overlap_ratio = float(overlap_ratio)
        self.max_image_side = max_image_side

    @staticmethod
    def compute_axis_windows(total_length: int, tile_size: int, overlap_ratio: float) -> list[tuple[int, int]]:
        """Compute [start, end) pixel spans guaranteeing complete boundary coverage."""
        if total_length <= 0:
            return []
        if total_length <= tile_size:
            return [(0, total_length)]

        stride = max(1, int(round(tile_size * (1.0 - overlap_ratio))))
        windows: list[tuple[int, int]] = []
        pos = 0
        while pos + tile_size < total_length:
            windows.append((pos, pos + tile_size))
            pos += stride

        final_start = max(0, total_length - tile_size)
        final_window = (final_start, total_length)
        if not windows or windows[-1] != final_window:
            windows.append(final_window)
        return windows

    def prepare_working_image(
        self,
        image_bgr: np.ndarray,
        max_image_side: int | None = None,
    ) -> tuple[np.ndarray, ResizeTransform]:
        """Return original image unchanged when below max_image_side, or aspect-preserving resize."""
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

        orig_h, orig_w = int(image_bgr.shape[0]), int(image_bgr.shape[1])
        effective_max_side = self.max_image_side if max_image_side is None else max_image_side
        longest_side = max(orig_w, orig_h)

        if effective_max_side is None or longest_side <= effective_max_side:
            return (
                image_bgr,
                ResizeTransform(
                    original_width=orig_w,
                    original_height=orig_h,
                    working_width=orig_w,
                    working_height=orig_h,
                    scale_x=1.0,
                    scale_y=1.0,
                    was_resized=False,
                ),
            )

        scale = float(effective_max_side) / float(longest_side)
        work_w = max(16, int(round(orig_w * scale)))
        work_h = max(16, int(round(orig_h * scale)))
        resized = cv2.resize(image_bgr, (work_w, work_h), interpolation=cv2.INTER_AREA)

        return (
            resized,
            ResizeTransform(
                original_width=orig_w,
                original_height=orig_h,
                working_width=work_w,
                working_height=work_h,
                scale_x=float(work_w) / float(orig_w),
                scale_y=float(work_h) / float(orig_h),
                was_resized=True,
            ),
        )

    def build_tiles(
        self,
        working_bgr: np.ndarray,
        tile_width: int | None = None,
        tile_height: int | None = None,
        overlap_ratio: float | None = None,
    ) -> list[ImageTile]:
        """Slice working image into overlapping tile views (zero-copy views)."""
        work_h, work_w = int(working_bgr.shape[0]), int(working_bgr.shape[1])
        eff_tw = self.tile_width if tile_width is None else int(tile_width)
        eff_th = self.tile_height if tile_height is None else int(tile_height)
        eff_ov = self.overlap_ratio if overlap_ratio is None else float(overlap_ratio)

        if eff_tw < 64 or eff_th < 64 or not (0.0 <= eff_ov < 0.85):
            raise AppError(
                "Invalid tile dimensions or overlap ratio configuration.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INVALID_TILING_CONFIG",
            )

        x_windows = self.compute_axis_windows(work_w, eff_tw, eff_ov)
        y_windows = self.compute_axis_windows(work_h, eff_th, eff_ov)

        tiles: list[ImageTile] = []
        for row_idx, (y0, y1) in enumerate(y_windows):
            for col_idx, (x0, x1) in enumerate(x_windows):
                view = working_bgr[y0:y1, x0:x1]
                tiles.append(
                    ImageTile(
                        tile_id=f"tile_r{row_idx}_c{col_idx}",
                        row=row_idx,
                        col=col_idx,
                        offset_x=x0,
                        offset_y=y0,
                        width=x1 - x0,
                        height=y1 - y0,
                        has_left_seam=x0 > 0,
                        has_top_seam=y0 > 0,
                        has_right_seam=x1 < work_w,
                        has_bottom_seam=y1 < work_h,
                        image_view=view,
                    )
                )
        return tiles

    @staticmethod
    def is_clipped_at_interior_seam(face: DetectedFace, tile: ImageTile, margin_px: float = 3.0) -> bool:
        """Detect whether a bounding box touches an interior tile seam (possible partial face)."""
        x, y, w, h = face.bbox
        if tile.has_left_seam and x <= margin_px:
            return True
        if tile.has_top_seam and y <= margin_px:
            return True
        if tile.has_right_seam and (x + w) >= (tile.width - margin_px):
            return True
        if tile.has_bottom_seam and (y + h) >= (tile.height - margin_px):
            return True
        return False

    @staticmethod
    def map_detection_to_original(
        face: DetectedFace,
        tile: ImageTile,
        transform: ResizeTransform,
    ) -> tuple[BBox, tuple[Point2D, Point2D, Point2D, Point2D, Point2D]]:
        """Map tile-local bounding box and 5-point landmarks back to original photograph coordinates."""
        tx, ty, tw, th = face.bbox
        orig_x = (tx + float(tile.offset_x)) / transform.scale_x
        orig_y = (ty + float(tile.offset_y)) / transform.scale_y
        orig_w = tw / transform.scale_x
        orig_h = th / transform.scale_y

        clamped_x = max(0.0, min(orig_x, float(transform.original_width)))
        clamped_y = max(0.0, min(orig_y, float(transform.original_height)))
        clamped_w = max(0.0, min(orig_w, float(transform.original_width) - clamped_x))
        clamped_h = max(0.0, min(orig_h, float(transform.original_height) - clamped_y))

        mapped_landmarks = tuple(
            (
                (lx + float(tile.offset_x)) / transform.scale_x,
                (ly + float(tile.offset_y)) / transform.scale_y,
            )
            for (lx, ly) in face.landmarks
        )
        assert len(mapped_landmarks) == 5
        return (clamped_x, clamped_y, clamped_w, clamped_h), mapped_landmarks  # type: ignore[return-value]
