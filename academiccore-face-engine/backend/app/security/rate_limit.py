from __future__ import annotations

import threading
import time
from collections import deque

from fastapi import status

from app.core.exceptions import AppError


class SlidingWindowRateLimiter:
    """Thread-safe in-memory per-identity sliding-window rate limiter."""

    def __init__(self, window_seconds: int = 60) -> None:
        self._window_seconds = int(window_seconds)
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = {}

    def check_and_consume(self, key: str, max_requests: int) -> None:
        """Record a request timestamp for key or raise 429 RATE_LIMIT_EXCEEDED if saturated."""
        now = time.monotonic()
        cutoff = now - float(self._window_seconds)

        with self._lock:
            timestamps = self._buckets.setdefault(key, deque())
            while timestamps and timestamps[0] <= cutoff:
                timestamps.popleft()
            if len(timestamps) >= max_requests:
                raise AppError(
                    "Rate limit exceeded. Please retry after a short interval.",
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    error_code="RATE_LIMIT_EXCEEDED",
                )
            timestamps.append(now)
