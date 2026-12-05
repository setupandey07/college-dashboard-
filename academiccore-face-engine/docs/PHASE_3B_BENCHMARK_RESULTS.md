# Phase 3B Benchmark Results — CPU-Only Baseline & Group Photo Comparison

**Environment:** Python `3.12.16`, `AMD64` (`Intel64 Family 6 Model 170 Stepping 4, GenuineIntel`), `opencv-python==5.1.0.95`, `onnxruntime==1.32.0` (`CPUExecutionProvider` active), `numpy==2.5.5`.

> **Provenance & Scope Notice:** All group-photo measurements below were executed using `backend/scripts/benchmark_group_photo.py` on **programmatic non-biometric OpenCV synthetic geometric face grids** (10, 30, 60, and 100 faces). These benchmarks measure CPU throughput, memory RSS, cross-tile duplicate suppression behavior, and synthetic grid localization ONLY. Real-world classroom accuracy remains **NOT MEASURED**.

---

## 1. Reproducible Single-Face CPU Baseline (`backend/scripts/benchmark_cpu_baseline.py`)

Measured on a `640x480` landscape synthetic frame (1 warmup + 15 runs, 60-entry gallery):
- **YuNet cold init:** `27.71 ms` (`RSS 84.59 MB` from `79.81 MB` start)
- **SFace cold init:** `231.25 ms` (`RSS 130.21 MB`)
- **Detection mean:** `50.49 ms` (p95 `121.90 ms`)
- **5-point alignment mean:** `0.836 ms` (p95 `1.261 ms`)
- **SFace embedding mean:** `29.04 ms` (p95 `62.90 ms`)
- **1-vs-60 matching mean:** `2.074 ms` (p95 `3.582 ms`)
- **End RSS / Peak RSS:** `170.59 MB` / `174.11 MB`

---

## 2. Full-Image vs. Overlapping Tiled Group Benchmark (`backend/scripts/benchmark_group_photo.py`)

Settings: `score_threshold=0.5`, `tile=640x640`, `overlap_ratio=0.25`, `iou_threshold=0.45`, warmup + 3 timed runs per mode.

| Scenario (`gt_faces`) | Canvas (WxH) | Mode | Tiles | Raw Detections | Unique Detected | Duplicates Removed | TP / Missed / FP | Synthetic Precision / Recall | Det Mean (ms) | Embed Mean (ms) | Match Mean (ms) | Total Mean (ms) | Peak RSS (MB) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 10 faces | `1100x440` | Full Image | 1 | 10 | 10 | 0 | 10 / 0 / 0 | 1.000 / 1.000 | `79.9` | `235.7` | `3.94` | `340.3` | `190.93` |
| 10 faces | `1100x440` | Tiled (`640x640`, `25%`) | 2 | 12 | 10 | 2 | 10 / 0 / 0 | 1.000 / 1.000 | `113.9` | `211.7` | `6.17` | `347.6` | `190.93` |
| 30 faces | `1320x1100` | Full Image | 1 | 30 | 30 | 0 | 30 / 0 / 0 | 1.000 / 1.000 | `240.2` | `519.5` | `7.55` | `815.0` | `276.25` |
| 30 faces | `1320x1100` | Tiled (`640x640`, `25%`) | 6 | 54 | 30 | 24 | 30 / 0 / 0 | 1.000 / 1.000 | `411.7` | `640.1` | `5.61` | `1114.2` | `276.25` |
| 60 faces | `2000x1200` | Full Image | 1 | 60 | 60 | 0 | 60 / 0 / 0 | 1.000 / 1.000 | `392.0` | `1146.5` | `8.93` | `1651.2` | `355.70` |
| 60 faces | `2000x1200` | Tiled (`640x640`, `25%`) | 12 | 130 | 60 | 70 | 60 / 0 / 0 | 1.000 / 1.000 | `597.8` | `1312.9` | `11.65` | `2035.4` | `355.70` |
| 100 faces | `1800x1800` | Full Image | 1 | 100 | 100 | 0 | 100 / 0 / 0 | 1.000 / 1.000 | `493.0` | `2813.7` | `18.77` | `3546.5` | `429.30` |
| 100 faces | `1800x1800` | Tiled (`640x640`, `25%`) | 16 | 198 | 100 | 98 | 100 / 0 / 0 | 1.000 / 1.000 | `774.0` | `2639.6` | `16.45` | `3665.8` | `429.30` |

### Key Empirical Observations
- **Duplicate Suppression Effectiveness:** Across 16 overlapping tiles at 100 faces (`198` raw detections), cross-tile IoU suppression eliminated all `98` overlap duplicates down to `100` unique faces (`0` false merges, `0` missed faces).
- **Full-Image vs. Tiled Detection Trade-Off:** For faces spanning `~80x100 px` on `<= 2000x1800` canvases, YuNet full-image inference already recovers 100% of synthetic faces while running ~`1.4x–1.7x` faster in the detection stage because overlapping `640x640` tiles process roughly `~2x` aggregate pixels.
- **Total Pipeline Dominant Cost at High Density:** At 100 faces, per-face SFace embedding extraction (`~2.6–2.8 s`) accounts for >70% of total CPU latency (`~3.55–3.67 s`), while cosine matching (`~16–19 ms`) and NMS (`< 2 ms`) are negligible. Peak process memory remained `429.30 MB` (< 3% of 16 GB system RAM).

---

## 3. Unmeasured Real-World Classroom Metrics

| Metric | Status | Reason |
| --- | --- | --- |
| Consented real classroom recall & precision (10 / 30 / 60 / 100 students) | **NOT MEASURED** | Consented classroom photo dataset not yet collected/authorized. |
| Real-world small/distant back-row face gain (full vs. tiled) | **NOT MEASURED** | Requires real multi-megapixel (e.g., 4K/12MP) classroom scenes with tiny faces (`< 30 px`). |
| Real-world recognition FAR / FRR / TAR@FAR=0.001 | **NOT MEASURED** | Requires consented enrolled student reference galleries across sessions. |
