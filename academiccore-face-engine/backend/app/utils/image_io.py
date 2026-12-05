from __future__ import annotations

import hashlib
import struct
from pathlib import Path

import cv2
import numpy as np
from fastapi import UploadFile, status
from fastapi.concurrency import run_in_threadpool

from app.core.exceptions import AppError

ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
ALLOWED_IMAGE_MIME_TYPES = {"image/jpeg", "image/jpg", "image/png", "image/webp"}
MIN_IMAGE_DIMENSION = 16
MAX_IMAGE_DIMENSION = 8192
DEFAULT_MAX_IMAGE_PIXELS = 48_000_000


def compute_file_sha256(file_path: Path) -> str:
    """Compute SHA-256 hex digest of a file on disk."""
    digest = hashlib.sha256()
    with file_path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_model_file(
    model_path: str | Path,
    expected_sha256: str | None = None,
    verify_checksum: bool = True,
) -> Path:
    """Validate that an ONNX model file exists, is non-empty, and matches SHA-256 if configured."""
    path = Path(model_path)
    if not path.exists() or not path.is_file():
        raise AppError(
            "Required face engine model file is missing.",
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            error_code="MODEL_NOT_FOUND",
        )

    if path.stat().st_size < 1024:
        raise AppError(
            "Face engine model file is invalid or truncated.",
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            error_code="INVALID_MODEL_FILE",
        )

    if verify_checksum and expected_sha256:
        actual = compute_file_sha256(path).lower()
        if actual != expected_sha256.strip().lower():
            raise AppError(
                "Face engine model checksum verification failed.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="INVALID_MODEL_FILE",
            )

    return path


def has_valid_image_magic_bytes(data: bytes) -> bool:
    """Verify binary magic bytes for JPEG, PNG, or WEBP."""
    if len(data) < 12:
        return False
    is_jpeg = data[:3] == b"\xff\xd8\xff"
    is_png = data[:8] == b"\x89PNG\r\n\x1a\n"
    is_webp = data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    return is_jpeg or is_png or is_webp


def _extract_png_dimensions(data: bytes) -> tuple[int, int] | None:
    if len(data) >= 24 and data[:8] == b"\x89PNG\r\n\x1a\n" and data[12:16] == b"IHDR":
        width, height = struct.unpack(">II", data[16:24])
        return int(width), int(height)
    return None


def _extract_jpeg_dimensions(data: bytes) -> tuple[int, int] | None:
    if len(data) < 4 or data[:2] != b"\xff\xd8":
        return None
    idx = 2
    length = len(data)
    sof_markers = {
        0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7,
        0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF,
    }
    while idx + 3 < length:
        if data[idx] != 0xFF:
            idx += 1
            continue
        while idx < length and data[idx] == 0xFF:
            idx += 1
        if idx >= length:
            break
        marker = data[idx]
        idx += 1
        if marker in (0xD8, 0xD9, 0x01) or (0xD0 <= marker <= 0xD7):
            continue
        if idx + 2 > length:
            break
        seg_len = struct.unpack(">H", data[idx : idx + 2])[0]
        if seg_len < 2 or idx + seg_len > length:
            break
        if marker in sof_markers and seg_len >= 7:
            height, width = struct.unpack(">HH", data[idx + 3 : idx + 7])
            return int(width), int(height)
        idx += seg_len
    return None


def _extract_webp_dimensions(data: bytes) -> tuple[int, int] | None:
    if len(data) < 30 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        return None
    chunk_type = data[12:16]
    if chunk_type == b"VP8X" and len(data) >= 30:
        width = 1 + int.from_bytes(data[24:27], "little")
        height = 1 + int.from_bytes(data[27:30], "little")
        return width, height
    if chunk_type == b"VP8L" and len(data) >= 25 and data[20] == 0x2F:
        bits = int.from_bytes(data[21:25], "little")
        width = (bits & 0x3FFF) + 1
        height = ((bits >> 14) & 0x3FFF) + 1
        return width, height
    if chunk_type == b"VP8 " and len(data) >= 30 and data[23:26] == b"\x9d\x01\x2a":
        width = int.from_bytes(data[26:28], "little") & 0x3FFF
        height = int.from_bytes(data[28:30], "little") & 0x3FFF
        return width, height
    return None


def inspect_image_header_dimensions(data: bytes) -> tuple[int, int] | None:
    """Inspect encoded image header dimensions before allocating full decoded pixel buffers."""
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return _extract_png_dimensions(data)
    if data[:3] == b"\xff\xd8\xff":
        return _extract_jpeg_dimensions(data)
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return _extract_webp_dimensions(data)
    return None


