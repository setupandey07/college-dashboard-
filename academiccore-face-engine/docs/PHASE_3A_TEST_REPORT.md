# Phase 3A Test & CPU Baseline Report

**Branch:** `feature/academiccore-face-engine`  
**Python Environment:** Python `3.12.16` (`.venv`)  
**Execution Hardware:** `AMD64` (`Intel64 Family 6 Model 170 Stepping 4, GenuineIntel`), CPU-only (`CPUExecutionProvider`)

## 1. Automated Unit & Integration Test Results

Command executed:
`.\academiccore-face-engine\backend\.venv\python.exe -m pytest academiccore-face-engine\backend\tests -v`

**Result:** `31 passed, 1 warning in 3.29s` (0 failed, 0 skipped)

### Covered Test Scenarios

1. Missing model handling (`MODEL_NOT_FOUND`, HTTP 503) — unit & API integration.
2. Corrupt/invalid model checksum handling (`INVALID_MODEL_FILE`, HTTP 503) — unit.
3. Single synthetic face detection (`bbox`, `detector_score`, 5 landmarks) — unit & `/api/v1/face/detect`.
4. Zero-face blank image handling (clean empty list, no crash) — unit & `/api/v1/face/detect`.
5. Multi-face detection on 2-face composite — unit & `/api/v1/face/detect`.
6. Five-point affine alignment (`112x112x3 uint8`) — unit.
7. Invalid / NaN / degenerate landmark rejection (`INVALID_LANDMARKS`, HTTP 422) — unit.
8. SFace missing model handling (`MODEL_NOT_FOUND`, HTTP 503) — unit.
9. SFace `128-D` embedding output, finite check, L2 normalization (`norm ≈ 1.0`), `CPUExecutionProvider` active, and deterministic repeatability — unit & `/api/v1/face/embedding`.
10. `/api/v1/face/embedding` safety contract (`raw_vectors_exposed: false`, no raw embedding vector returned).
11. Cosine similarity (`1.0` self-similarity vs lower cross-face similarity on two distinct synthetic fixtures).
12. Threshold decision tiers (`MATCHED`, `UNCERTAIN` mid-band, `UNCERTAIN` narrow margin `< margin_min`, `UNKNOWN`, `is_calibrated_probability: false`).
13. 1-to-1 duplicate student assignment prevention across multi-face batches (`duplicate_conflict: true` downgrade).
14. Synthetic repository enforcement (`SYNTH-*` ID pattern validation, L2 storage, TTL expiry `purge_expired`, `delete`, `clear_all`).
15. Invalid binary/extension upload (`UNSUPPORTED_IMAGE_FORMAT`, HTTP 400), empty image (`EMPTY_IMAGE`), oversized payload (`IMAGE_TOO_LARGE`, HTTP 413), and no stack-trace leakage in API error responses.
16. Existing Phase 1 health, 404, OpenAPI docs, CORS, centralized error handler, and settings validation tests.

> **Biometric Privacy Note:** All detection, embedding, and matching tests use strictly non-biometric synthetic geometric OpenCV fixtures and `SYNTH-*` identifiers generated in memory. Zero real student photographs or persistent identity records were used.

## 2. Measured Single-Image CPU Baseline (`bench_phase3a.py`)

Measured across 15 post-warmup runs on a `640x480` synthetic single-face image and a 60-entry random normalized 128-D gallery:

| Metric | Observed Measurement | Notes |
| --- | --- | --- |
| YuNet cold init + SHA-256 verify | `27.61 ms` | Process RSS after load: `82.62 MB` (from `79.33 MB` baseline) |
| SFace ONNX cold init + SHA-256 verify | `274.64 ms` | `CPUExecutionProvider`; RSS after load: `129.91 MB` |
| Single-image detection (`640x480`) | mean `28.28 ms` (p95 `46.84 ms`) | OpenCV `5.1.0` `FaceDetectorYN` |
| Single-face 5-point alignment (`112x112`) | mean `0.530 ms` (p95 `0.786 ms`) | `estimateAffinePartial2D` + `warpAffine` |
| Single-face SFace embedding (`128-D`) | mean `26.12 ms` (p95 `67.37 ms`) | `onnxruntime==1.32.0` `CPUExecutionProvider` |
| 1-vs-60 cosine matching | mean `2.169 ms` (p95 `3.984 ms`) | Numpy cosine similarity + ranking |
| Process Memory (end / peak RSS) | end `170.02 MB` / peak `173.54 MB` | Well within 16 GB laptop budget |

## 3. Classroom Group-Photo Benchmarks (Deferred)

| Benchmark Tier | Status | Reason |
| --- | --- | --- |
| 10-face group photo | **NOT MEASURED** | Real classroom group photo dataset & Phase 3B tiling not yet active |
| 30-face classroom photo | **NOT MEASURED** | Phase 3B tiled detection + empirical benchmark required |
| 60-face / 100-face lecture hall photo | **NOT MEASURED** | Phase 3B tiled detection + empirical calibration required |
| Empirical FAR / FRR / ROC calibration | **NOT MEASURED** | Synthetic fixtures cannot replace consented academic calibration datasets |
