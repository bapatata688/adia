"""FinOps daily & monthly (< $1.00/mo) budget guard for Gemini API calls."""

from __future__ import annotations

import math
import threading
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Callable
from zoneinfo import ZoneInfo


class FinOpsBudgetError(Exception):
    """Raised when a daily quota (429) or monthly cost ceiling (503) is reached."""

    def __init__(
        self,
        status_code: int,
        detail: str,
        retry_after: int | None = None,
    ) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail
        self.retry_after = retry_after


@dataclass
class BudgetReservation:
    """Tracks worst-case pre-reserved tokens and cost for try/finally reconciliation."""

    user_id: int
    day_key: str
    month_key: str
    reserved_tokens: int
    reserved_cost_usd: float
    reconciled: bool = False


def estimate_input_tokens(message: str, history: list[Any] | None = None) -> int:
    """Conservative ~4 chars/token estimate across message and conversation history."""
    total_chars = len(message or "")
    if history:
        for item in history:
            content = getattr(item, "content", None)
            if content is None and isinstance(item, dict):
                content = item.get("content", "")
            total_chars += len(content or "")
    return max(1, math.ceil(total_chars / 4))


class FinOpsBudgetGuard:
    """
    Thread-safe in-memory FinOps budget guard with timezone-aware day/month rollover.

    Enforces daily global/user request and token caps (HTTP 429) and a strict
    monthly estimated USD ceiling (< $1.00/month -> HTTP 503) fail-closed before
    any Gemini LLM call is made.
    """

    def __init__(
        self,
        timezone_name: str = "America/El_Salvador",
        daily_global_request_cap: int = 80,
        daily_user_request_cap: int = 25,
        daily_global_token_cap: int = 120000,
        daily_user_token_cap: int = 30000,
        monthly_cost_cap_usd: float = 0.90,
        est_input_cost_per_1m: float = 0.15,
        est_output_cost_per_1m: float = 0.60,
        daily_index_user_cap: int = 10,
        now_fn: Callable[[], datetime] | None = None,
    ) -> None:
        self._tz = ZoneInfo(timezone_name)
        self.timezone_name = timezone_name
        self.daily_global_request_cap = daily_global_request_cap
        self.daily_user_request_cap = daily_user_request_cap
        self.daily_global_token_cap = daily_global_token_cap
        self.daily_user_token_cap = daily_user_token_cap
        self.monthly_cost_cap_usd = monthly_cost_cap_usd
        self.est_input_cost_per_1m = est_input_cost_per_1m
        self.est_output_cost_per_1m = est_output_cost_per_1m
        self.daily_index_user_cap = daily_index_user_cap
        self._now_fn = now_fn or (lambda: datetime.now(self._tz))

        self._lock = threading.Lock()
        now = self._current_now()
        self._day_key = now.strftime("%Y-%m-%d")
        self._month_key = now.strftime("%Y-%m")

        self._daily_global_requests = 0
        self._daily_user_requests: dict[int, int] = {}
        self._daily_global_tokens = 0
        self._daily_user_tokens: dict[int, int] = {}
        self._daily_user_indexes: dict[int, int] = {}
        self._monthly_cost_usd = 0.0

    def _current_now(self) -> datetime:
        dt = self._now_fn()
        if dt.tzinfo is None:
            return dt.replace(tzinfo=self._tz)
        return dt.astimezone(self._tz)

    def _rollover_if_needed(self, now: datetime) -> tuple[str, str]:
        day_key = now.strftime("%Y-%m-%d")
        month_key = now.strftime("%Y-%m")
        if day_key != self._day_key:
            self._day_key = day_key
            self._daily_global_requests = 0
            self._daily_user_requests.clear()
            self._daily_global_tokens = 0
            self._daily_user_tokens.clear()
            self._daily_user_indexes.clear()
        if month_key != self._month_key:
            self._month_key = month_key
            self._monthly_cost_usd = 0.0
        return day_key, month_key

    @staticmethod
    def _seconds_until_midnight(now: datetime) -> int:
        next_day = (now + timedelta(days=1)).replace(
            hour=0, minute=0, second=0, microsecond=0
        )
        return max(1, int((next_day - now).total_seconds()))

    def estimate_cost_usd(self, input_tokens: int, output_tokens: int) -> float:
        in_cost = (max(0, input_tokens) / 1_000_000.0) * self.est_input_cost_per_1m
        out_cost = (max(0, output_tokens) / 1_000_000.0) * self.est_output_cost_per_1m
        return in_cost + out_cost

    def reserve_chat(
        self,
        user_id: int,
        estimated_input_tokens: int,
        max_output_tokens: int,
    ) -> BudgetReservation:
        """
        Fail-closed pre-flight reservation before calling Gemini.

        Raises FinOpsBudgetError(503) if monthly cost ceiling would be exceeded,
        or FinOpsBudgetError(429) if daily request/token caps would be exceeded.
        """
        est_in = max(1, int(estimated_input_tokens))
        est_out = max(0, int(max_output_tokens))
        worst_tokens = est_in + est_out
        worst_cost = self.estimate_cost_usd(est_in, est_out)

        with self._lock:
            now = self._current_now()
            day_key, month_key = self._rollover_if_needed(now)
            retry_after = self._seconds_until_midnight(now)

            if self._monthly_cost_usd + worst_cost > self.monthly_cost_cap_usd:
                raise FinOpsBudgetError(
                    status_code=503,
                    detail="Monthly AI FinOps budget ceiling reached (< $1.00/month).",
                )

            if self._daily_global_requests + 1 > self.daily_global_request_cap:
                raise FinOpsBudgetError(
                    status_code=429,
                    detail="Daily global AI request quota exceeded.",
                    retry_after=retry_after,
                )

            user_reqs = self._daily_user_requests.get(user_id, 0)
            if user_reqs + 1 > self.daily_user_request_cap:
                raise FinOpsBudgetError(
                    status_code=429,
                    detail="Daily user AI request quota exceeded.",
                    retry_after=retry_after,
                )

            if self._daily_global_tokens + worst_tokens > self.daily_global_token_cap:
                raise FinOpsBudgetError(
                    status_code=429,
                    detail="Daily global AI token quota exceeded.",
                    retry_after=retry_after,
                )

            user_tokens = self._daily_user_tokens.get(user_id, 0)
            if user_tokens + worst_tokens > self.daily_user_token_cap:
                raise FinOpsBudgetError(
                    status_code=429,
                    detail="Daily user AI token quota exceeded.",
                    retry_after=retry_after,
                )

            self._daily_global_requests += 1
            self._daily_user_requests[user_id] = user_reqs + 1
            self._daily_global_tokens += worst_tokens
            self._daily_user_tokens[user_id] = user_tokens + worst_tokens
            self._monthly_cost_usd += worst_cost

            return BudgetReservation(
                user_id=user_id,
                day_key=day_key,
                month_key=month_key,
                reserved_tokens=worst_tokens,
                reserved_cost_usd=worst_cost,
            )

    def reconcile(
        self,
        reservation: BudgetReservation,
        actual_input_tokens: int,
        actual_output_tokens: int,
    ) -> None:
        """Adjust reserved tokens/cost to actual observed usage (idempotent)."""
        if reservation.reconciled:
            return

        actual_in = max(0, int(actual_input_tokens))
        actual_out = max(0, int(actual_output_tokens))
        actual_tokens = actual_in + actual_out
        actual_cost = self.estimate_cost_usd(actual_in, actual_out)

        with self._lock:
            if reservation.reconciled:
                return
            reservation.reconciled = True
            now = self._current_now()
            day_key, month_key = self._rollover_if_needed(now)

            if reservation.day_key == day_key:
                token_delta = actual_tokens - reservation.reserved_tokens
                self._daily_global_tokens = max(0, self._daily_global_tokens + token_delta)
                prev_user = self._daily_user_tokens.get(reservation.user_id, 0)
                self._daily_user_tokens[reservation.user_id] = max(
                    0, prev_user + token_delta
                )

            if reservation.month_key == month_key:
                cost_delta = actual_cost - reservation.reserved_cost_usd
                self._monthly_cost_usd = max(0.0, self._monthly_cost_usd + cost_delta)

    def check_and_record_index(self, user_id: int) -> None:
        """Enforce daily per-user knowledge re-indexing cap (HTTP 429)."""
        with self._lock:
            now = self._current_now()
            self._rollover_if_needed(now)
            current = self._daily_user_indexes.get(user_id, 0)
            if current + 1 > self.daily_index_user_cap:
                raise FinOpsBudgetError(
                    status_code=429,
                    detail="Daily user knowledge index quota exceeded.",
                    retry_after=self._seconds_until_midnight(now),
                )
            self._daily_user_indexes[user_id] = current + 1

    def snapshot(self) -> dict[str, Any]:
        """Return current counters for monitoring and unit tests."""
        with self._lock:
            now = self._current_now()
            self._rollover_if_needed(now)
            return {
                "day_key": self._day_key,
                "month_key": self._month_key,
                "daily_global_requests": self._daily_global_requests,
                "daily_user_requests": dict(self._daily_user_requests),
                "daily_global_tokens": self._daily_global_tokens,
                "daily_user_tokens": dict(self._daily_user_tokens),
                "daily_user_indexes": dict(self._daily_user_indexes),
                "monthly_cost_usd": round(self._monthly_cost_usd, 8),
            }
