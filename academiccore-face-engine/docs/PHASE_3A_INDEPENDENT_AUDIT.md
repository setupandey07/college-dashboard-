# Phase 3A — Independent Senior Engineering Audit Report

**Audit Date:** 2026-12-03  
**Scope:** Independent verification of `academiccore-face-engine/` on branch `feature/academiccore-face-engine` prior to Phase 3B.  
**Overall Readiness Verdict:** **PASS — SAFE TO BEGIN PHASE 3B** (1 subtle matching correctness bug fixed and re-tested during audit; non-blocking hardening items tracked below).

---

## Executive Summary Table

| Category | Status | Notes |
| --- | --- | --- |
| 1. Git Safety & Isolation | **PASS** | Active branch `feature/academiccore-face-engine`, `HEAD` `5a5f9b5`, zero staged files, root dashboard changes untouched. |
| 2. Dependency Verification | **PASS** | Exact 1:1 match between `backend/requirements.txt` and installed `.venv` (`Python 3.12.16`, `opencv-python 5.1.0.95`, `onnxruntime 1.32.0`, `numpy 2.5.5`, `fastapi 0.115.12`, `pytest 8.3.5`). |
| 3. Model & License Verification | **PASS** | Both `.onnx` files re-hashed locally and verified against official `opencv/opencv_zoo` Git LFS pointers and per-model `LICENSE` files (`MIT` & `Apache-2.0`); `CPUExecutionProvider` active. |
| 4. Computer Vision Code Review | **PASS** | Pipeline mechanics, 5-point alignment, SFace `[0,255]` RGB NCHW preprocessing, L2 normalization, and 1-to-1 matching verified. Fixed 1 correctness edge case (`top_k=1` margin bypass). |
| 5. API Security Review | **PASS** | Upload size/format checks, no raw vector/photo leakage, no public `/enroll`, no production student DB access, structured errors without tracebacks. Two defense-in-depth notes for Phase 3B/4. |
| 6. Testing Review | **PASS** | `31 passed, 1 warning in 3.22s` (unit + integration) and frontend `tsc` + `vite build` pass. Synthetic test limitations documented clearly. |
| 7. Performance Methodology | **NEEDS ATTENTION** | Warmup + 15 repeated runs + RSS verified (`173.72 MB` peak), but benchmark script resides outside repo in scratch and `(640, 480)` shape denotes portrait `480x640`. Group metrics remain `NOT MEASURED`. |

---

## 1. Git Safety — PASS

**Commands Executed:**
```powershell
git branch --show-current
git log -1 --oneline
git diff --cached --name-only
git status --short
```

**Observed Results:**
- Active branch: `feature/academiccore-face-engine`
- HEAD commit: `5a5f9b5 chore(face-engine): initialize isolated project architecture`
- `git diff --cached --name-only`: empty (zero staged files)
- All Phase 3A edits and untracked modules reside strictly under `academiccore-face-engine/`.
- All pre-existing root AcademicCore modified (`M`) and untracked (`??`) files remain untouched.
- `.onnx` weights under `face-engine/models/`, `.venv/`, and synthetic storage under `storage/` remain properly ignored by `.gitignore`.

---

## 2. Dependency Verification — PASS

**Commands Executed:**
```powershell
.\academiccore-face-engine\backend\.venv\python.exe -m pip show opencv-python onnxruntime numpy fastapi pytest pydantic pydantic-settings uvicorn httpx python-dotenv python-multipart
.\academiccore-face-engine\backend\.venv\python.exe -c "import sys, cv2, onnxruntime as ort, numpy as np, fastapi, pytest; print('python:', sys.version); print('cv2:', cv2.__version__, 'ort:', ort.__version__, ort.get_available_providers(), 'np:', np.__version__, 'fastapi:', fastapi.__version__, 'pytest:', pytest.__version__)"
```

**Observed Packages vs `backend/requirements.txt`:**

