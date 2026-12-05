from __future__ import annotations

import cv2
import numpy as np


def make_synthetic_face_a(canvas_size: tuple[int, int] = (320, 320)) -> np.ndarray:
    """Create a deterministic, non-biometric synthetic geometric face fixture (variant A)."""
    h, w = canvas_size
    img = np.full((h, w, 3), 210, dtype=np.uint8)
    cx, cy = w // 2, h // 2
    # Oval face + mild cheek contour
    cv2.ellipse(img, (cx, cy), (65, 85), 0, 0, 360, (175, 195, 225), -1)
    cv2.ellipse(img, (cx, cy + 20), (50, 55), 0, 0, 360, (160, 180, 210), -1)
    # Eyes + sockets
    cv2.circle(img, (cx - 28, cy - 22), 14, (140, 155, 185), -1)
    cv2.circle(img, (cx + 28, cy - 22), 14, (140, 155, 185), -1)
    cv2.circle(img, (cx - 28, cy - 22), 7, (250, 250, 250), -1)
    cv2.circle(img, (cx + 28, cy - 22), 7, (250, 250, 250), -1)
    cv2.circle(img, (cx - 28, cy - 22), 3, (30, 30, 30), -1)
    cv2.circle(img, (cx + 28, cy - 22), 3, (30, 30, 30), -1)
    # Nose, mouth, eyebrows
    cv2.ellipse(img, (cx, cy + 8), (8, 18), 0, 0, 360, (135, 155, 190), -1)
    cv2.ellipse(img, (cx, cy + 44), (22, 8), 0, 0, 180, (90, 95, 155), 4)
    cv2.ellipse(img, (cx - 28, cy - 38), (16, 4), 0, 180, 360, (50, 45, 45), 3)
    cv2.ellipse(img, (cx + 28, cy - 38), (16, 4), 0, 180, 360, (50, 45, 45), 3)
    return cv2.GaussianBlur(img, (5, 5), 0)


def make_synthetic_face_b(canvas_size: tuple[int, int] = (320, 320)) -> np.ndarray:
    """Create a second distinct non-biometric synthetic geometric face fixture (variant B)."""
    h, w = canvas_size
    img = np.full((h, w, 3), 235, dtype=np.uint8)
    cx, cy = w // 2, h // 2
    cv2.ellipse(img, (cx, cy), (68, 88), 0, 0, 360, (120, 150, 195), -1)
    cv2.ellipse(img, (cx, cy - 60), (64, 35), 0, 180, 360, (45, 50, 75), -1)
    cv2.circle(img, (cx - 30, cy - 20), 13, (95, 120, 165), -1)
    cv2.circle(img, (cx + 30, cy - 20), 13, (95, 120, 165), -1)
    cv2.circle(img, (cx - 30, cy - 20), 6, (245, 245, 245), -1)
    cv2.circle(img, (cx + 30, cy - 20), 6, (245, 245, 245), -1)
    cv2.circle(img, (cx - 30, cy - 20), 3, (15, 25, 40), -1)
    cv2.circle(img, (cx + 30, cy - 20), 3, (15, 25, 40), -1)
    cv2.ellipse(img, (cx, cy + 10), (10, 16), 0, 0, 360, (100, 125, 170), -1)
    cv2.ellipse(img, (cx, cy + 45), (18, 6), 0, 0, 180, (70, 70, 130), 4)
    cv2.ellipse(img, (cx - 30, cy - 38), (17, 5), 0, 180, 360, (35, 35, 55), 4)
    cv2.ellipse(img, (cx + 30, cy - 38), (17, 5), 0, 180, 360, (35, 35, 55), 4)
    return cv2.GaussianBlur(img, (5, 5), 0)


def make_synthetic_two_face_group() -> np.ndarray:
    """Create a synthetic two-face composite (variant A + variant B side by side)."""
    face_a = make_synthetic_face_a((320, 320))
    face_b = make_synthetic_face_b((320, 320))
    spacer = np.full((320, 60, 3), 215, dtype=np.uint8)
    return np.hstack([face_a, spacer, face_b])


def make_synthetic_group_grid(
    face_count: int,
    *,
    cols: int = 10,
    cell_width: int = 240,
    cell_height: int = 240,
) -> tuple[np.ndarray, list[tuple[float, float, float, float]]]:
    """
    Create a deterministic non-biometric multi-face synthetic canvas and exact head boxes.

    Provenance: purely geometric OpenCV shapes (alternating A/B variants) for Phase 3B
    tiling, suppression, and CPU throughput tests. NOT representative of real classrooms.
    """
    if face_count <= 0:
        return make_blank_image((240, 320)), []

    actual_cols = max(1, min(cols, face_count))
    rows = (face_count + actual_cols - 1) // actual_cols
    canvas_h = rows * cell_height
    canvas_w = actual_cols * cell_width
    canvas = np.full((canvas_h, canvas_w, 3), 215, dtype=np.uint8)

    patch_a = cv2.resize(make_synthetic_face_a((320, 320)), (cell_width, cell_height), interpolation=cv2.INTER_AREA)
    patch_b = cv2.resize(make_synthetic_face_b((320, 320)), (cell_width, cell_height), interpolation=cv2.INTER_AREA)

    # Approximate canonical face box inside normalized (320x320) patch (~[90..230] x [66..247])
    scale_x = float(cell_width) / 320.0
    scale_y = float(cell_height) / 320.0
    gt_boxes: list[tuple[float, float, float, float]] = []

    for idx in range(face_count):
        r = idx // actual_cols
        c = idx % actual_cols
        x0 = c * cell_width
        y0 = r * cell_height
        patch = patch_a if idx % 2 == 0 else patch_b
        canvas[y0 : y0 + cell_height, x0 : x0 + cell_width] = patch
        gt_boxes.append(
            (
                x0 + 90.0 * scale_x,
                y0 + 66.0 * scale_y,
                140.0 * scale_x,
                181.0 * scale_y,
            )
        )

    return canvas, gt_boxes


def make_blank_image(size: tuple[int, int] = (240, 320)) -> np.ndarray:
    """Create a solid non-face image for zero-face handling tests."""
    h, w = size
    return np.full((h, w, 3), 200, dtype=np.uint8)


def encode_png_bytes(image_bgr: np.ndarray) -> bytes:
    """Encode a BGR image into in-memory PNG bytes."""
    ok, buf = cv2.imencode(".png", image_bgr)
    if not ok:
        raise RuntimeError("Failed to encode synthetic PNG image.")
    return bytes(buf.tobytes())
