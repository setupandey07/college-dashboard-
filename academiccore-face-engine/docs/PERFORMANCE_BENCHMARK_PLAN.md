# Performance Benchmark Plan — AcademicCore Face Engine

> **Phase:** Phase 2 — Benchmark Design (**NOT YET EXECUTED**)  
> **Hardware Baseline:** 16 GB RAM laptop, CPU-first inference (~128 MB reported iGPU, no CUDA)  
> **Notice:** No benchmark numbers are fabricated in this document. All hardware measurements remain **`NOT MEASURED`** until Phase 3 implementation and benchmarking are approved.

---

## 1. Purpose

Define a reproducible, CPU-first benchmark protocol to validate whether the recommended **OpenCV YuNet + SFace (ONNX Runtime CPU)** pipeline meets acceptable latency and memory budgets for real classroom sizes before production integration.

---

## 2. Test Scenarios & Scales

Run each scenario across **3 image resolutions** (`1280x720`, `1920x1080`, `3840x2160` or `4000x3000` classroom photo) and **2 precision modes** (`FP32` vs `INT8` quantized):

| Scenario | Face Count in Frame | Enrolled Gallery Size (`N`) | Detection Mode |
| :--- | :--- | :--- | :--- |
| **Scenario A (Small Seminar / Lab)** | `10` faces | `30` enrolled templates | Single full-frame pass vs Tiled |
| **Scenario B (Standard Section Half)** | `30` faces | `60` enrolled templates | Full-frame + `2x2` overlapping tiles |
| **Scenario C (Full Lecture Section)** | `60` faces | `80` enrolled templates | Full-frame + `2x2` / `3x2` overlapping tiles |
| **Scenario D (Combined / Large Hall)** | `100` faces | `120` enrolled templates | Full-frame + `3x2` / `3x3` overlapping tiles |

---

## 3. Metrics to Measure

Every test run records warm-up excluded (`N=5` repeated runs, reporting median & P95):

| Metric | Measurement Method | Status |
| :--- | :--- | :--- |
| **1. Detection Time (ms)** | Wall-clock time (`time.perf_counter`) for YuNet pass(es) + cross-tile NMS | `NOT MEASURED` |
| **2. Embedding Extraction Time (ms)** | Wall-clock time for 5-point alignment + batched SFace ONNX inference across `M` detected faces | `NOT MEASURED` |
| **3. Matching Time (ms)** | Wall-clock time for template decryption/cache lookup + `M x N` cosine similarity + 1-to-1 assignment | `NOT MEASURED` |
| **4. Total Processing Time (ms)** | End-to-end API request latency from image decode to draft JSON response | `NOT MEASURED` |
| **5. Peak RAM Usage (MB)** | Process RSS peak via `psutil` / `tracemalloc` during `100`-face batch inference | `NOT MEASURED` |
| **6. Face Detection Failures** | Missed faces (False Negatives) + false face boxes (False Positives) categorized by face pixel height (`<24px`, `24-40px`, `>40px`) and occlusion | `NOT MEASURED` |

---

## 4. Target Acceptance Budgets (Design Goals for Phase 3 Validation)

These are **engineering design targets** (not observed measurements) to evaluate pass/fail during Phase 3 testing:

| Workload | Target Total Processing Time | Target Peak Process RAM |
| :--- | :--- | :--- |
| `10` faces | `<= 1.5 s` (target) | `<= 600 MB` (target) |
| `30` faces | `<= 3.0 s` (target) | `<= 800 MB` (target) |
| `60` faces | `<= 5.0 s` (target) | `<= 1.2 GB` (target) |
| `100` faces | `<= 8.0 s` (target) | `<= 1.5 GB` (target) |

---

## 5. Evaluation Data Rules

- Use synthetic multi-face test collages or consented non-production public benchmark images (e.g., WIDER FACE validation subsets for detection counts; synthetic/consented evaluation sets for matching).
- **Never commit raw test face photos, embeddings, or student PII** into Git (`reports/` and `storage/` remain ignored).
- Record final benchmark summaries as Markdown/JSON statistics only (no raw images) under `reports/` during Phase 3+.
