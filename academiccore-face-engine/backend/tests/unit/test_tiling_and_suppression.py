from __future__ import annotations

import struct

import numpy as np
import pytest

from app.core.exceptions import AppError
from app.services.duplicate_suppression_service import (
    DuplicateSuppressionService,
    TileDetectionCandidate,
    compute_bbox_iou,
)
from app.services.face_detection_service import DetectedFace
from app.services.image_tiling_service import ImageTilingService
from app.utils.image_io import decode_image_bytes, inspect_image_header_dimensions


def _dummy_landmarks(cx: float, cy: float) -> tuple[
    tuple[float, float],
    tuple[float, float],
    tuple[float, float],
    tuple[float, float],
    tuple[float, float],
]:
    return (
        (cx - 12.0, cy - 10.0),
        (cx + 12.0, cy - 10.0),
        (cx, cy),
        (cx - 10.0, cy + 14.0),
        (cx + 10.0, cy + 14.0),
    )


def test_png_header_decompression_bomb_rejected_before_decode() -> None:
    # Minimal PNG signature + IHDR chunk claiming 12000 x 12000 (144 MP)
    ihdr_data = struct.pack(">IIBBBBB", 12000, 12000, 8, 2, 0, 0, 0)
    fake_png = b"\x89PNG\r\n\x1a\n" + struct.pack(">I", 13) + b"IHDR" + ihdr_data + b"\x00\x00\x00\x00"

    assert inspect_image_header_dimensions(fake_png) == (12000, 12000)

    with pytest.raises(AppError) as exc_dim:
        decode_image_bytes(fake_png, max_dimension=8192, max_pixels=48_000_000)
    assert exc_dim.value.error_code == "INVALID_IMAGE_DIMENSIONS"

    # Also test pixel ceiling when width/height individually <= max_dimension (7500x7500 = 56.25 MP > 48 MP)
    ihdr_pixels = struct.pack(">IIBBBBB", 7500, 7500, 8, 2, 0, 0, 0)
    fake_big_pixels = b"\x89PNG\r\n\x1a\n" + struct.pack(">I", 13) + b"IHDR" + ihdr_pixels + b"\x00\x00\x00\x00"
    with pytest.raises(AppError) as exc_px:
        decode_image_bytes(fake_big_pixels, max_dimension=8192, max_pixels=48_000_000)
    assert exc_px.value.error_code == "IMAGE_PIXELS_TOO_LARGE"
    assert exc_px.value.status_code == 413


def test_tiling_handles_portrait_and_landscape_and_maps_coordinates() -> None:
    tiler = ImageTilingService(tile_width=640, tile_height=640, overlap_ratio=0.25)

    # Landscape 1400x900
    landscape = np.zeros((900, 1400, 3), dtype=np.uint8)
    work_l, tf_l = tiler.prepare_working_image(landscape)
    tiles_l = tiler.build_tiles(work_l)
    assert tf_l.was_resized is False
    assert tiles_l[-1].offset_x + tiles_l[-1].width == 1400
    assert tiles_l[-1].offset_y + tiles_l[-1].height == 900

    # Portrait 1600x900 with resize to max_image_side=800
    portrait = np.zeros((1600, 900, 3), dtype=np.uint8)
    work_p, tf_p = tiler.prepare_working_image(portrait, max_image_side=800)
    assert tf_p.was_resized is True
    assert tf_p.working_height == 800
    assert tf_p.working_width == 450

    tiles_p = tiler.build_tiles(work_p)
    assert len(tiles_p) >= 2
    sample_tile = tiles_p[1]  # bottom shifted tile
    local_face = DetectedFace(
        face_index=0,
        bbox=(50.0, 40.0, 60.0, 80.0),
        detector_score=0.92,
        landmarks=_dummy_landmarks(80.0, 80.0),
    )
    orig_bbox, orig_lm = tiler.map_detection_to_original(local_face, sample_tile, tf_p)
    expected_x = (50.0 + sample_tile.offset_x) / tf_p.scale_x
    expected_y = (40.0 + sample_tile.offset_y) / tf_p.scale_y
    assert orig_bbox[0] == pytest.approx(expected_x, abs=0.5)
    assert orig_bbox[1] == pytest.approx(expected_y, abs=0.5)
    assert orig_lm[0][0] == pytest.approx((68.0 + sample_tile.offset_x) / tf_p.scale_x, abs=0.5)


def test_duplicate_suppression_cases() -> None:
    suppressor = DuplicateSuppressionService(iou_threshold=0.45)

    # 1. Exact duplicate boxes across two tiles -> keep highest score
    exact_dups = [
        TileDetectionCandidate((100.0, 100.0, 80.0, 100.0), 0.85, _dummy_landmarks(140.0, 150.0), "tile_r0_c0"),
        TileDetectionCandidate((100.0, 100.0, 80.0, 100.0), 0.94, _dummy_landmarks(140.0, 150.0), "tile_r0_c1"),
    ]
    kept_exact, removed_exact = suppressor.suppress(exact_dups)
    assert len(kept_exact) == 1
    assert removed_exact == 1
    assert kept_exact[0].detector_score == pytest.approx(0.94)
    assert set(kept_exact[0].source_tile_ids) == {"tile_r0_c0", "tile_r0_c1"}

    # 2. Partially overlapping detections (IoU ~ 0.56 >= 0.45)
    partial_overlap = [
        TileDetectionCandidate((200.0, 200.0, 80.0, 100.0), 0.91, _dummy_landmarks(240.0, 250.0), "tile_r0_c0"),
        TileDetectionCandidate((220.0, 205.0, 80.0, 100.0), 0.82, _dummy_landmarks(260.0, 255.0), "tile_r0_c1"),
    ]
    assert compute_bbox_iou(partial_overlap[0].bbox, partial_overlap[1].bbox) >= 0.45
    kept_partial, removed_partial = suppressor.suppress(partial_overlap)
    assert len(kept_partial) == 1
    assert removed_partial == 1

    # 3. Nearby separate faces must NOT be merged
    nearby_separate = [
        TileDetectionCandidate((100.0, 100.0, 80.0, 100.0), 0.90, _dummy_landmarks(140.0, 150.0), "tile_r0_c0"),
        TileDetectionCandidate((185.0, 100.0, 80.0, 100.0), 0.89, _dummy_landmarks(225.0, 150.0), "tile_r0_c0"),
    ]
    kept_nearby, removed_nearby = suppressor.suppress(nearby_separate)
    assert len(kept_nearby) == 2
    assert removed_nearby == 0

    # 4. Tile-boundary sliver clipped at seam vs full interior detection across 3 tiles
    boundary_multi = [
        TileDetectionCandidate((595.0, 120.0, 45.0, 100.0), 0.78, _dummy_landmarks(615.0, 170.0), "tile_r0_c0", clipped_at_tile_seam=True),
        TileDetectionCandidate((580.0, 120.0, 80.0, 100.0), 0.95, _dummy_landmarks(620.0, 170.0), "tile_r0_c1", clipped_at_tile_seam=False),
        TileDetectionCandidate((582.0, 122.0, 78.0, 98.0), 0.88, _dummy_landmarks(620.0, 170.0), "tile_r1_c1", clipped_at_tile_seam=False),
    ]
    kept_boundary, removed_boundary = suppressor.suppress(boundary_multi)
    assert len(kept_boundary) == 1
    assert removed_boundary == 2
    assert kept_boundary[0].primary_tile_id == "tile_r0_c1"
