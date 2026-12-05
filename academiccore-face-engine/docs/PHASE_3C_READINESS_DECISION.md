# Phase 3C — Final Readiness Decision Report

**Date:** 2026-12-03  
**Module:** `academiccore-face-engine/` on branch `feature/academiccore-face-engine`  
**Audit Recommendation:** **CONDITIONALLY READY FOR CONTROLLED PHASE 4 ENGINEERING (NO-GO FOR LIVE STUDENT DEPLOYMENT OR REAL ATTENDANCE MARKING)**

---

## 1. Evidence Summary

| Criterion | Evidence Verified | Status |
| --- | --- | --- |
| **Core CV Architecture & Isolation** | Modular YuNet + 5-point alignment + SFace (`CPUExecutionProvider`) + overlapping tiling + IoU/seam suppression + quality heuristics; zero root AcademicCore modifications. | **PASS** |
| **Engineering Reliability & Resource Bounds** | Threadpool execution outside asyncio loop, pre-decode decompression-bomb check, in-memory decoding, bounded concurrency semaphore, peak RSS `~174–430 MB` across `1–100` synthetic faces. | **PASS** |
| **Automated Test & Build Health** | Full backend suite passes (`39 passed`); frontend `tsc --noEmit` & `vite build` pass; health & endpoints verified. | **PASS** |
| **Real-World Classroom Detection Validation** | Front/mid/back-row recall, occlusion, lighting, motion blur on consented real photographs. | **NOT MEASURED (BLOCKER)** |
| **Biometric Recognition & Threshold Calibration** | Genuine/impostor distributions, `FAR`, `FRR`, `TAR@FAR`, ROC/DET curves on consented multi-session identities. | **NOT MEASURED (BLOCKER)** |
| **Production Security Controls** | Endpoint auth (Firebase/JWT + course RBAC), encrypted persistent template store, student consent & erasure ledger. | **NOT IMPLEMENTED (BLOCKER BEFORE LIVE DATA)** |

---

## 2. Explicit Gate Conditions Before Live Production Enrollment or Attendance

1. **Condition 1 — Auth, Consent, and Storage Security:** Implement verified faculty/admin authentication, course-scoped RBAC, encrypted template persistence, and explicit student opt-in/revocation/deletion workflows before storing any non-synthetic student biometric data.
2. **Condition 2 — Consented Pilot Calibration:** Collect an authorized pilot dataset per `docs/PHASE_3C_EVALUATION_PROTOCOL.md` with disjoint calibration/holdout identities, establish `FAR`/`FRR` operating points and CI bounds, and verify row-stratified detection recall.
3. **Condition 3 — Human-in-the-Loop Policy:** Even post-calibration, `MATCHED`, `UNCERTAIN`, and `UNKNOWN` outputs must remain **reviewable draft suggestions** requiring explicit faculty confirmation (`attendance_marked` remains manual/faculty-confirmed).

---

## 3. Recommended Next Step Authorization

Phase 3C validation audit is complete without modifying root AcademicCore files or staging commits. Await explicit user decision on whether to proceed to **Phase 4 (Controlled Architecture: Auth/RBAC, Encrypted Enrollment Schema, Consent/Deletion Contract, and Pilot Calibration Runner — still isolated from live Firestore attendance)**.
