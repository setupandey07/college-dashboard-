from __future__ import annotations

from dataclasses import dataclass
from typing import Sequence

from fastapi import status

from app.core.exceptions import AppError

Point2D = tuple[float, float]
BBox = tuple[float, float, float, float]


@dataclass(frozen=True, slots=True)
class TileDetectionCandidate:
    """Original-coordinate detection emitted from full-frame or single-tile pass."""

    bbox: BBox
    detector_score: float
    landmarks: tuple[Point2D, Point2D, Point2D, Point2D, Point2D]
    tile_id: str
    clipped_at_tile_seam: bool = False


@dataclass(frozen=True, slots=True)
class SuppressedDetection:
    """Unique face detection preserved after cross-tile duplicate suppression."""

    face_index: int
    bbox: BBox
    detector_score: float
    landmarks: tuple[Point2D, Point2D, Point2D, Point2D, Point2D]
    primary_tile_id: str
    source_tile_ids: list[str]
    suppressed_duplicates: int


def compute_bbox_iou(box_a: BBox, box_b: BBox) -> float:
    """Compute Intersection-over-Union in [0.0, 1.0] for (x, y, w, h) bounding boxes."""
    ax, ay, aw, ah = box_a
    bx, by, bw, bh = box_b
    if aw <= 0.0 or ah <= 0.0 or bw <= 0.0 or bh <= 0.0:
        return 0.0

    ix1 = max(ax, bx)
    iy1 = max(ay, by)
    ix2 = min(ax + aw, bx + bw)
    iy2 = min(ay + ah, by + bh)

    inter_w = max(0.0, ix2 - ix1)
    inter_h = max(0.0, iy2 - iy1)
    inter_area = inter_w * inter_h
    if inter_area <= 0.0:
        return 0.0

    union_area = (aw * ah) + (bw * bh) - inter_area
    if union_area <= 0.0:
        return 0.0
    return float(inter_area / union_area)


def compute_bbox_containment(box_a: BBox, box_b: BBox) -> float:
    """Return intersection divided by the smaller box's area to detect seam-clipped slivers."""
    ax, ay, aw, ah = box_a
    bx, by, bw, bh = box_b
    area_a = aw * ah
    area_b = bw * bh
    min_area = min(area_a, area_b)
    if min_area <= 0.0:
        return 0.0

    ix1 = max(ax, bx)
    iy1 = max(ay, by)
    ix2 = min(ax + aw, bx + bw)
    iy2 = min(ay + ah, by + bh)
    inter_area = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    return float(inter_area / min_area)


class DuplicateSuppressionService:
    """Suppresses overlapping cross-tile face detections in original image coordinates."""

    def __init__(
        self,
        iou_threshold: float = 0.45,
        seam_containment_threshold: float = 0.75,
    ) -> None:
        if not (0.05 <= iou_threshold <= 0.95):
            raise ValueError("iou_threshold must be between 0.05 and 0.95.")
        if not (0.5 <= seam_containment_threshold <= 1.0):
            raise ValueError("seam_containment_threshold must be between 0.5 and 1.0.")
        self.iou_threshold = float(iou_threshold)
        self.seam_containment_threshold = float(seam_containment_threshold)

    def suppress(
        self,
        candidates: Sequence[TileDetectionCandidate],
        iou_threshold: float | None = None,
    ) -> tuple[list[SuppressedDetection], int]:
        """Run NMS + seam-sliver merging; return unique detections and removed duplicate count."""
        effective_iou = self.iou_threshold if iou_threshold is None else float(iou_threshold)
        if not (0.05 <= effective_iou <= 0.95):
            raise AppError(
                "Duplicate suppression iou_threshold must be between 0.05 and 0.95.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INVALID_IOU_THRESHOLD",
            )

        if not candidates:
            return [], 0

        # Prefer interior (non-seam-clipped) detections when scores are close, then highest score, largest area.
        ordered = sorted(
            candidates,
            key=lambda item: (
                item.clipped_at_tile_seam,
                -item.detector_score,
                -(item.bbox[2] * item.bbox[3]),
                item.bbox[0],
                item.bbox[1],
            ),
        )

        kept_clusters: list[tuple[TileDetectionCandidate, list[str], int]] = []
        removed_count = 0

        for cand in ordered:
            matched_idx: int | None = None
            for idx, (keeper, _, _) in enumerate(kept_clusters):
                iou = compute_bbox_iou(keeper.bbox, cand.bbox)
                if iou >= effective_iou:
                    matched_idx = idx
                    break

                # If one detection was clipped at an interior tile seam and falls mostly inside the keeper,
                # treat it as a duplicate fragment of the same boundary face while keeping distinct neighbors intact.
                if cand.clipped_at_tile_seam or keeper.clipped_at_tile_seam:
                    containment = compute_bbox_containment(keeper.bbox, cand.bbox)
                    if containment >= self.seam_containment_threshold:
                        matched_idx = idx
                        break

            if matched_idx is not None:
                keeper, tile_ids, dup_count = kept_clusters[matched_idx]
                if cand.tile_id not in tile_ids:
                    tile_ids.append(cand.tile_id)
                kept_clusters[matched_idx] = (keeper, tile_ids, dup_count + 1)
                removed_count += 1
            else:
                kept_clusters.append((cand, [cand.tile_id], 0))

        # Order final unique detections deterministically (score desc, top-to-bottom, left-to-right).
        kept_clusters.sort(
            key=lambda cluster: (
                -cluster[0].detector_score,
                cluster[0].bbox[1],
                cluster[0].bbox[0],
            )
        )

        unique_detections = [
            SuppressedDetection(
                face_index=idx,
                bbox=keeper.bbox,
                detector_score=keeper.detector_score,
                landmarks=keeper.landmarks,
                primary_tile_id=keeper.tile_id,
                source_tile_ids=tile_ids,
                suppressed_duplicates=dup_count,
            )
            for idx, (keeper, tile_ids, dup_count) in enumerate(kept_clusters)
        ]
        return unique_detections, removed_count