def _validate_dimensions(
    width: int,
    height: int,
    *,
    min_dimension: int,
    max_dimension: int,
    max_pixels: int,
) -> None:
    if (
        height < min_dimension
        or width < min_dimension
        or height > max_dimension
        or width > max_dimension
    ):
        raise AppError(
            f"Image dimensions ({width}x{height}) are outside supported bounds ({min_dimension}..{max_dimension}).",
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code="INVALID_IMAGE_DIMENSIONS",
        )
    if width * height > max_pixels:
        raise AppError(
            f"Image pixel count ({width * height}) exceeds maximum permitted limit of {max_pixels}.",
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            error_code="IMAGE_PIXELS_TOO_LARGE",
        )


def decode_image_bytes(
    data: bytes,
    *,
    min_dimension: int = MIN_IMAGE_DIMENSION,
    max_dimension: int = MAX_IMAGE_DIMENSION,
    max_pixels: int = DEFAULT_MAX_IMAGE_PIXELS,
) -> np.ndarray:
    """Validate headers against decompression bombs and decode bytes in memory to uint8 BGR."""
    if not data:
        raise AppError(
            "Uploaded image payload is empty.",
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code="EMPTY_IMAGE",
        )

    if not has_valid_image_magic_bytes(data):
        raise AppError(
            "Unsupported or corrupted image file signature. Only JPEG, PNG, and WEBP are supported.",
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code="UNSUPPORTED_IMAGE_FORMAT",
        )

    header_dims = inspect_image_header_dimensions(data)
    if header_dims is not None:
        _validate_dimensions(
            header_dims[0],
            header_dims[1],
            min_dimension=min_dimension,
            max_dimension=max_dimension,
            max_pixels=max_pixels,
        )

    arr = np.frombuffer(data, dtype=np.uint8)
    image = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if image is None or image.ndim != 3 or image.shape[2] != 3 or image.dtype != np.uint8:
        raise AppError(
            "Unable to decode image content. The file may be corrupted.",
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code="CORRUPTED_IMAGE",
        )

    height, width = int(image.shape[0]), int(image.shape[1])
    _validate_dimensions(
        width,
        height,
        min_dimension=min_dimension,
        max_dimension=max_dimension,
        max_pixels=max_pixels,
    )

    return np.ascontiguousarray(image)


async def read_and_validate_upload(
    upload: UploadFile,
    max_size_bytes: int,
    *,
    min_dimension: int = MIN_IMAGE_DIMENSION,
    max_dimension: int = MAX_IMAGE_DIMENSION,
    max_pixels: int = DEFAULT_MAX_IMAGE_PIXELS,
) -> np.ndarray:
    """Safely read an uploaded file completely in memory (no raw disk write) and decode BGR image."""
    filename = (upload.filename or "").strip()
    ext = Path(filename).suffix.lower()
    if ext and ext not in ALLOWED_IMAGE_EXTENSIONS:
        raise AppError(
            "Unsupported file extension. Allowed formats: JPG, JPEG, PNG, WEBP.",
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code="UNSUPPORTED_IMAGE_FORMAT",
        )

    content_type = (upload.content_type or "").split(";")[0].strip().lower()
    if content_type and content_type not in ALLOWED_IMAGE_MIME_TYPES:
        raise AppError(
            "Unsupported MIME type. Allowed types: image/jpeg, image/png, image/webp.",
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code="UNSUPPORTED_IMAGE_FORMAT",
        )

    raw_chunks: list[bytes] = []
    total_size = 0
    chunk_size = 256 * 1024

    while True:
        chunk = await upload.read(chunk_size)
        if not chunk:
            break
        total_size += len(chunk)
        if total_size > max_size_bytes:
            raise AppError(
                f"Uploaded image exceeds maximum permitted size of {max_size_bytes // (1024 * 1024)} MB.",
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                error_code="IMAGE_TOO_LARGE",
            )
        raw_chunks.append(chunk)

    raw_bytes = b"".join(raw_chunks)
    if not raw_bytes:
        raise AppError(
            "Uploaded file is empty.",
            status_code=status.HTTP_400_BAD_REQUEST,
            error_code="EMPTY_IMAGE",
        )

    return await run_in_threadpool(
        decode_image_bytes,
        raw_bytes,
        min_dimension=min_dimension,
        max_dimension=max_dimension,
        max_pixels=max_pixels,
    )