| Package | `requirements.txt` | Installed (`pip show` / import) | Status |
| --- | --- | --- | --- |
| Python | 3.12 | `3.12.16` | Match |
| `opencv-python` | `5.1.0.95` | `5.1.0.95` (`cv2: 5.1.0`) | Match |
| `onnxruntime` | `1.32.0` | `1.32.0` (`['AzureExecutionProvider', 'CPUExecutionProvider']`) | Match |
| `numpy` | `2.5.5` | `2.5.5` | Match |
| `fastapi` | `0.115.12` | `0.115.12` | Match |
| `pytest` | `8.3.5` | `8.3.5` | Match |
| `pydantic` | `2.11.4` | `2.11.4` | Match |
| `pydantic-settings` | `2.9.1` | `2.9.1` | Match |
| `uvicorn` | `0.34.2` | `0.34.2` | Match |
| `httpx` | `0.28.1` | `0.28.1` | Match |
| `python-dotenv` | `1.1.0` | `1.1.0` | Match |
| `python-multipart` | `0.0.34` | `0.0.34` | Match |

- No unexpected CUDA, PyTorch, or TensorFlow packages are installed.

---

## 3. Model & License Verification — PASS

**Commands Executed:**
- Local file size, SHA-256 recalculation, ONNX tensor spec inspection, and OpenCV/ONNX Runtime CPU loading.
- Direct upstream verification against `raw.githubusercontent.com/opencv/opencv_zoo/main/...` Git LFS pointer files and `LICENSE` files.

**Observed Verification Results:**

1. **YuNet (`academiccore-face-engine/face-engine/models/face_detection_yunet_2026may.onnx`)**
   - Exact size: `229738` bytes
   - Recalculated SHA-256: `ebafce4e3c118d6554634be5c27ab333b4c047a9a8c3faf1d7cf93101c22f0f0`
   - Upstream LFS pointer match: Verified (`oid sha256:ebafce4e3c118d6554634be5c27ab333b4c047a9a8c3faf1d7cf93101c22f0f0`, `size 229738`)
   - License (`models/face_detection_yunet/LICENSE`): **MIT License** (`Copyright (c) 2020 Shiqi Yu`)
   - ONNX graph I/O: Input `('input', [1, 3, 'height', 'width'], 'tensor(float)')`; Outputs: 12 tensors (`cls_8/16/32`, `obj_8/16/32`, `bbox_8/16/32`, `kps_8/16/32`)
   - OpenCV load check: `cv2.FaceDetectorYN.create(..., backend_id=cv2.dnn.DNN_BACKEND_OPENCV, target_id=cv2.dnn.DNN_TARGET_CPU)` succeeded (`True`).

2. **SFace (`academiccore-face-engine/face-engine/models/face_recognition_sface_2021dec.onnx`)**
   - Exact size: `38696353` bytes
   - Recalculated SHA-256: `0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79`
   - Upstream LFS pointer match: Verified (`oid sha256:0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79`, `size 38696353`)
   - License (`models/face_recognition_sface/LICENSE`): **Apache License, Version 2.0**
   - ONNX graph I/O: Input `('data', [1, 3, 112, 112], 'tensor(float)')`; Output `('fc1', [1, 128], 'tensor(float)')`
   - ONNX Runtime providers verified: `['CPUExecutionProvider']` active.

---

## 4. Computer Vision Code Review — PASS (With 1 Defect Fixed During Audit)

**Inspected Files:**
- `backend/app/services/face_detection_service.py`
- `backend/app/services/face_alignment_service.py`
- `backend/app/services/face_embedding_service.py`
- `backend/app/services/face_matching_service.py`
- `backend/app/utils/image_io.py`
- `backend/app/services/engine_registry.py`
- `backend/app/repositories/test_enrollment_repository.py`

