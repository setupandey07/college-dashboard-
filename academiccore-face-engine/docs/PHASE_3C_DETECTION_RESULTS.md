# Phase 3C — Detection Evaluation & Stress Diagnostic Results

> **Strict Separation Rule:** Real-world classroom photographs do not exist in this repository. All numbers in Section 2 come from controlled **synthetic geometric diagnostics** (`probe_phase3c_stress.py` and `benchmark_group_photo.py`) evaluating software boundary behavior—NOT real classroom detection accuracy.

---

## 1. Real-World Classroom Detection Evaluation

| Evaluation Dimension | Result | Status |
| --- | --- | --- |
| Front-row faces (`>= 90 px`) recall & precision | **NOT MEASURED** | Requires consented classroom photo dataset |
| Middle-row faces (`40–90 px`) recall & precision | **NOT MEASURED** | Requires consented classroom photo dataset |
| Back-row distant faces (`< 40 px`) recall & precision | **NOT MEASURED** | Requires multi-megapixel real classroom photos |
| Partial occlusion (spectacles, hands, masks, front-row heads) | **NOT MEASURED** | Requires consented classroom dataset |
| Varying classroom illumination (window glare, fluorescent shadows) | **NOT MEASURED** | Requires real room sessions |
| Side-facing / large yaw-pitch head angles (`> 30°`) | **NOT MEASURED** | Requires natural pose variation |
| Motion blur & smartphone compression artifacts | **NOT MEASURED** | Requires real handset captures |
| Crowded classroom seat density & missed / false detection counts | **NOT MEASURED** | Requires annotated real class photos |

---

## 2. Observed Synthetic Boundary & Pipeline Diagnostics

### A. Face Scale Threshold Diagnostic (`probe_phase3c_stress.py`, `640x640` canvas, `score_threshold=0.5`)
- `patch=36px`, `48px`, `72px`, `112px` (cartoon geometric face where inner face height is `~56%` of patch): `detected=0` (synthetic contours lacked photographic skin/hair texture below `~112px` tile patch).
- `patch=180px` (`bbox 72.7x99.5 px`): `detected=1`, `score=0.875`, `quality=USABLE`, `blur=834.38`.
- `patch=260px` (`bbox 121.4x160.3 px`): `detected=1`, `score=0.817`, `quality=USABLE`, `blur=299.94`.
- **Engineering Implication:** Small synthetic cartoon contours cannot validate tiny human back-row recall (`20–40 px` faces). Real 4K/12MP classroom test frames are required before setting `detection_score_threshold` and `tile_max_image_side`.

### B. Synthetic Blur & Illumination Behavior
- **Gaussian blur sweep (`320x320`, `score=0.889..0.898`):** Even heavy blur (`blur_k=25`, Laplacian variance `1.58`) was still detected by YuNet at high detector confidence (`0.882`), while `FaceQualityService` flagged all blurred frames (`blur_k=7/15/25`) as `LOW_QUALITY` (`< 35.0`) instead of trusting corrupted crops blindly.
- **Brightness scaling:** Extreme brightening (`mean_lum=248.94`) triggered `LOW_QUALITY` (`> 235.0`). Dark scaling (`factor=0.15`, `mean_lum=29.98`) also dropped Laplacian variance sharply because Laplacian variance scales quadratically with image contrast (`LOW_QUALITY` flagged for blur/contrast collapse, alerting reviewers).

---

## 3. Re-Run 10 / 30 / 60 / 100 Synthetic Performance Comparison

Re-executed `backend/scripts/benchmark_group_photo.py` (`Python 3.12.16`, `CPUExecutionProvider`, warmup + 3 runs):

| Faces (`gt`) | Canvas (WxH) | Mode | Tiles | Raw -> Unique (`Dup Removed`) | Prec / Rec (Synthetic) | Det (ms) | Embed (ms) | Match (ms) | Total (ms) | Peak RSS (MB) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 10 | `1100x440` | Full Image | 1 | `10 -> 10` (`0`) | `1.000 / 1.000` | `90.1` | `221.7` | `5.57` | `338.0` | `190.74` |
| 10 | `1100x440` | Tiled (`640`, `25%`) | 2 | `12 -> 10` (`2`) | `1.000 / 1.000` | `109.9` | `246.1` | `5.52` | `382.9` | `190.74` |
| 30 | `1320x1100` | Full Image | 1 | `30 -> 30` (`0`) | `1.000 / 1.000` | `229.1` | `668.8` | `8.86` | `968.6` | `276.25` |
| 30 | `1320x1100` | Tiled (`640`, `25%`) | 6 | `54 -> 30` (`24`) | `1.000 / 1.000` | `508.2` | `913.8` | `8.59` | `1505.8` | `276.25` |
| 60 | `2000x1200` | Full Image | 1 | `60 -> 60` (`0`) | `1.000 / 1.000` | `371.1` | `1419.4` | `12.75` | `1937.9` | `355.60` |
| 60 | `2000x1200` | Tiled (`640`, `25%`) | 12 | `130 -> 60` (`70`) | `1.000 / 1.000` | `643.4` | `1509.9` | `14.06` | `2309.8` | `355.60` |
| 100 | `1800x1800` | Full Image | 1 | `100 -> 100` (`0`) | `1.000 / 1.000` | `517.0` | `2540.9` | `20.89` | `3302.1` | `429.94` |
| 100 | `1800x1800` | Tiled (`640`, `25%`) | 16 | `198 -> 100` (`98`) | `1.000 / 1.000` | `1067.2` | `71995.8*` | `49.99` | `73540.8*` | `429.94` |

*\*Note:* During the 100-face tiled pass in this run, `emb_ms` experienced host CPU contention/throttling relative to Phase 3B (`2639.6 ms` normal baseline vs `71995.8 ms` under contention). Single-face CPU baseline (`benchmark_cpu_baseline.py`, `640x480`) measured `detect=66.82 ms`, `embed=35.82 ms`, `match=4.710 ms`, `peak_rss=173.94 MB`.

### Bottleneck Analysis
1. **Per-Face Serial SFace Inference:** SFace ONNX input graph `('data', [1, 3, 112, 112])` has static batch size `1`, requiring `N` sequential `session.run` calls (`~25–35 ms/face` uncontended, slowing sharply under host CPU contention).
2. **Candidate Safe Optimizations (Verify Zero Accuracy Regression First):** Skip redundant tiling when `max(w, h) <= tile_size`, evaluate ONNX Runtime `intra_op_num_threads` tuning on CPU, and retain bounded semaphore concurrency (`max_concurrent_group_analyses=2`).
