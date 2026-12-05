# Phase 3C — Evaluation & Dataset Collection Protocol

## 1. Current Dataset Inventory & Readiness Check

Direct inspection of `academiccore-face-engine/storage/`, `academiccore-face-engine/face-engine/`, and `academiccore-face-engine/backend/tests/` confirmed:
- **Consented Classroom Photographs:** **0 images** (not present in workspace).
- **Public Face Benchmarks (e.g., WIDER FACE / LFW / CFP-FP):** **0 images** bundled locally.
- **Synthetic Test Fixtures (`tests/fixtures/synthetic_faces.py`):** Programmatic geometric OpenCV figures only (`make_synthetic_face_a`, `make_synthetic_face_b`, `make_synthetic_group_grid`).

### Strict Dataset Taxonomy
| Dataset Class | Present Locally | Permitted Use | Prohibited Use |
| --- | --- | --- | --- |
| **Synthetic Geometric** | Yes (in-memory generators) | Unit tests, API contract checks, tiling geometry, duplicate suppression, CPU memory/latency throughput benchmarks | Claiming real-world detection recall, recognition accuracy, FAR, or FRR |
| **Public Benchmarks** | No | External model regression sanity checks (if license permits evaluation use) | Representing exact college classroom camera/lighting conditions alone |
| **Consented Institutional / Pilot Private** | **No** | Empirical calibration, classroom detection recall/precision, TAR/FAR/FRR evaluation prior to Phase 4/5 | Collection/storage without written institutional approval and student opt-in/consent |

---

## 2. Consented Classroom Dataset Collection Protocol

Before threshold calibration or Phase 4/5 deployment, collect an institutional evaluation dataset under documented approval:

### A. Consent & Governance Prerequisites
1. Institutional review / Data Protection & Ethics sign-off.
2. Explicit opt-in consent forms covering biometric template evaluation, retention deadline, and withdrawal/deletion procedure (no covert classroom capture).
3. Non-participating students blurred/excluded prior to ground-truth annotation, OR staged volunteer pilot classroom sessions where 100% of attendees signed consent forms.

### B. Required Acquisition Diversity
Collect across >= 3 lighting conditions, >= 2 classrooms/cameras, and realistic group sizes (`10`, `30`, `60`, `100` seats):
- **Spatial Row Stratification:** Front row (`>= 80 px` inter-eye / `> 90 px` bbox), middle row (`40–90 px`), back row (`20–40 px`).
- **Real Challenge Conditions:** Partial occlusion (spectacles, masks/hands/heads in front), yaw/pitch head turns (`±15°..45°`), back-lit windows, fluorescent flicker, mild motion blur, and tightly packed seats.
- **Enrollment Isolation (Preventing Data Leakage):**
  1. **Enrollment Gallery Set:** Clean frontal reference photo(s) per consented volunteer.
  2. **Open-Set Distractors (`Unknown` Cohort):** Additional consented volunteers intentionally *omitted* from the gallery (~20–30% of classroom faces) to measure real False Acceptance Rate (`FAR`).
  3. **Disjoint Calibration vs. Final Holdout Split:** Never pick `match_threshold_high`, `match_threshold_low`, `match_margin_min`, or `detection_score_threshold` on the same classroom images used to report final pass/fail validation numbers. Split classroom sessions/subjects cleanly (`Calibration Split` -> tune thresholds once -> `Locked Holdout Split` -> report final metrics once).

### C. Small-Dataset Statistical Limitations
With small volunteer cohorts (e.g., 30–60 identities), `FAR = 0.001` (`1 in 1,000` impostor trials) has wide confidence intervals; compute binomial Clopper-Pearson or bootstrap 95% confidence intervals alongside every reported rate, and do not claim campus-wide statistical certainty from a single room sample.

---

## 3. Threshold Calibration Methodology

Current defaults in `backend/app/config/settings.py`:
- `detection_score_threshold = 0.60` (`nms_threshold = 0.30`, `tiled_dedup_iou_threshold = 0.45`)
- `match_threshold_high = 0.50` (`MATCHED`)
- `match_threshold_low = 0.32` (`UNCERTAIN` review band `[0.32, 0.50)`)
- `match_margin_min = 0.05` (minimum Top-1 minus Top-2 cosine gap)

> **Critical Constraint:** Raw cosine similarity is bounded in `[-1.0, 1.0]` (`is_calibrated_probability = false`). It MUST NOT be displayed or interpreted as a percentage probability.

**Calibration Procedure (Once Consented Calibration Split Exists):**
1. Sweep `detection_score_threshold` and tiling scale (`max_image_side`, `tile_width/height`) on Calibration Split to balance back-row recall against false positives and latency budget.
2. Compute genuine cosine score distribution (`N_same`) and impostor cosine score distribution (`N_diff`) strictly using aligned crops passing `USABLE` / `LOW_QUALITY`.
3. Select `match_threshold_high` at target operational `FAR <= 0.001` (or strict institutional max false-present tolerance) on the Calibration Split—never by maximizing accuracy on the Holdout Split.
4. Select `match_margin_min` by analyzing Top-1 vs Top-2 gap errors on lookalike/sibling or multi-face confusion pairs.
5. Set `match_threshold_low` so borderline genuine faces enter `UNCERTAIN` for faculty human-in-the-loop review rather than auto-marking presence.
