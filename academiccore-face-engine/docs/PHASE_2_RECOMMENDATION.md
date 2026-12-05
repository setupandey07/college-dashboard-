# Phase 2 Recommendation — AcademicCore Face Recognition Attendance Engine

> **Phase:** Phase 2 — Architecture Decision Record (**READY FOR REVIEW**)  
> **Implementation Status:** No ML packages installed, no model weights downloaded, and no recognition code implemented yet.

---

## 1. Recommended Architecture

**Selected Stack:**
- **Face Detection & 5-Point Landmarks:** **OpenCV YuNet** (`face_detection_yunet_2023mar.onnx` via `cv2.FaceDetectorYN` / ONNX Runtime) with **overlapping multi-scale tiling + NMS** for dense classroom photos.
- **Face Alignment:** **5-Point Similarity/Affine Alignment** (`112x112` canonical crop).
- **Face Embedding Extraction:** **OpenCV Zoo SFace** (`face_recognition_sface_2021dec.onnx`, 128-D L2-normalized embeddings) executed via **ONNX Runtime (`CPUExecutionProvider`)** with mini-batch inference (and optional `INT8` evaluation in Phase 3).
- **Matching & Calibration Layer:** Course/section-scoped **1-to-1 bipartite cosine matching**, **empirical score calibration** (Platt/Isotonic calibration on validation pairs), **3-zone classification** (`Matched`, `Uncertain / Needs Review`, `Unknown`), and **mandatory Faculty Review UI** before committing attendance to AcademicCore.

---

## 2. Justification of Decision

1. **CPU-First 16 GB RAM Hardware Fit (No CUDA Required):**
   - Total model weight size is **~39 MB FP32** (~10–11 MB if INT8 quantized), avoiding the 326 MB+ packs of `buffalo_l` or the heavy RAM overhead of TensorFlow (`DeepFace`) and PyTorch (`facenet-pytorch`).
   - ONNX Runtime's `CPUExecutionProvider` runs optimized C++ kernels on standard x86_64 CPUs without requiring a discrete GPU.
2. **Python `3.12.16` Windows Compatibility:**
   - Both `opencv-python` and `onnxruntime` ship official prebuilt `cp312-win_amd64` wheels on PyPI, avoiding `insightface`'s Windows Python 3.12 C++ Build Tools compilation failures.
3. **Commercial & Institutional Licensing Hygiene:**
   - InsightFace's default pretrained models (`buffalo_l`, `buffalo_s`, `antelopev2`) and EdgeFace's Idiap weights explicitly prohibit commercial use without a separate commercial license.
   - ONNX Runtime (`MIT`), OpenCV (`Apache 2.0`), and OpenCV Zoo YuNet/SFace (`MIT` / `Apache 2.0` declarations) avoid explicit NC model locks (while noting upstream academic dataset provenance in `MODEL_LICENSING_AUDIT.md` for institutional sign-off).
4. **Classroom Group-Photo Accuracy:**
   - MediaPipe BlazeFace is tuned for near-range (<5m) faces and struggles on rear-row classroom faces. YuNet achieves `0.8844 / 0.8656 / 0.7503` AP on WIDER FACE (Easy/Med/Hard) and pairs cleanly with high-resolution overlapping tiles for 30–100+ student classrooms.
5. **Privacy & Academic Integrity by Design:**
   - Scoped `1:N` matching against only the active section's roster reduces false positives and keeps matching sub-millisecond.
   - Uncertain/ambiguous faces are never auto-marked present, duplicate matches are blocked by 1-to-1 assignment, templates are encrypted with AES-256-GCM at rest, and faculty retain final approval + manual attendance fallback.

---

## 3. Candidates Not Selected (and Why)

- **InsightFace (`buffalo_l` / `buffalo_s`):** Strongest raw accuracy (`99.70%–99.83%` LFW), but **explicitly non-commercial** pretrained weights and Windows Python 3.12 wheel build friction disqualify it as the default choice.
- **DeepFace:** Pulls heavy TensorFlow/Keras runtime and mixed third-party model licenses.
- **FaceNet (`facenet-pytorch`):** Pulls heavy PyTorch runtime, slower MTCNN detector on dense crowds, and VGGFace2/CASIA-WebFace provenance limits.
- **MediaPipe Face Detection:** Great for single-user webcam checks, insufficient for wide multi-row classroom photos and provides no recognition embeddings.

---

## 4. Next Step (Pending Explicit Approval)

When you approve **Phase 3 (Prototype & Benchmark Implementation)**:
1. Pin and SHA-256 verify the approved `.onnx` files inside `face-engine/models/` (gitignored).
2. Install only lean CPU dependencies (`opencv-python-headless`, `onnxruntime`, `numpy`, `cryptography`) inside `academiccore-face-engine/backend/.venv`.
3. Implement the detection/alignment/embedding/matching pipeline and run the **10 / 30 / 60 / 100 face** benchmark suite from `PERFORMANCE_BENCHMARK_PLAN.md` to capture real hardware measurements.
