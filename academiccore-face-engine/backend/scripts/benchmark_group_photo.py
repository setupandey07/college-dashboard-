"""
Reproducible Phase 3B CPU Benchmark: Full-Image vs Overlapping Tiled Detection.

Provenance & Scope Notice:
- Uses purely programmatic non-biometric OpenCV synthetic geometric face grids
  (10, 30, 60, 100 faces) because no consented real classroom photographs exist
  in this repository.
- Measures pipeline throughput, duplicate suppression, peak RSS RAM, and
  synthetic localization recall/precision ONLY. Do NOT treat synthetic metrics
  as real-world classroom recognition accuracy.
"""

from __future__ import annotations

import platform
import statistics
import sys
import tempfile
import time
from pathlib import Path

import numpy as np

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))
sys.path.insert(0, str(BACKEND_DIR / "tests"))

from app.config.settings import Settings, get_settings  # noqa: E402
from app.services.duplicate_suppression_service import compute_bbox_iou  # noqa: E402
from app.services.engine_registry import build_engine_services  # noqa: E402
from fixtures.synthetic_faces import make_synthetic_group_grid  # noqa: E402
from scripts.benchmark_cpu_baseline import get_memory_mb  # noqa: E402


def _evaluate_gt_match(
    pred_boxes: list[tuple[float, float, float, float]],
    gt_boxes: list[tuple[float, float, float, float]],
    iou_match_threshold: float = 0.30,
) -> tuple[int, int, int]:
    """Greedy 1-to-1 evaluation returning (true_positives, missed_gt, false_positives)."""
    matched_gt: set[int] = set()
    tp = 0
    for pred in pred_boxes:
        best_gt_idx = -1
        best_iou = 0.0
        for idx, gt in enumerate(gt_boxes):
            if idx in matched_gt:
                continue
            iou = compute_bbox_iou(pred, gt)
            if iou >= iou_match_threshold and iou > best_iou:
                best_iou = iou
                best_gt_idx = idx
        if best_gt_idx >= 0:
            matched_gt.add(best_gt_idx)
            tp += 1
    missed = len(gt_boxes) - tp
    fp = len(pred_boxes) - tp
    return tp, missed, fp


def main() -> None:
    base = get_settings()
    with tempfile.TemporaryDirectory() as tmp_dir:
        settings = Settings(
            yunet_model_path=base.yunet_model_path,
            sface_model_path=base.sface_model_path,
            yunet_expected_sha256=base.yunet_expected_sha256,
            sface_expected_sha256=base.sface_expected_sha256,
            verify_model_checksums=True,
            detection_score_threshold=0.5,
            test_enrollment_storage_dir=str(Path(tmp_dir) / "synth"),
        )
        services = build_engine_services(settings)
        services.detection.initialize()
        services.embedding.initialize()

        # Enroll 2 synthetic references matching variants A and B so matching executes on non-empty roster
        warm_img, _ = make_synthetic_group_grid(2, cols=2, cell_width=240, cell_height=240)
        warm_det = services.detection.detect_faces(warm_img, score_threshold=0.5)
        for i, face in enumerate(warm_det.faces[:2]):
            aligned = services.alignment.align_face(warm_img, face.landmarks)
            vec = services.embedding.extract_embedding(aligned)
            services.test_enrollments.upsert(f"SYNTH-GRID-{i}", vec)

        # Explicit warm-up pass for both tiled and full-image pipelines
        _ = services.group_photo.analyze(warm_img, use_tiling=False)
        _ = services.group_photo.analyze(warm_img, use_tiling=True)

        print(f"python={platform.python_version()} machine={platform.machine()} processor={platform.processor()}")
        print(f"active_onnx_providers={services.embedding.active_providers}")

        scenarios = [
            (10, 5, 220, 220),
            (30, 6, 220, 220),
            (60, 10, 200, 200),
            (100, 10, 180, 180),
        ]
        runs = 3

        for face_count, cols, cell_w, cell_h in scenarios:
            canvas, gt_boxes = make_synthetic_group_grid(
                face_count, cols=cols, cell_width=cell_w, cell_height=cell_h
            )
            for mode_name, use_tiling in (("full_image", False), ("tiled_640_25pct", True)):
                det_times, emb_times, match_times, total_times = [], [], [], []
                last_res = None
                for _ in range(runs):
                    res = services.group_photo.analyze(canvas, use_tiling=use_tiling)
                    last_res = res
                    det_times.append(res.stage_timings_ms["detection_ms"])
                    emb_times.append(res.stage_timings_ms["embedding_ms"])
                    match_times.append(res.stage_timings_ms["matching_ms"])
                    total_times.append(res.processing_ms)

                assert last_res is not None
                pred_boxes = [f.bbox for f in last_res.faces]
                tp, missed, fp = _evaluate_gt_match(pred_boxes, gt_boxes)
                precision = (tp / len(pred_boxes)) if pred_boxes else 0.0
                recall = (tp / len(gt_boxes)) if gt_boxes else 0.0
                _, peak_rss = get_memory_mb()

                print(
                    f"gt={face_count} canvas={canvas.shape[1]}x{canvas.shape[0]} mode={mode_name} "
                    f"tiles={last_res.tile_count} raw_det={last_res.total_detected_faces} "
                    f"unique_det={last_res.unique_detected_faces} dup_removed={last_res.duplicate_detections_removed} "
                    f"tp={tp} missed={missed} fp={fp} prec={precision:.3f} rec={recall:.3f} "
                    f"det_ms={statistics.mean(det_times):.1f} emb_ms={statistics.mean(emb_times):.1f} "
                    f"match_ms={statistics.mean(match_times):.2f} total_ms={statistics.mean(total_times):.1f} "
                    f"peak_rss_mb={peak_rss:.2f}"
                )


if __name__ == "__main__":
    main()
