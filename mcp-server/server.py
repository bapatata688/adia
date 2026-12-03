"""
ADIA v2.5 MCP Server (Model Context Protocol).

Exposes ADIA's 5 read-only, tenant-scoped business & analytics tools over stdio
so external AI agents (Antigravity, Cursor, Claude Desktop) can inspect a tenant's
own metrics and pgvector knowledge safely without writing SQL or crossing tenants.
"""

from __future__ import annotations

import json
import os
import sys
import threading
import time
from collections import deque
from datetime import date
from pathlib import Path
from typing import Any

from mcp.server.fastmcp import FastMCP

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "ai-service"))

from app.config import get_settings
from app.db import PostgresTenantRepository
from app.embeddings.provider import build_embedding_provider
from app.tools.business_tools import BusinessToolbox

MAX_ITEMS_JSON_CHARS = 8192
MAX_DATE_SPAN_DAYS = 366
MCP_RATE_LIMIT_MAX = 60
MCP_RATE_LIMIT_WINDOW_SECONDS = 60


class ProcessRateLimiter:
    """Thread-safe pure-Python sliding-window rate limiter for MCP tool calls."""

    def __init__(
        self,
        max_calls: int = MCP_RATE_LIMIT_MAX,
        window_seconds: int = MCP_RATE_LIMIT_WINDOW_SECONDS,
        now_fn=time.monotonic,
    ) -> None:
        self.max_calls = max_calls
        self.window_seconds = window_seconds
        self._now_fn = now_fn
        self._lock = threading.Lock()
        self._timestamps: deque[float] = deque()

    def check_and_record(self, now: float | None = None) -> None:
        current = self._now_fn() if now is None else now
        cutoff = current - self.window_seconds
        with self._lock:
            while self._timestamps and self._timestamps[0] <= cutoff:
                self._timestamps.popleft()
            if len(self._timestamps) >= self.max_calls:
                raise RuntimeError(
                    f"MCP rate limit exceeded: max {self.max_calls} calls per {self.window_seconds}s."
                )
            self._timestamps.append(current)


_rate_limiter = ProcessRateLimiter()


def validate_date_span(start_date: str, end_date: str, max_days: int = MAX_DATE_SPAN_DAYS) -> None:
    """Validate YYYY-MM-DD ordering and ensure date span <= 366 days."""
    start = date.fromisoformat(start_date)
    end = date.fromisoformat(end_date)
    if end < start:
        raise ValueError("end_date must be on or after start_date.")
    if (end - start).days > max_days:
        raise ValueError(f"Date span exceeds maximum of {max_days} days.")


def parse_items_json(items_json: str, max_chars: int = MAX_ITEMS_JSON_CHARS) -> list[dict[str, Any]]:
    """Enforce items_json length cap (8192 chars) before JSON parsing."""
    if not isinstance(items_json, str):
        raise ValueError("items_json must be a JSON string.")
    if len(items_json) > max_chars:
        raise ValueError(f"items_json exceeds maximum length of {max_chars} characters.")
    parsed = json.loads(items_json)
    if not isinstance(parsed, list):
        raise ValueError("items_json must decode to a JSON list.")
    return parsed


mcp = FastMCP("adia-business-mcp")


def _get_tenant_id() -> int:
    raw = os.environ.get("ADIA_TENANT_USER_ID", "1")
    tid = int(raw)
    if tid <= 0:
        raise ValueError("ADIA_TENANT_USER_ID must be a positive integer.")
    return tid


def _get_toolbox() -> BusinessToolbox:
    settings = get_settings()
    repo = PostgresTenantRepository(
        database_url=settings.database_url,
        db_ssl=settings.db_ssl,
    )
    emb = build_embedding_provider(
        provider_name=settings.embedding_provider,
        onnx_model=settings.onnx_embedding_model,
        gemini_api_key=settings.gemini_api_key,
    )
    return BusinessToolbox(repo=repo, embedding_provider=emb)


@mcp.tool()
def search_business_knowledge(query: str, top_k: int = 5) -> str:
    """Semantic search over the authenticated tenant's pgvector profile, catalog, and summaries."""
    _rate_limiter.check_and_record()
    res = _get_toolbox().search_business_knowledge(
        user_id=_get_tenant_id(), query=query, top_k=top_k
    )
    return json.dumps(res, ensure_ascii=False)


@mcp.tool()
def get_sales_summary(start_date: str, end_date: str) -> str:
    """Return exact order count, revenue, avg ticket, and dine-in vs delivery totals (YYYY-MM-DD)."""
    _rate_limiter.check_and_record()
    validate_date_span(start_date, end_date)
    res = _get_toolbox().get_sales_summary(
        user_id=_get_tenant_id(), start_date=start_date, end_date=end_date
    )
    return json.dumps(res, ensure_ascii=False)


@mcp.tool()
def get_top_products(start_date: str, end_date: str, limit: int = 5) -> str:
    """Return top-selling products ranked by revenue and units sold."""
    _rate_limiter.check_and_record()
    validate_date_span(start_date, end_date)
    res = _get_toolbox().get_top_products(
        user_id=_get_tenant_id(), start_date=start_date, end_date=end_date, limit=limit
    )
    return json.dumps(res, ensure_ascii=False)


@mcp.tool()
def get_open_days_status(month: str) -> str:
    """Return open and closed operating calendar dates for YYYY-MM."""
    _rate_limiter.check_and_record()
    res = _get_toolbox().get_open_days_status(user_id=_get_tenant_id(), month=month)
    return json.dumps(res, ensure_ascii=False)


@mcp.tool()
def simulate_order_pricing(items_json: str, delivery_cost: float = 0.0) -> str:
    """Simulate cross-item 3x$1.00 promo pricing. items_json: JSON list of {product_id, quantity}."""
    _rate_limiter.check_and_record()
    items = parse_items_json(items_json)
    res = _get_toolbox().simulate_order_pricing(
        user_id=_get_tenant_id(), items=items, delivery_cost=delivery_cost
    )
    return json.dumps(res, ensure_ascii=False)


if __name__ == "__main__":
    mcp.run()
