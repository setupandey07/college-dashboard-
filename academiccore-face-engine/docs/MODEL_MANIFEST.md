# Model Manifest — AcademicCore Face Engine (Phase 3A)

All model weights listed below are stored locally under gitignored `academiccore-face-engine/face-engine/models/` and are never committed to Git. SHA-256 verification is enabled by default via `VERIFY_MODEL_CHECKSUMS=true`.

| Artifact | Purpose | Upstream Source | File Size (bytes) | SHA-256 Checksum | Verified License | Runtime Engine |
| --- | --- | --- | --- | --- | --- | --- |
| `face_detection_yunet_2026may.onnx` | Face detection & 5-point landmarks | `opencv/opencv_zoo` (`models/face_detection_yunet`, Git LFS) | `229738` | `ebafce4e3c118d6554634be5c27ab333b4c047a9a8c3faf1d7cf93101c22f0f0` | MIT License (`Copyright (c) 2020 Shiqi Yu`) | `cv2.FaceDetectorYN` (OpenCV `5.1.0` CPU) |
| `face_recognition_sface_2021dec.onnx` | 128-D face embedding extraction | `opencv/opencv_zoo` (`models/face_recognition_sface`, Git LFS) | `38696353` | `0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79` | Apache License 2.0 | `onnxruntime` `1.32.0` (`CPUExecutionProvider`) |

## Model Selection Notes

- `face_detection_yunet_2026may.onnx` was selected over `face_detection_yunet_2023mar.onnx` per upstream `opencv/opencv_zoo` documentation because OpenCV `5.1.0` uses a dynamic symbolic input tensor (`[1, 3, height, width]`) compatible with the `2026may` graph.
- `face_recognition_sface_2021dec.onnx` accepts `data: float32[1, 3, 112, 112]` in **RGB** order with pixel values in `[0, 255]` and outputs `fc1: float32[1, 128]`, which the embedding service L2-normalizes.
- Model licenses were verified independently from each `opencv/opencv_zoo` model directory `LICENSE` file (`MIT` for YuNet, `Apache-2.0` for SFace); both permit commercial and institutional self-hosted deployment subject to standard copyright/notice terms.