### Findings & Fix Applied
- **DEFECT FIXED — Margin check skipped when `top_k=1` (`backend/app/services/face_matching_service.py` lines 113–114):**
  - *Issue:* `_classify_single` computed `second_score` from `top_candidates` (`ranked[:max(1, top_k)]`). Passing `top_k=1` via `POST /api/v1/face/match` truncated `top_candidates` to length 1, making `second_score = None` and silently bypassing the `margin_min` ambiguity guard even when a second close candidate existed in `ranked`.
  - *Fix Applied:* Updated `_classify_single` to read `best = ranked[0]` and `second_score = ranked[1].similarity if len(ranked) > 1 else None` before slicing `top_candidates`. Added a unit regression check (`res_tie_top1`) in `backend/tests/unit/test_embedding_and_matching.py` and re-verified with full pytest (`31 passed`).

### Verified Behaviors
- **YuNet Initialization & Thread Safety:** Stateful `FaceDetectorYN.setScoreThreshold` / `setInputSize` / `detect` execute atomically under `self._lock`; bounding boxes clamped to `[0, width]` and `[0, height]`; zero-face images return empty list cleanly.
- **5-Point Alignment:** Validates `(5, 2)` finite non-degenerate landmarks before `cv2.estimateAffinePartial2D(..., method=cv2.LMEDS)` + `cv2.warpAffine` to `(112, 112, 3)` `uint8` using standard SFace/ArcFace reference coordinates.
- **SFace Preprocessing & Normalization:** Converts `112x112x3` BGR `uint8` to `RGB` `float32` in `[0, 255]` NCHW layout (`('data', [1, 3, 112, 112])`), verifies `CPUExecutionProvider` is active, validates 128 finite values and non-zero norm, and L2-normalizes to unit norm.
- **Matching Semantics:** Raw cosine similarity clipped to `[-1.0, 1.0]`, explicitly marked `is_calibrated_probability = False`; `MATCHED` / `UNCERTAIN` / `UNKNOWN` tiers behave consistently; 1-to-1 greedy assignment prevents duplicate `student_id` claims in multi-face batches; empty rosters yield `UNKNOWN` cleanly.
- **Non-blocking Recommendation for Phase 3B:** Endpoints in `app/api/v1/endpoints/face.py` are `async def` calling CPU-bound OpenCV/ONNX synchronously; switch handlers to `def` or `anyio.to_thread.run_sync` before Phase 3B multi-face classroom processing so concurrent requests do not block the asyncio event loop.

---

## 5. API Security Review — PASS (2 Minor Hardening Recommendations)

**Inspected Files:** `backend/app/api/v1/endpoints/face.py`, `backend/app/schemas/face.py`, `backend/app/core/exceptions.py`, `backend/app/core/logging.py`, `frontend/src/pages/FaceRecognitionPage.tsx`.

- **Upload validation:** Streamed chunked read enforces `max_upload_size_bytes` (`HTTP 413 IMAGE_TOO_LARGE`) before decode; validates extensions (`.jpg`, `.jpeg`, `.png`, `.webp`), MIME types, binary magic bytes, and decoded image dimensions (`16..8192`).
- **Biometric confidentiality:** `/api/v1/face/embedding` returns metadata only (`raw_vectors_exposed: false`); `/api/v1/face/detect` and `/api/v1/face/match` never return or log raw images or raw embedding vectors. Logs emit dimensions, face counts, and `duration_ms` only.
- **Endpoint isolation:** No public `/enroll` route exists; `TestEnrollmentRepository` enforces `SYNTH-*` regex IDs, stores embeddings only (no raw photos), and runs isolated from root AcademicCore Firestore/auth.
- **Exception safety:** `AppError`, `RequestValidationError`, `StarletteHTTPException`, and unhandled `Exception` return structured `{ "error": { "code", "message" } }` JSON without stack tracebacks.

**Non-blocking Security Hardening Notes:**
1. **`backend/app/utils/image_io.py` (lines 159–172):** `read_and_validate_upload` currently writes `raw_bytes` to a `NamedTemporaryFile`, reads it back, and unlinks in `finally`. Cleanup is reliable, but decoding directly from memory (`decode_image_bytes(raw_bytes)`) in a future cleanup avoids briefly writing biometric payloads to disk.
2. **Decompression bomb pre-check:** Pixel dimensions are checked immediately after `cv2.imdecode`. Adding an image header dimension check prior to full decompression provides additional DoS protection before Phase 3B.

