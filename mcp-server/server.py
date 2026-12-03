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
from pathlib import Path

from mcp.server.fastmcp import FastMCP

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "ai-service"))

from app.config import get_settings
from app.db import PostgresTenantRepository
from app.embeddings.provider import build_embedding_provider
from app.tools.business_tools import BusinessToolbox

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
    res = _get_toolbox().search_business_knowledge(
        user_id=_get_tenant_id(), query=query, top_k=top_k
    )
    return json.dumps(res, ensure_ascii=False)


@mcp.tool()
def get_sales_summary(start_date: str, end_date: str) -> str:
    """Return exact order count, revenue, avg ticket, and dine-in vs delivery totals (YYYY-MM-DD)."""
    res = _get_toolbox().get_sales_summary(
        user_id=_get_tenant_id(), start_date=start_date, end_date=end_date
    )
    return json.dumps(res, ensure_ascii=False)


@mcp.tool()
def get_top_products(start_date: str, end_date: str, limit: int = 5) -> str:
    """Return top-selling products ranked by revenue and units sold."""
    res = _get_toolbox().get_top_products(
        user_id=_get_tenant_id(), start_date=start_date, end_date=end_date, limit=limit
    )
    return json.dumps(res, ensure_ascii=False)


@mcp.tool()
def get_open_days_status(month: str) -> str:
    """Return open and closed operating calendar dates for YYYY-MM."""
    res = _get_toolbox().get_open_days_status(user_id=_get_tenant_id(), month=month)
    return json.dumps(res, ensure_ascii=False)


@mcp.tool()
def simulate_order_pricing(items_json: str, delivery_cost: float = 0.0) -> str:
    """Simulate cross-item 3x$1.00 promo pricing. items_json: JSON list of {product_id, quantity}."""
    items = json.loads(items_json)
    res = _get_toolbox().simulate_order_pricing(
        user_id=_get_tenant_id(), items=items, delivery_cost=delivery_cost
    )
    return json.dumps(res, ensure_ascii=False)


if __name__ == "__main__":
    mcp.run()
