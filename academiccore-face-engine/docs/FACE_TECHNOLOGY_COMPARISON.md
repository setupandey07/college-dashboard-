# Face Technology Comparison — AcademicCore Face Engine

> **Phase:** Phase 2 — Technology Research & Architecture (**NOT YET IMPLEMENTED**)  
> **Target Environment:** Python `3.12.16`, FastAPI, 16 GB RAM CPU-first laptop (~128 MB iGPU, no CUDA)  
> **Use Case:** College classroom group-photo attendance (10 to 100+ faces per image, small/partially visible rear-row faces)

---

## 1. Purpose

This document evaluates candidate face detection, face recognition, and inference runtime technologies across 12 technical, operational, and licensing criteria. Every runtime measurement not yet executed on the target hardware is explicitly marked **`NOT MEASURED`**.

---

## 2. Candidate Evaluation Matrix (12 Criteria)

### A. Core Technical & Hardware Fit

| Criterion | OpenCV (`FaceDetectorYN` YuNet + `FaceRecognizerSF` SFace) | MediaPipe Face Detection (BlazeFace) | InsightFace / ArcFace (`buffalo_s` / `buffalo_l`) | DeepFace (Wrapper Framework) | FaceNet (`facenet-pytorch` MTCNN + InceptionResnetV1) | ONNX Runtime (`onnxruntime` CPU) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Role** | Detector + Recognizer + Alignment | Detector Only | Detector (SCRFD) + Recognizer (ArcFace) | Multi-model Wrapper | Detector (MTCNN) + Recognizer | Inference Runtime Engine |
| **1. Face Detection Accuracy** | **YuNet:** WIDER FACE AP `0.8844` Easy / `0.8656` Med / `0.7503` Hard (FP32) | **BlazeFace:** High on frontal near-range (<2m–5m); weaker on dense far-field crowds | **SCRFD:** High WIDER FACE accuracy (`buffalo_l` uses SCRFD-10GF; `buffalo_s` uses SCRFD-500MF) | Depends on chosen backend (`retinaface`, `yunet`, `mediapipe`, `mtcnn`, `opencv`) | **MTCNN:** Moderate; slower and prone to misses on small/occluded faces | Depends on loaded ONNX detector (e.g., YuNet or SCRFD) |
| **2. Recognition Accuracy** | **SFace:** `~99.42%–99.60%` LFW, `~94.80%` CFP-FP, `~94.90%` AgeDB-30 (128-D) | N/A (detection + 6 keypoints only; no embeddings) | **`buffalo_s`:** `99.70%` LFW, `98.00%` CFP-FP; **`buffalo_l`:** `99.83%` LFW, `99.33%` CFP-FP | Depends on selected model (`ArcFace`, `Facenet512`, `SFace`, `GhostFaceNet`) | `VGGFace2`: `~99.65%` LFW; `CASIA-WebFace`: `~99.05%` LFW (512-D) | Preserves ONNX model accuracy (FP32); minor delta on INT8 quantization |
| **3. Group Photo Performance** | Strong with dynamic input sizing + tiled high-res passes (`setInputSize`) | Limited; tuned for 1–few near-camera faces rather than wide lecture halls | Very strong (`SCRFD` excels at multi-scale group scenes) | Mixed; depends on backend detector & adds wrapper overhead | Weak/Slow; MTCNN multi-stage pyramid slows significantly on dense scenes | Excellent CPU throughput with graph optimization & batched embedding inference |
| **4. Small & Partially Visible Faces** | Good (`0.7503` Hard AP); further improved via overlapping image tiling | Weak beyond ~5 meters or small pixel sizes | Very strong (`SCRFD-10GF` & `ArcFace ResNet-50`) | Only strong if configured with heavy `retinaface` backend | Struggles on <30px or side-profile faces in back rows | Depends on detector + tiled preprocessing |
| **5. CPU Inference Speed** | `NOT MEASURED` (YuNet + SFace designed specifically for real-time CPU) | `NOT MEASURED` (XNNPACK CPU optimized for single/few faces) | `NOT MEASURED` (`buffalo_s` fast on CPU; `buffalo_l` heavier per frame/face) | `NOT MEASURED` (TensorFlow/Keras startup & overhead is heavy) | `NOT MEASURED` (MTCNN CPU pyramid + PyTorch ResNet slower on CPU) | `NOT MEASURED` (Best-in-class CPU execution via `CPUExecutionProvider` & INT8) |
| **6. RAM Consumption** | `NOT MEASURED` (Low; no PyTorch/TF runtime) | `NOT MEASURED` (Low-to-moderate via TFLite/XNNPACK) | `NOT MEASURED` (Moderate; uses `onnxruntime`, `buffalo_l` ~326 MB weights) | `NOT MEASURED` (High; loads TensorFlow/Keras + model weights) | `NOT MEASURED` (High; loads PyTorch runtime + ~107–111 MB weights) | `NOT MEASURED` (Low; lightweight C++ runtime without training frameworks) |
| **7. Python 3.12 Compatibility** | **Full** (`opencv-python` has official `cp312-win_amd64` PyPI wheels) | **Full** (`mediapipe` Tasks API supports Python 3.12 wheels) | **Friction on Windows:** Official `insightface` PyPI lacks `cp312-win_amd64` wheels; requires VS C++ Build Tools or community wheels | **Partial/Careful:** Works on 3.12 but requires compatible TensorFlow + `tf_keras` alignment | **Full** (`facenet-pytorch` works on 3.12, requires heavy `torch` dependency) | **Full** (`onnxruntime >= 1.17.0` provides official Python 3.12 Windows wheels) |
| **8. Model Size** | **YuNet:** `~0.23 MB` FP32 (`~0.10–0.12 MB` INT8)<br>**SFace:** `~38.7 MB` FP32 (`~9.9–10.7 MB` INT8) | `~0.2–2 MB` (`.tflite` short/full range) | **`buffalo_s`:** `~159 MB`<br>**`buffalo_l`:** `~326 MB` | Varies (`~40 MB` to `500+ MB` depending on wrapped weights) + TF runtime | `~107 MB` (`vggface2`) / `~111 MB` (`casia-webface`) + PyTorch runtime | Runtime `~15–40 MB` wheel; supports FP32 & INT8 ONNX models |