---

## 6. Testing Review — PASS (Real-World Accuracy Intentionally Unclaimed)

**Commands Re-Executed After Audit Fix:**
1. Backend (`BypassSandbox: true` required on Windows for `TestClient` loopback `anyio` socketpair):
   ```powershell
   .\academiccore-face-engine\backend\.venv\python.exe -m pytest academiccore-face-engine\backend\tests -v
   ```
   **Result:** `31 passed, 1 warning in 3.22s` (0 failed, 0 skipped).
2. Frontend:
   ```powershell
   npm --prefix academiccore-face-engine\frontend run lint; if ($LASTEXITCODE -eq 0) { npm --prefix academiccore-face-engine\frontend run build }
   ```
   **Result:** `tsc --noEmit` and `tsc -b && vite build` exited with code `0` (`built in 4.95s`).

**Coverage Assessment:**
- **What synthetic fixtures actually test:** End-to-end pipeline wiring, YuNet dynamic ONNX graph execution, 5-point landmark extraction & affine warping, SFace `CPUExecutionProvider` 128-D L2-normalized embedding determinism, cosine tier classification (`MATCHED`/`UNCERTAIN`/`UNKNOWN`/margin tie/`duplicate_conflict`), API multipart upload validation, temp-file safety, and 4xx/5xx error formatting without stack leaks.
- **What synthetic fixtures DO NOT test:** Real human facial identity separation, FAR/FRR/ROC calibration, illumination/pose/blur/occlusion robustness, or 30–100 face classroom resolution scaling.
- **Duplicated/Misleading tests check:** No misleading or duplicate test claims found; all tests execute actual assertions cleanly.
- **Reported Pytest Warning:** `starlette/testclient.py:37: DeprecationWarning: The anyio.abc.BlockingPortal alias is deprecated` originates inside Starlette `0.46.x` (pinned transitively under `fastapi==0.115.12`) interacting with `anyio==4.16.0`, not in project source code. Safe to retain until FastAPI/Starlette is bumped cleanly in a dependency update.

---

## 7. Performance Review — NEEDS ATTENTION (Minor Methodology / Reproducibility Notes)

**Benchmark Execution Verified:**
- Ran scratch script `bench_phase3a.py` (`Python 3.12.16`, `AMD64` `Intel64 Family 6 Model 170 Stepping 4, GenuineIntel`, `['CPUExecutionProvider']`):
  - `yunet_init_ms=32.30`, `sface_init_ms=233.58`
  - Post-warmup (1 warmup pass, 15 timed runs): detection mean `46.12 ms` (p95 `70.07 ms`), alignment mean `0.779 ms` (p95 `0.894 ms`), SFace embedding mean `19.48 ms` (p95 `31.58 ms`), 1-vs-60 matching mean `3.167 ms` (p95 `5.790 ms`), peak RSS `173.72 MB`.

**Methodology Findings:**
1. **Image dimension argument ordering (`bench_phase3a.py` line 83):** Calls `make_synthetic_face_a((640, 480))`, which produces `(height=640, width=480)` (portrait `480x640`), while printing `detect_single_640x480_mean_ms`. Pixel area (`307,200` px) is equivalent and dimensions were consistent across all warmup and timed runs, but `(480, 640)` should be used for standard `640x480` landscape framing.
2. **Script persistence:** Benchmark script is stored in conversation scratch rather than checked into `academiccore-face-engine/backend/`. Recommend checking a reproducible CLI benchmark into `academiccore-face-engine/backend/benchmarks/` during Phase 3B.

**Unmeasured Classroom Metrics:**
- 10-face / 30-face / 60-face / 100-face classroom detection & recognition latency: **NOT MEASURED**
- Classroom group-photo recall, precision, FAR, FRR, and calibrated thresholds: **NOT MEASURED**

---

## 8. Final Decision

Phase 3A is **verified, isolated, and safe for Phase 3B (Tiled Multi-Face Group-Photo Recognition)** to begin.
