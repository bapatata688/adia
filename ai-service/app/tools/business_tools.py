"""Tenant-scoped read-only tools exposed to the Gemini agent and MCP server."""

from __future__ import annotations

import math
from typing import Any

from app.db import TenantRepositoryProtocol
from app.embeddings.provider import EmbeddingProvider
from app.schemas import (
    KnowledgeSearchArgs,
    OpenDaysArgs,
    PricingSimulationArgs,
    SalesSummaryArgs,
    TopProductsArgs,
)


def calculate_order_items_pricing(
    items_with_products: list[dict[str, Any]], delivery_cost: float = 0.0
) -> dict[str, Any]:
    """
    Exact Python parity with ADIA backend `calculateOrderItemsPricing`:
    Pools all `is_small` items across the order into 3x$1.00 bundles (0.33+0.33+0.34).
    """
    small_units: list[tuple[int, float]] = []
    regular_totals: dict[int, float] = {}

    for idx, entry in enumerate(items_with_products):
        qty = int(entry["quantity"])
        unit_price = float(entry["unit_price"])
        if entry.get("is_small"):
            for _ in range(qty):
                small_units.append((idx, unit_price))
        else:
            regular_totals[idx] = round(qty * unit_price, 2)

    total_small = len(small_units)
    bundles = total_small // 3
    promo_unit_count = bundles * 3

    small_line_totals: dict[int, float] = {}
    for pos, (idx, unit_price) in enumerate(small_units):
        if pos < promo_unit_count:
            unit_charge = 0.34 if (pos % 3 == 2) else 0.33
        else:
            unit_charge = unit_price
        small_line_totals[idx] = round(small_line_totals.get(idx, 0.0) + unit_charge, 2)

    lines = []
    subtotal = 0.0
    for idx, entry in enumerate(items_with_products):
        line_total = round(
            small_line_totals.get(idx, 0.0)
            if entry.get("is_small")
            else regular_totals.get(idx, 0.0),
            2,
        )
        subtotal = round(subtotal + line_total, 2)
        lines.append(
            {
                "product_id": entry["product_id"],
                "product_name": entry["name"],
                "quantity": int(entry["quantity"]),
                "unit_price": round(float(entry["unit_price"]), 2),
                "is_small": bool(entry.get("is_small")),
                "line_total": line_total,
            }
        )

    delivery = round(max(0.0, float(delivery_cost)), 2)
    grand_total = round(subtotal + delivery, 2)
    return {
        "items": lines,
        "promo_rule": "3x$1.00",
        "promo_bundles_applied": bundles,
        "subtotal": subtotal,
        "delivery_cost": delivery,
        "total": grand_total,
    }


class BusinessToolbox:
    """Validates tool arguments with Pydantic v2 and enforces server-side user_id scoping."""

    def __init__(
        self,
        repo: TenantRepositoryProtocol,
        embedding_provider: EmbeddingProvider,
    ):
        self.repo = repo
        self.embedding_provider = embedding_provider

    def search_business_knowledge(
        self,
        user_id: int,
        query: str,
        top_k: int = 5,
        precomputed_embedding: list[float] | None = None,
    ) -> dict[str, Any]:
        args = KnowledgeSearchArgs(query=query, top_k=top_k)
        vec = (
            precomputed_embedding
            if precomputed_embedding is not None
            else self.embedding_provider.embed_query(args.query)
        )
        hits = self.repo.search_knowledge_chunks(
            user_id=user_id, query_embedding=vec, top_k=args.top_k
        )
        return {"query": args.query, "matches": hits}

    def get_sales_summary(
        self, user_id: int, start_date: str, end_date: str
    ) -> dict[str, Any]:
        args = SalesSummaryArgs(start_date=start_date, end_date=end_date)
        return self.repo.get_sales_summary(
            user_id=user_id, start_date=args.start_date, end_date=args.end_date
        )

    def get_top_products(
        self, user_id: int, start_date: str, end_date: str, limit: int = 5
    ) -> dict[str, Any]:
        args = TopProductsArgs(start_date=start_date, end_date=end_date, limit=limit)
        rows = self.repo.get_top_products(
            user_id=user_id,
            start_date=args.start_date,
            end_date=args.end_date,
            limit=args.limit,
        )
        return {
            "start_date": args.start_date,
            "end_date": args.end_date,
            "products": rows,
        }

    def get_open_days_status(self, user_id: int, month: str) -> dict[str, Any]:
        args = OpenDaysArgs(month=month)
        days = self.repo.get_open_days_status(user_id=user_id, month=args.month)
        closed = [d["date"] for d in days if not d["is_open"]]
        opened = [d["date"] for d in days if d["is_open"]]
        return {
            "month": args.month,
            "configured_days": days,
            "open_count": len(opened),
            "closed_count": len(closed),
            "closed_dates": closed,
        }

    def simulate_order_pricing(
        self, user_id: int, items: list[dict[str, Any]], delivery_cost: float = 0.0
    ) -> dict[str, Any]:
        args = PricingSimulationArgs(items=items, delivery_cost=delivery_cost)
        catalog = {p["id"]: p for p in self.repo.list_products(user_id=user_id)}
        resolved: list[dict[str, Any]] = []
        for it in args.items:
            prod = catalog.get(it.product_id)
            if not prod:
                raise ValueError(
                    f"Product id {it.product_id} not found for tenant {user_id}"
                )
            resolved.append(
                {
                    "product_id": prod["id"],
                    "name": prod["name"],
                    "unit_price": prod["price"],
                    "is_small": prod.get("is_small", False),
                    "quantity": it.quantity,
                }
            )
        return calculate_order_items_pricing(resolved, delivery_cost=args.delivery_cost)
