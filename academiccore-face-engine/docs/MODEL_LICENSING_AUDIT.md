# Model Licensing & Provenance Audit — AcademicCore Face Engine

> **Phase:** Phase 2 — Legal & Compliance Research (**NOT YET IMPLEMENTED**)  
> **Scope:** Separates **library/repository code licenses** from **pretrained model weight licenses** and **upstream training dataset provenance**.

---

## 1. Core Audit Principle

An `MIT` or `Apache-2.0` badge on a GitHub repository **does not automatically grant unrestricted commercial rights to pretrained `.onnx`, `.pt`, or `.h5` weights** bundled or downloaded by that repository. Each layer must be audited independently:

1. **Software Library / Inference Engine License** (Python packages & runtime code)
2. **Pretrained Model Weight License** (exact terms attached to the released weight file)
3. **Training Dataset Provenance** (academic vs. commercial dataset terms, e.g., MS-Celeb-1M, VGGFace2, CASIA-WebFace, WIDER FACE)

---

## 2. Candidate-by-Candidate Licensing Audit

| Technology / Artifact | Code License | Pretrained Weights License | Training Dataset Provenance | Commercial / Institutional Deployment Risk |
| :--- | :--- | :--- | :--- | :--- |
| **ONNX Runtime (`onnxruntime`)** | **MIT** | N/A (runtime engine only) | N/A | **Low Risk** — Fully permissive MIT license. |
| **OpenCV (`opencv-python`)** | **Apache 2.0** | N/A (library only) | N/A | **Low Risk** — Permissive Apache 2.0 license. |
| **OpenCV Zoo — YuNet** (`face_detection_yunet_2023mar.onnx`) | **Apache 2.0** (`opencv_zoo`) / **MIT** (`libfacedetection.train`) | Released in `opencv_zoo` under Apache 2.0 / MIT model card | Trained on **WIDER FACE** (academic benchmark dataset; WIDER FACE website specifies research/non-commercial dataset terms) | **Low-to-Moderate** — Permissive weight release in OpenCV Zoo; institutional legal review should note WIDER FACE training provenance if redistributed as a commercial SaaS. |
| **OpenCV Zoo — SFace** (`face_recognition_sface_2021dec.onnx`) | **Apache 2.0** (`opencv_zoo`) | Declared **Apache 2.0** in OpenCV Zoo (`face_recognition_sface`) | Original SFace research (`zhongyy/SFace`) trained on academic datasets (e.g., CASIA-WebFace / MS-Celeb-1M) | **Low-to-Moderate** — Explicitly declared Apache 2.0 in `opencv_zoo`, unlike InsightFace's explicit NC restriction; verify institutional policy regarding upstream academic dataset provenance. |
| **MediaPipe Face Detection (`BlazeFace`)** | **Apache 2.0** | **Apache 2.0** (Google AI Edge distributed `.tflite` models) | Internal / curated datasets by Google | **Low Risk** — Both code and distributed TFLite models are Apache 2.0. |
| **InsightFace (`buffalo_s`, `buffalo_l`, `antelopev2`)** | **MIT** (code only) | **NON-COMMERCIAL RESEARCH ONLY** | WebFace600K / MS1MV2 / Glint360K | **HIGH RISK (Blocked for Commercial Use)** — Explicit restriction by InsightFace AI Technology Limited; requires purchasing a Commercial Model License. |
| **EdgeFace (Idiap)** | **BSD-3-Clause** (code only) | **CC BY-NC-SA 4.0** (Non-Commercial) | WebFace / academic face datasets | **HIGH RISK (Blocked for Commercial Use)** — CC BY-NC-SA 4.0 explicitly prohibits commercial use (including derived ONNX exports). |
| **FaceNet (`facenet-pytorch`)** | **MIT** (port code only) | Ported checkpoints (`vggface2`, `casia-webface`) | **VGGFace2** & **CASIA-WebFace** (non-commercial / academic research datasets) | **Moderate-to-High Risk** — Wrapper is MIT, but original checkpoints inherit non-commercial dataset provenance. |
| **DeepFace (`serengil/deepface`)** | **MIT** (wrapper code only) | Mixed per model (`ArcFace`, `VGG-Face`, `Facenet512`, `SFace`, etc.) | Mixed (`VGGFace2`, `MS-Celeb-1M`, `WebFace`) | **Variable Risk** — Must audit each selected backend model individually; wrapper MIT license does not override weight restrictions. |

---

## 3. Compliance Decisions for AcademicCore

1. **Reject Non-Commercial Model Packs by Default:** Do **not** bundle or auto-download `insightface` (`buffalo_l`, `buffalo_s`, `antelopev2`) or `EdgeFace` Idiap weights for production deployment unless AcademicCore obtains an explicit commercial license.
2. **Adopt Permissively Licensed Runtime & Zoo Models:**
   - **ONNX Runtime** (`MIT`)
   - **OpenCV** (`Apache 2.0`)
   - **OpenCV Zoo YuNet + SFace** (`MIT` / `Apache 2.0` declarations) — verify checksums (`SHA-256`) of exact approved model files during Phase 3 setup and keep model binaries excluded from Git via `.gitignore`.
3. **Institutional Review Note:** Before deploying in a multi-tenant commercial product (beyond internal academic/college evaluation), legal/institutional review should sign off on dataset provenance for SFace/YuNet or substitute weights trained exclusively on commercially cleared datasets.
4. **No Automatic Runtime Downloads in Production:** Approved `.onnx` files must be verified locally via SHA-256 hash rather than blindly pulled from external mirrors at runtime.
