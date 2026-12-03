"""Thread-safe bounded sliding-window rate limiter and trusted proxy IP extraction."""

from __future__ import annotations

import ipaddress
import math
import threading
import time
from collections import OrderedDict, deque
from typing import Callable

from fastapi import HTTPException, Request, status


def extract_client_ip(request: Request, app_env: str = "development") -> str:
    """
    Extract client IP safely.

    In production (behind Cloud Run's Google Frontend), Google appends the real
    client IP at the right end of X-Forwarded-For, so we select the rightmost
    valid IP address to prevent client-side X-Forwarded-For spoofing.
    """
    if app_env == "production":
        xff = request.headers.get("x-forwarded-for")
        if xff:
            for part in reversed(xff.split(",")):
                candidate = part.strip()
                if not candidate:
                    continue
                try:
                    ipaddress.ip_address(candidate)
                    return candidate
                except ValueError:
                    continue

    if request.client and request.client.host:
        return request.client.host
    return "unknown"


class SlidingWindowRateLimiter:
    """Thread-safe sliding-window rate limiter with bounded bucket capacity."""

    def __init__(
        self,
        max_keys: int = 5000,
        now_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        if max_keys < 1:
            raise ValueError("max_keys must be >= 1")
        self.max_keys = max_keys
        self._now_fn = now_fn
        self._lock = threading.Lock()
        self._buckets: OrderedDict[str, deque[float]] = OrderedDict()

    def _prune(self, bucket: deque[float], cutoff: float) -> None:
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()

    def _evict_if_full(self, cutoff_window: int, current: float) -> None:
        if len(self._buckets) < self.max_keys:
            return
        # First pass: drop empty buckets
        empty_keys = [k for k, dq in self._buckets.items() if not dq or dq[-1] <= current - cutoff_window]
        for k in empty_keys:
            del self._buckets[k]
        # Second pass: FIFO/LRU eviction if still at capacity
        while len(self._buckets) >= self.max_keys:
            self._buckets.popitem(last=False)

    def is_limited(
        self,
        key: str,
        limit: int,
        window_seconds: int = 60,
        now: float | None = None,
    ) -> tuple[bool, int]:
        """Check whether key has already reached its limit without recording a hit."""
        current = self._now_fn() if now is None else now
        cutoff = current - window_seconds
        with self._lock:
            bucket = self._buckets.get(key)
            if not bucket:
                return False, 0
            self._prune(bucket, cutoff)
            if not bucket:
                del self._buckets[key]
                return False, 0
            if len(bucket) >= limit:
                retry_after = max(1, math.ceil(bucket[0] + window_seconds - current))
                return True, retry_after
            return False, 0

    def allow(
        self,
        key: str,
        limit: int,
        window_seconds: int = 60,
        now: float | None = None,
    ) -> tuple[bool, int]:
        """Attempt to consume 1 token from the sliding window for `key`."""
        current = self._now_fn() if now is None else now
        cutoff = current - window_seconds
        with self._lock:
            bucket = self._buckets.get(key)
            if bucket is not None:
                self._prune(bucket, cutoff)
                if len(bucket) >= limit:
                    retry_after = max(1, math.ceil(bucket[0] + window_seconds - current))
                    self._buckets.move_to_end(key)
                    return False, retry_after
                bucket.append(current)
                self._buckets.move_to_end(key)
                return True, 0

            self._evict_if_full(window_seconds, current)
            new_bucket: deque[float] = deque([current])
            self._buckets[key] = new_bucket
            return True, 0

    def enforce(
        self,
        key: str,
        limit: int,
        window_seconds: int = 60,
        detail: str = "Rate limit exceeded",
        now: float | None = None,
    ) -> None:
        """Consume 1 slot or raise HTTP 429 with Retry-After header."""
        allowed, retry_after = self.allow(
            key=key,
            limit=limit,
            window_seconds=window_seconds,
            now=now,
        )
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=detail,
                headers={"Retry-After": str(retry_after)},
            )