---

### B. Integration, Licensing & Maintenance

| Criterion | OpenCV (YuNet + SFace) | MediaPipe (BlazeFace) | InsightFace / ArcFace | DeepFace | FaceNet (`facenet-pytorch`) | ONNX Runtime |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **9. Ease of FastAPI Integration** | **High** (Stateless numpy/OpenCV arrays, lightweight, zero TF/Torch conflict) | **High** (Clean `FaceDetector` Tasks API, but needs a separate recognizer) | **Moderate** (Good once installed, but Windows Py 3.12 install friction + large pack download) | **Moderate-Low** (Heavy cold start, implicit `~/.deepface/weights` auto-downloads) | **Moderate** (Heavy PyTorch dependency inside API container) | **Very High** (`InferenceSession(..., providers=["CPUExecutionProvider"])`, thread-safe) |
| **10. Code / Repo License** | **Apache 2.0** (`opencv-python` & `opencv_zoo`) | **Apache 2.0** | **MIT** (code only) | **MIT** (wrapper code only) | **MIT** (wrapper code only) | **MIT** |
| **11. Pretrained Model Weight Licensing** | **YuNet:** MIT / Apache-2.0 wrapper (`opencv_zoo`); **SFace:** Apache-2.0 wrapper (`opencv_zoo`) *(see `MODEL_LICENSING_AUDIT.md` for training dataset provenance caveats)* | **Apache 2.0** (Google AI Edge / MediaPipe BlazeFace models) | **NON-COMMERCIAL RESEARCH ONLY** for `buffalo_s`, `buffalo_l`, `antelopev2` (commercial license required from InsightFace) | Inherits licenses of wrapped third-party weights (many academic/non-commercial) | **Restrictive / Unclear Commercial Rights:** weights trained on `VGGFace2` / `CASIA-WebFace` (non-commercial/academic datasets) | Runtime only (MIT); model license depends on the loaded `.onnx` file |
| **12. Long-Term Maintenance** | **Very Active** (OpenCV Foundation & OpenCV Zoo) | **Active** (Google AI Edge; note legacy `mp.solutions` replaced by Tasks API) | **Active** (Commercially dual-licensed ecosystem) | **Active** (Community-maintained wrapper) | **Low/Slow** (Legacy port; minimal recent updates) | **Very Active** (Microsoft / Linux Foundation AI) |

---

## 3. Lightweight Alternatives Investigated

| Candidate | Architecture | License Summary | Assessment for AcademicCore |
| :--- | :--- | :--- | :--- |
| **OpenCV YuNet + SFace (ONNX / OpenCV DNN)** | YuNet (`~228 KB`) + SFace MobileFaceNet (`~38.7 MB` FP32 / `~10 MB` INT8) | Repo/Model declarations: MIT / Apache-2.0; dataset provenance noted for institutional vetting | **Top Candidate:** Best balance of CPU efficiency, small footprint, Python 3.12 Windows wheels, and clean ONNX Runtime compatibility. |
| **GhostFaceNet (ONNX)** | GhostNet-based lightweight recognizer | Code: MIT; weights trained on MS-Celeb-1M / WebFace | Good accuracy/FLOP ratio, but pretrained weights inherit academic dataset provenance limits. |
| **EdgeFace (Idiap)** | Hybrid CNN-Transformer (`EdgeNeXt`) | Code: BSD-3-Clause; Official Weights: **CC BY-NC-SA 4.0 (Non-Commercial)** | Disqualified unless trained from scratch on commercial-safe data due to explicit NC weight license. |
| **OpenCV Haar Cascades / LBPH** | Classical Viola-Jones + histogram features | Apache 2.0 | **Rejected:** Unacceptable false-positive rate, weak on lighting/angle changes, and poor recognition accuracy for attendance. |

---

## 4. Summary of Findings for Hardware & Classroom Constraints

1. **CUDA-free CPU Constraint:** PyTorch (`facenet-pytorch`) and TensorFlow (`deepface`) introduce large dependency footprints and high RAM pressure on a 16 GB laptop with no discrete GPU.
2. **Dense Classroom Group Photos (30–100 faces):** MediaPipe BlazeFace is optimized for near-camera faces (<5m), whereas **YuNet** (paired with multi-scale/tiled detection) is trained on WIDER FACE crowd benchmarks (`0.7503` Hard AP) and runs in sub-megabyte memory.
3. **Licensing Clarity:** InsightFace's `buffalo_l` / `buffalo_s` and EdgeFace's official weights explicitly forbid commercial deployment without separate licensing. **ONNX Runtime + OpenCV (YuNet + SFace)** avoids proprietary non-commercial weight locks and compiles cleanly on Windows Python `3.12.16`.
