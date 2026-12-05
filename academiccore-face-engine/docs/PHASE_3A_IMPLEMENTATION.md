# Phase 3A Implementation — Core Face Recognition Engine

## Overview

Phase 3A implements the isolated CPU-first core face recognition pipeline for `academiccore-face-engine` on Git branch `feature/academiccore-face-engine`. No existing root AcademicCore application files, Firestore schemas, or authentication flows were modified.

## Implemented Pipeline Architecture

1. **Image Validation & Decoding (`backend/app/utils/image_io.py`)**
   - Validates extension (`.jpg`, `.jpeg`, `.png`, `.webp`), MIME type, upload byte limit (`max_upload_size_bytes`, default 10 MB), binary magic bytes, and pixel bounds (`16x16` to `8192x8192`).
   - Uses isolated temporary file cleanup (`finally: os.unlink(...)`) and OpenCV BGR decoding (`np.uint8`, 3 channels).
   - Verifies `.onnx` model existence, non-trivial size, and expected SHA-256 checksums (`verify_model_file`) before loading.

2. **Face Detection & 5-Point Landmarks (`backend/app/services/face_detection_service.py`)**
   - Loads `face_detection_yunet_2026may.onnx` once per FastAPI application instance via `cv2.FaceDetectorYN.create` with OpenCV CPU target.
   - Uses a `threading.Lock()` around stateful `setInputSize` / `setScoreThreshold` / `detect` calls for thread safety.
   - Clamps bounding boxes to image dimensions and returns bounding boxes, 5-point landmarks (`right_eye`, `left_eye`, `nose_tip`, `right_mouth`, `left_mouth`), and raw `detector_score`. Handles zero-face images cleanly with an empty list.

3. **Five-Point Affine Alignment (`backend/app/services/face_alignment_service.py`)**
   - Validates `(5, 2)` finite, non-degenerate facial landmarks (rejecting collapsed or NaN coordinates with HTTP `422 INVALID_LANDMARKS`).
   - Estimates similarity transform (`cv2.estimateAffinePartial2D(..., method=cv2.LMEDS)`) to canonical `112x112` ArcFace/SFace reference geometry and warps via `cv2.warpAffine` to `(112, 112, 3)` `uint8` BGR crops.

4. **Face Embedding Extraction (`backend/app/services/face_embedding_service.py`)**
   - Loads `face_recognition_sface_2021dec.onnx` once per app instance via `onnxruntime.InferenceSession(..., providers=["CPUExecutionProvider"])` and verifies `CPUExecutionProvider` is active.
   - Converts `112x112x3` BGR crops to `[0, 255]` `float32` RGB `NCHW` tensors (verified for exact numerical parity against `cv2.FaceRecognizerSF`), validates finite non-zero output, and returns L2-normalized `128-D` vectors without logging raw vectors or face photos.

5. **1:N Cosine Matching & Duplicate Prevention (`backend/app/services/face_matching_service.py`)**
   - Computes bounded cosine similarity in `[-1.0, 1.0]`.
   - Applies three-tier decision classification (`MATCHED`, `UNCERTAIN`, `UNKNOWN`) with `threshold_high` (`0.50`), `threshold_low` (`0.32`), and `margin_min` (`0.05`) ambiguity checks.
   - Enforces 1-to-1 student assignment within multi-face photos: if two faces target the same `student_id`, only the highest-similarity face can be `MATCHED` and subsequent duplicate claims are downgraded to `UNCERTAIN` with `duplicate_conflict=true`.
   - Explicitly flags `is_calibrated_probability: false`.

6. **Temporary Synthetic Test Repository (`backend/app/repositories/test_enrollment_repository.py`)**
   - Restricts entries to `SYNTH-*` identifiers (`INVALID_SYNTHETIC_STUDENT_ID` otherwise).
   - Persists normalized `128-D` embeddings only under gitignored `storage/test_enrollments/synthetic_enrollments.json`; raw face images are never saved.
   - Enforces automatic TTL expiration (`purge_expired`) along with `delete()` and `clear_all()`.
   - Not exposed via any public enrollment endpoint in Phase 3A.

## Pinned Runtime Dependencies (`backend/requirements.txt`)

- Python `3.12.16`
- `fastapi==0.115.12`
- `uvicorn[standard]==0.34.2`
- `pydantic==2.11.4`
- `pydantic-settings==2.9.1`
- `httpx==0.28.1`
- `pytest==8.3.5`
- `python-dotenv==1.1.0`
- `python-multipart==0.0.34`
- `opencv-python==5.1.0.95`
- `onnxruntime==1.32.0`
- `numpy==2.5.5`

## Explicit Phase 3A Limitations & Deferred Work

- **Classroom Group-Photo Tiling:** Not implemented (deferred to Phase 3B). Dense 30–100 face classroom scenes require overlapping scale-aware tiling/NMS fusion.
- **Threshold Calibration:** Current thresholds (`0.50` / `0.32` / `0.05`) are uncalibrated synthetic defaults; empirical calibration on consented classroom datasets is required before production attendance decisions.
- **Production Persistence & Auth:** No Firestore/Firebase integration, no AcademicCore dashboard linkage, and no public `/enroll` API yet (deferred to Phases 4–5).
