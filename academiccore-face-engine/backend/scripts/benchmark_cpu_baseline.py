"""Reproducible CPU-only baseline benchmark script for Phase 3A/3B face engine."""

from __future__ import annotations

import ctypes
import platform
import statistics
import sys
import time
from ctypes import wintypes
from pathlib import Path

import numpy as np

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))
sys.path.insert(0, str(BACKEND_DIR / "tests"))

from app.config.settings import get_settings  # noqa: E402
from app.services.face_alignment_service import FaceAlignmentService  # noqa: E402
from app.services.face_detection_service import FaceDetectionService  # noqa: E402
from app.services.face_embedding_service import FaceEmbeddingService  # noqa: E402
from app.services.face_matching_service import EnrolledReference, FaceMatchingService  # noqa: E402
from fixtures.synthetic_faces import make_synthetic_face_a  # noqa: E402


class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
    _fields_ = [
        ("cb", wintypes.DWORD),
        ("PageFaultCount", wintypes.DWORD),
        ("PeakWorkingSetSize", ctypes.c_size_t),
        ("WorkingSetSize", ctypes.c_size_t),
        ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
        ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
        ("PagefileUsage", ctypes.c_size_t),
        ("PeakPagefileUsage", ctypes.c_size_t),
    ]


def get_memory_mb() -> tuple[float, float]:
    """Return current and peak RSS memory in MB on Windows."""
    if sys.platform != "win32":
        return 0.0, 0.0
    psapi = ctypes.WinDLL("psapi")
    kernel32 = ctypes.WinDLL("kernel32")
    kernel32.GetCurrentProcess.restype = wintypes.HANDLE
    psapi.GetProcessMemoryInfo.argtypes = [
        wintypes.HANDLE,
        ctypes.POINTER(PROCESS_MEMORY_COUNTERS),
        wintypes.DWORD,
    ]
    psapi.GetProcessMemoryInfo.restype = wintypes.BOOL
    counters = PROCESS_MEMORY_COUNTERS()
    counters.cb = ctypes.sizeof(PROCESS_MEMORY_COUNTERS)
    psapi.GetProcessMemoryInfo(kernel32.GetCurrentProcess(), ctypes.byref(counters), counters.cb)
    return counters.WorkingSetSize / (1024 * 1024), counters.PeakWorkingSetSize / (1024 * 1024)


def main() -> None:
    settings = get_settings()
    rss_start, _ = get_memory_mb()

    detector = FaceDetectionService(
        model_path=settings.yunet_model_path,
        expected_sha256=settings.yunet_expected_sha256,
        verify_checksum=True,
    )
    t0 = time.perf_counter()
    detector.initialize()
    yunet_init_ms = (time.perf_counter() - t0) * 1000.0
    rss_after_yunet, _ = get_memory_mb()

    embedder = FaceEmbeddingService(
        model_path=settings.sface_model_path,
        expected_sha256=settings.sface_expected_sha256,
        verify_checksum=True,
        execution_provider=settings.onnx_execution_provider,
    )
    t0 = time.perf_counter()
    embedder.initialize()
    sface_init_ms = (time.perf_counter() - t0) * 1000.0
    rss_after_sface, _ = get_memory_mb()

    aligner = FaceAlignmentService()
    matcher = FaceMatchingService()

    # Canvas size argument is (height, width) -> 480x640 landscape VGA frame
    img = make_synthetic_face_a((480, 640))
    det_res = detector.detect_faces(img)
    aligned = aligner.align_face(img, det_res.faces[0].landmarks)
    _ = embedder.extract_embedding(aligned)

    rng = np.random.default_rng(seed=42)
    refs = []
    for i in range(60):
        vec = rng.normal(size=(128,)).astype(np.float32)
        vec /= float(np.linalg.norm(vec))
        refs.append(EnrolledReference(student_id=f"SYNTH-{i:03d}", embedding=vec))

    detect_times, align_times, embed_times, match_times = [], [], [], []
    for _ in range(15):
        t = time.perf_counter()
        d = detector.detect_faces(img)
        detect_times.append((time.perf_counter() - t) * 1000.0)

        t = time.perf_counter()
        a = aligner.align_face(img, d.faces[0].landmarks)
        align_times.append((time.perf_counter() - t) * 1000.0)

        t = time.perf_counter()
        v = embedder.extract_embedding(a)
        embed_times.append((time.perf_counter() - t) * 1000.0)

        t = time.perf_counter()
        _ = matcher.match_batch([(0, v)], refs, top_k=3)
        match_times.append((time.perf_counter() - t) * 1000.0)

    rss_end, peak_end = get_memory_mb()
    print(f"python={platform.python_version()} machine={platform.machine()} processor={platform.processor()}")
    print(f"active_onnx_providers={embedder.active_providers}")
    print(f"image_width={img.shape[1]} image_height={img.shape[0]}")
    print(f"yunet_init_ms={yunet_init_ms:.2f} sface_init_ms={sface_init_ms:.2f}")
    print(f"detect_640x480_mean_ms={statistics.mean(detect_times):.2f} p95_ms={np.percentile(detect_times, 95):.2f}")
    print(f"align_112x112_mean_ms={statistics.mean(align_times):.3f} p95_ms={np.percentile(align_times, 95):.3f}")
    print(f"embed_sface_mean_ms={statistics.mean(embed_times):.2f} p95_ms={np.percentile(embed_times, 95):.2f}")
    print(f"match_1_vs_60_mean_ms={statistics.mean(match_times):.3f} p95_ms={np.percentile(match_times, 95):.3f}")
    print(f"rss_start_mb={rss_start:.2f} rss_after_yunet_mb={rss_after_yunet:.2f} rss_after_sface_mb={rss_after_sface:.2f} rss_end_mb={rss_end:.2f} peak_rss_mb={peak_end:.2f}")


if __name__ == "__main__":
    main()
