# Phase 3C — Recognition Reliability & Calibration Audit

**Evaluation Status:** **BLOCKED ON REAL DATASET — NO PRODUCTION READINESS CLAIM PERMITTED**

---

## 1. Empirical Recognition Metrics (Consented Classroom & Biometric Benchmarks)

| Metric / Scenario | Measured Value | Status & Basis |
| --- | --- | --- |
| Correct student identification rate (True Acceptance Rate) | **NOT MEASURED** | Zero consented real student enrollment + classroom test pairs on disk |
| Incorrect identity assignment rate (False Identification) | **NOT MEASURED** | Requires real consented cohort & distractors |
| Unknown identity rejection (`UNKNOWN` rate on non-enrolled faces) | **NOT MEASURED** | Requires open-set un-enrolled human subjects |
| False Acceptance Rate (`FAR`) | **NOT MEASURED** | Requires real impostor cosine pairs (`>1,000+` pairs recommended) |
| False Rejection Rate (`FRR`) | **NOT MEASURED** | Requires real genuine cross-session pairs |
| `TAR` at `FAR = 0.01 / 0.001` & ROC / DET curves | **NOT MEASURED** | Cannot be generated ethically without real human biometric dataset |
| Recognition accuracy across `USABLE` vs `LOW_QUALITY` vs `UNUSABLE` tiers | **NOT MEASURED** | Quality tiers verified mechanically on synthetic blur/lighting/size only |
| Similar-looking / twin identity separation | **NOT MEASURED** | Requires human lookalike pairs |

---

## 2. Software Pipeline Verification (Verified Mechanics vs. Unverified Accuracy)

While biometric recognition accuracy is **NOT MEASURED**, code review and unit/integration tests verify that the matching state machine implements the required safety invariants:
1. **128-D L2-Normalized SFace Output:** Verified deterministic on `CPUExecutionProvider` (`norm ≈ 1.0`, finite check).
2. **Cosine Similarity & Probability Disclaimer:** `cosine_similarity` outputs bounded scalar in `[-1.0, 1.0]`; API schemas set `is_calibrated_probability = False` on every response.
3. **Three-Tier Decision Routing (`MATCHED`, `UNCERTAIN`, `UNKNOWN`):**
   - Verified via unit tests (`test_embedding_and_matching.py`) including the Phase 3A audit fix ensuring `top_k=1` still enforces `margin_min`.
   - `UNUSABLE` quality faces skip SFace extraction and route safely to `UNKNOWN` with explicit explanation while remaining visible to reviewers.
4. **1-to-1 Duplicate Identity Prevention:** Verified via unit and multi-face group tests that no single `student_id` can be `MATCHED` to two faces in the same photograph (`duplicate_conflict = True`).
5. **No Auto-Attendance Side Effects:** `POST /api/v1/group-photo/analyze` returns `attendance_marked: false` and writes zero attendance records.

---

## 3. Threshold Calibration Risks

- The current `settings.py` defaults (`match_threshold_high=0.50`, `match_threshold_low=0.32`, `match_margin_min=0.05`) are **initial placeholder heuristics**, NOT calibrated against classroom lighting, camera compression, or SFace's cosine distribution for Indian/diverse college cohorts.
- Note that OpenCV's reference SFace documentation cites typical frontal verification cosine thresholds around `~0.363` on curated studio benchmarks (LFW)—meaning `0.50` may prove either conservative (`higher FRR` under classroom lighting) or overly permissive depending on gallery size `N` (as `N` grows from `10` to `100`, false-match probability per image increases roughly `1 - (1 - FAR)^N`!).
- Therefore, uncalibrated deployment into AcademicCore attendance is **strictly prohibited** until calibration executes per `PHASE_3C_EVALUATION_PROTOCOL.md`.
