# Phase 3B Test Report

**Branch:** `feature/academiccore-face-engine`  
**Command:** `.\academiccore-face-engine\backend\.venv\python.exe -m pytest academiccore-face-engine\backend\tests -v`  
**Observed Result:** `39 passed, 1 warning in 5.35s` (0 failed, 0 skipped)

---

## 1. Phase 3B Unit & Integration Test Coverage

### Unit Tests
- `tests/unit/test_tiling_and_suppression.py`:
  - `test_png_header_decompression_bomb_rejected_before_decode` — confirms forged PNG IHDR (`12000x12000` and `7500x7500` > `48 MP`) fails pre-decode header checks (`INVALID_IMAGE_DIMENSIONS` / `IMAGE_PIXELS_TOO_LARGE`).
  - `test_tiling_handles_portrait_and_landscape_and_maps_coordinates` — confirms exact window coverage on portrait/landscape frames, aspect-preserving resize mapping, and tile-to-original coordinate restoration.
  - `test_duplicate_suppression_cases` — tests exact duplicate boxes, partial overlaps, nearby separate faces preserved, and 3-tile boundary sliver suppression.
- `tests/unit/test_quality_and_group_service.py`:
  - `test_face_quality_categories_usable_low_quality_and_unusable` — verifies `USABLE`, `LOW_QUALITY` (blur retained cleanly), and `UNUSABLE` (undersized + degenerate landmarks rejected with reasons).
  - `test_group_photo_service_and_sanitized_visualization` — verifies empty image handling, 6-face grid across 6 overlapping tiles (`total=21`, `unique=6`, `removed=15`), and sanitized debug rendering without PII/embeddings.

### Integration Tests
- `tests/integration/test_group_photo_api.py`:
  - `test_group_photo_analyze_tiled_and_blank_and_no_pii_leaks` — tests `POST /api/v1/group-photo/analyze` on 4-face tiled grid and blank image, confirming `raw_vectors_exposed=false`, `attendance_marked=false`, and zero raw embeddings/paths returned.
  - `test_group_photo_validation_decompression_bomb_and_face_limit` — tests 15000x15000 PNG decompression bomb rejection (`400`), oversized payload (`413`), max faces safety limit (`422`), and no stack-trace leakage.
  - `test_group_photo_concurrent_requests_bounded_semaphore` — executes 4 concurrent async requests under `max_concurrent_group_analyses=2` via `httpx.ASGITransport` and verifies all 4 return `200 OK` without event-loop blocking or semaphore deadlock.

### Phase 3A Regression Suite
All 31 existing Phase 3A unit and integration tests (`test_face_api.py`, `test_health.py`, `test_detection_and_alignment.py`, `test_embedding_and_matching.py`, `test_repository_and_image_io.py`, `test_settings.py`) continued to pass with zero regressions.

---

## 2. Frontend Verification
- `npm --prefix academiccore-face-engine\frontend run lint` (`tsc --noEmit`) — **PASS**
- `npm --prefix academiccore-face-engine\frontend run build` (`tsc -b && vite build`) — **PASS** (`built in 4.95s`)
