# Phase 3B — Classroom Group Photo Pipeline

## Overview

Phase 3B extends the isolated `academiccore-face-engine` backend on branch `feature/academiccore-face-engine` with an in-memory multi-face group-photo processing pipeline, overlapping tiling, cross-tile duplicate suppression, measurable face quality assessment, bounded CPU concurrency, and audit hardening. No production student rosters, Firestore writes, or automatic attendance submission exist in Phase 3B.

## Modular Processing Stages

1. **Hardened In-Memory Upload & Decoding (`backend/app/utils/image_io.py`)**
   - Enforces streamed size limits (`group_max_upload_size_bytes`, default 20 MB), allowed extensions/MIME types (`.jpg`, `.jpeg`, `.png`, `.webp`), and binary magic bytes.
   - Parses image header dimensions (`PNG IHDR`, `JPEG SOF`, `WEBP VP8/VP8L/VP8X`) *before* `cv2.imdecode` to block decompression bombs (`INVALID_IMAGE_DIMENSIONS`, `IMAGE_PIXELS_TOO_LARGE` above `48_000_000` px).
   - Decodes purely in memory (`decode_image_bytes` offloaded via `run_in_threadpool`); raw classroom photographs never touch disk.

2. **Configurable Overlapping Tiling (`backend/app/services/image_tiling_service.py`)**
   - Supports optional longest-side resize (`tile_max_image_side`, default `None`) preserving `(scale_x, scale_y)` for original coordinate restoration, or zero-copy full-resolution views when unresized.
   - Slices the working canvas into zero-copy numpy views (`tile_width=640`, `tile_height=640`, `overlap_ratio=0.25`, `stride = round(tile * (1 - overlap))`), shifting the final column/row window cleanly to align with right/bottom edges so boundary faces are never truncated into thin edge slivers.
   - **Resolution vs. Time Trade-Off:** Disabling downscaling preserves small distant faces at the cost of more tiles and higher CPU latency (`493 ms` full `1800x1800` vs `774 ms` across `16` tiles at `640x640` with `25%` overlap); enabling `max_image_side` reduces tile count monotonically while shrinking apparent pixel size of distant faces.

3. **YuNet Multi-Tile Detection & Coordinate Mapping (`backend/app/services/face_detection_service.py`, `backend/app/services/group_photo_service.py`)**
   - Reuses the singleton thread-safe `FaceDetectionService` (`face_detection_yunet_2026may.onnx`) across all tiles without reloading the model.
   - Maps tile-local bounding boxes and 5-point landmarks back to original photograph coordinates and records tile provenance (`primary_tile_id`, interior seam clipping flag).

4. **Cross-Tile Duplicate Suppression (`backend/app/services/duplicate_suppression_service.py`)**
   - Operates strictly in original photograph coordinates.
   - Suppresses overlapping detections across adjacent/diagonal tiles using configurable `iou_threshold` (`0.45`) plus a seam-sliver containment guard (`containment >= 0.75` only when at least one box was clipped at an interior tile seam).
   - Prefers non-clipped higher-confidence detections while keeping adjacent separate faces intact.

5. **Measurable Face Quality Assessment (`backend/app/services/face_quality_service.py`)**
   - Evaluates `bbox_width`, `bbox_height`, `min_side_px`, Laplacian sharpness variance (`blur_score`), grayscale `brightness_mean`, 5-point landmark geometric validity, crop bounds (`crop_within_bounds`), and `112x112` affine alignment success.
   - Categorizes every face into `USABLE`, `LOW_QUALITY` (preserved and flagged with explicit heuristic reasons), or `UNUSABLE` (retained in response with rejection reasons; SFace extraction skipped).
   - Explicitly flags `guarantees_recognition_accuracy: false`.

6. **Batch SFace Embedding & 1:N Cosine Matching (`backend/app/services/face_embedding_service.py`, `backend/app/services/face_matching_service.py`)**
   - Generates L2-normalized `128-D` embeddings on `CPUExecutionProvider` for `USABLE` and `LOW_QUALITY` faces.
   - Matches across the temporary `SYNTH-*` test roster in a single batch (`MATCHED`, `UNCERTAIN`, `UNKNOWN`), enforcing 1-to-1 duplicate identity prevention (`duplicate_conflict`) and `is_calibrated_probability: false`.

7. **API & Concurrency Protection (`backend/app/api/v1/endpoints/group_photo.py`)**
   - Exposes `POST /api/v1/group-photo/analyze` offloaded to `run_in_threadpool` (never blocking the asyncio event loop).
   - Guards concurrent heavy CPU/RAM workloads using `asyncio.Semaphore(max_concurrent_group_analyses)` (default `2`) and `group_analysis_max_faces` (`250`).
   - Returns `attendance_marked: false` and `raw_vectors_exposed: false`.

8. **Development Visual Debugger (`backend/app/utils/visualization.py`)**
   - Provides `render_group_analysis_debug_image` rendering color-coded boxes, face indices, quality flags, and match categories only—never raw embeddings, student IDs, or personal names.
