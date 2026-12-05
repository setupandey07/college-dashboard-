from __future__ import annotations

import threading
from pathlib import Path

import numpy as np
import onnxruntime as ort
from fastapi import status

from app.core.exceptions import AppError
from app.utils.image_io import verify_model_file

SFACE_EMBEDDING_DIM = 128
SFACE_INPUT_SHAPE = (112, 112, 3)


class FaceEmbeddingService:
    """CPU-only ONNX Runtime embedding service using OpenCV Zoo SFace (128-D)."""

    def __init__(
        self,
        model_path: str | Path,
        expected_sha256: str | None = None,
        verify_checksum: bool = True,
        execution_provider: str = "CPUExecutionProvider",
        embedding_dim: int = SFACE_EMBEDDING_DIM,
    ) -> None:
        self._model_path = Path(model_path)
        self._expected_sha256 = expected_sha256
        self._verify_checksum = verify_checksum
        self._execution_provider = execution_provider
        self._embedding_dim = embedding_dim
        self._lock = threading.Lock()
        self._session: ort.InferenceSession | None = None
        self._input_name: str = ""
        self._output_name: str = ""

    def _ensure_session_loaded(self) -> ort.InferenceSession:
        """Verify SFace ONNX model integrity and initialize singleton CPU InferenceSession."""
        if self._session is not None:
            return self._session

        verified_path = verify_model_file(
            self._model_path,
            expected_sha256=self._expected_sha256,
            verify_checksum=self._verify_checksum,
        )

        try:
            sess_options = ort.SessionOptions()
            sess_options.log_severity_level = 3
            session = ort.InferenceSession(
                str(verified_path),
                sess_options=sess_options,
                providers=[self._execution_provider],
            )
        except Exception as exc:  # noqa: BLE001
            raise AppError(
                "Failed to initialize ONNX Runtime session for SFace embeddings.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="EMBEDDING_MODEL_INIT_FAILED",
            ) from exc

        active_providers = session.get_providers()
        if self._execution_provider not in active_providers:
            raise AppError(
                f"Required ONNX execution provider '{self._execution_provider}' is not active.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="EXECUTION_PROVIDER_UNAVAILABLE",
            )

        inputs = session.get_inputs()
        outputs = session.get_outputs()
        if not inputs or not outputs:
            raise AppError(
                "SFace ONNX model metadata is incomplete.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="INVALID_MODEL_FILE",
            )

        self._input_name = inputs[0].name
        self._output_name = outputs[0].name
        self._session = session
        return self._session

    def initialize(self) -> None:
        """Pre-load the ONNX Runtime session during application startup."""
        with self._lock:
            self._ensure_session_loaded()

    @property
    def is_loaded(self) -> bool:
        """Return whether the SFace ONNX Runtime session is loaded."""
        return self._session is not None

    @property
    def active_providers(self) -> list[str]:
        """Return active ONNX Runtime providers if loaded, otherwise empty list."""
        if self._session is None:
            return []
        return list(self._session.get_providers())

    @staticmethod
    def preprocess_aligned_face(aligned_bgr: np.ndarray) -> np.ndarray:
        """Validate 112x112x3 uint8 BGR crop and convert to RGB float32 NCHW tensor in [0, 255]."""
        if (
            not isinstance(aligned_bgr, np.ndarray)
            or aligned_bgr.shape != SFACE_INPUT_SHAPE
            or aligned_bgr.dtype != np.uint8
        ):
            raise AppError(
                "SFace embedding extraction requires an aligned 112x112x3 uint8 BGR image.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INVALID_ALIGNED_FACE",
            )

        # OpenCV SFace expects RGB float32 values in [0, 255] with NCHW layout (verified against cv2.FaceRecognizerSF).
        rgb = aligned_bgr[:, :, ::-1]
        chw = np.transpose(rgb, (2, 0, 1))
        nchw = np.expand_dims(chw, axis=0).astype(np.float32, copy=False)
        return np.ascontiguousarray(nchw)

    def extract_embedding(self, aligned_bgr: np.ndarray) -> np.ndarray:
        """Compute deterministic L2-normalized 128-D SFace embedding without logging raw vector data."""
        input_tensor = self.preprocess_aligned_face(aligned_bgr)

        with self._lock:
            session = self._ensure_session_loaded()
            outputs = session.run([self._output_name], {self._input_name: input_tensor})

        raw_vector = np.asarray(outputs[0], dtype=np.float32).reshape(-1)
        if raw_vector.shape != (self._embedding_dim,) or not np.all(np.isfinite(raw_vector)):
            raise AppError(
                "Face embedding model produced an invalid vector.",
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                error_code="INVALID_EMBEDDING",
            )

        norm = float(np.linalg.norm(raw_vector))
        if not np.isfinite(norm) or norm <= 1e-8:
            raise AppError(
                "Face embedding vector norm is degenerate.",
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                error_code="INVALID_EMBEDDING",
            )

        normalized = (raw_vector / norm).astype(np.float32, copy=False)
        return normalized
