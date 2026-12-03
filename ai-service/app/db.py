"""PostgreSQL + pgvector repository with strict per-tenant user_id isolation."""

from __future__ import annotations

import json
import math
from contextlib import contextmanager
from typing import Any, Iterator, Protocol

from pgvector.psycopg import register_vector
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool


def _resolve_conninfo(database_url: str, db_ssl: str) -> str:
    url = database_url.strip()
    if db_ssl == "false":
        return url
    should_ssl = (
        db_ssl == "true"
        or "neon.tech" in url
        or "render.com" in url
        or "sslmode=require" in url
    )
    if should_ssl and "sslmode=" not in url:
        sep = "&" if "?" in url else "?"
        return f"{url}{sep}sslmode=require"
    return url


def _format_vector(vec: list[float]) -> str:
    return "[" + ",".join(f"{float(x):.6f}" for x in vec) + "]"


class TenantRepositoryProtocol(Protocol):
    """Repository interface shared by Postgres and in-memory test fakes."""

    def get_business_profile(self, user_id: int) -> dict[str, Any] | None: ...
    def list_products(self, user_id: int) -> list[dict[str, Any]]: ...
    def get_recent_daily_summaries(self, user_id: int, days: int = 30) -> list[dict[str, Any]]: ...
    def upsert_knowledge_chunk(
        self,
        user_id: int,
        source_type: str,
        source_key: str,
        content: str,
        metadata: dict[str, Any],
        embedding: list[float],
    ) -> None: ...
    def prune_stale_chunks(self, user_id: int, valid_keys: list[tuple[str, str]]) -> int: ...
    def search_knowledge_chunks(
        self, user_id: int, query_embedding: list[float], top_k: int = 5
    ) -> list[dict[str, Any]]: ...
    def get_sales_summary(self, user_id: int, start_date: str, end_date: str) -> dict[str, Any]: ...
    def get_top_products(
        self, user_id: int, start_date: str, end_date: str, limit: int = 5
    ) -> list[dict[str, Any]]: ...
    def get_open_days_status(self, user_id: int, month: str) -> list[dict[str, Any]]: ...
    def log_copilot_audit(
        self,
        user_id: int,
        guard_label: str,
        guard_score: float,
        guard_layer: str,
        tools_called: list[str],
        latency_ms: int,
    ) -> None: ...


class PostgresTenantRepository:
    """Production PostgreSQL + pgvector repository enforcing WHERE user_id = %s on every query."""

    def __init__(self, database_url: str, db_ssl: str = "auto"):
        self.conninfo = _resolve_conninfo(database_url, db_ssl)
        self._pool: ConnectionPool | None = None

    def _get_pool(self) -> ConnectionPool:
        if self._pool is None:
            def _configure(conn):
                register_vector(conn)

            self._pool = ConnectionPool(
                conninfo=self.conninfo,
                min_size=1,
                max_size=5,
                timeout=10.0,
                configure=_configure,
                kwargs={"row_factory": dict_row},
            )
        return self._pool

    @contextmanager
    def _conn(self) -> Iterator[Any]:
        with self._get_pool().connection() as conn:
            yield conn

    def ping(self) -> bool:
        with self._conn() as conn:
            conn.execute("SELECT 1")
        return True

    def close(self) -> None:
        if self._pool is not None:
            self._pool.close()
            self._pool = None

    def get_business_profile(self, user_id: int) -> dict[str, Any] | None:
        with self._conn() as conn:
            row = conn.execute(
                """
                SELECT u.business_name,
                       COALESCE(bp.industry, '') AS industry,
                       COALESCE(bp.description, '') AS description,
                       COALESCE(bp.operating_hours, '') AS operating_hours,
                       COALESCE(bp.policies, '') AS policies,
                       COALESCE(bp.notes, '') AS notes
                FROM users u
                LEFT JOIN business_profiles bp ON bp.user_id = u.id
                WHERE u.id = %s
                """,
                (user_id,),
            ).fetchone()
            return dict(row) if row else None

    def list_products(self, user_id: int) -> list[dict[str, Any]]:
        with self._conn() as conn:
            rows = conn.execute(
                """
                SELECT id, name, masa, price::float AS price, is_small
                FROM products
                WHERE user_id = %s
                ORDER BY id ASC
                """,
                (user_id,),
            ).fetchall()
            return [dict(r) for r in rows]

    def get_recent_daily_summaries(self, user_id: int, days: int = 30) -> list[dict[str, Any]]:
        with self._conn() as conn:
            rows = conn.execute(
                """
                SELECT business_day::text AS business_day,
                       COUNT(*)::int AS orders_count,
                       COALESCE(SUM(total), 0)::float AS total_sales,
                       SUM(CASE WHEN is_delivery THEN 1 ELSE 0 END)::int AS delivery_orders
                FROM orders
                WHERE user_id = %s
                  AND business_day >= CURRENT_DATE - (%s * INTERVAL '1 day')
                GROUP BY business_day
                ORDER BY business_day DESC
                """,
                (user_id, days),
            ).fetchall()
            return [dict(r) for r in rows]

    def upsert_knowledge_chunk(
        self,
        user_id: int,
        source_type: str,
        source_key: str,
        content: str,
        metadata: dict[str, Any],
        embedding: list[float],
    ) -> None:
        vec_literal = _format_vector(embedding)
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO business_knowledge_chunks
                  (user_id, source_type, source_key, content, metadata, embedding)
                VALUES (%s, %s, %s, %s, %s::jsonb, %s::vector)
                ON CONFLICT (user_id, source_type, source_key)
                DO UPDATE SET
                  content = EXCLUDED.content,
                  metadata = EXCLUDED.metadata,
                  embedding = EXCLUDED.embedding,
                  updated_at = NOW()
                """,
                (user_id, source_type, source_key, content, json.dumps(metadata), vec_literal),
            )

    def prune_stale_chunks(self, user_id: int, valid_keys: list[tuple[str, str]]) -> int:
        with self._conn() as conn:
            if not valid_keys:
                cur = conn.execute(
                    "DELETE FROM business_knowledge_chunks WHERE user_id = %s",
                    (user_id,),
                )
                return cur.rowcount or 0
            valid_pairs = [f"{st}::{sk}" for st, sk in valid_keys]
            cur = conn.execute(
                """
                DELETE FROM business_knowledge_chunks
                WHERE user_id = %s
                  AND NOT ((source_type || '::' || source_key) = ANY(%s::text[]))
                """,
                (user_id, valid_pairs),
            )
            return cur.rowcount or 0

    def search_knowledge_chunks(
        self, user_id: int, query_embedding: list[float], top_k: int = 5
    ) -> list[dict[str, Any]]:
        vec_literal = _format_vector(query_embedding)
        with self._conn() as conn:
            rows = conn.execute(
                """
                SELECT source_type,
                       source_key,
                       content,
                       metadata,
                       (1 - (embedding <=> %s::vector))::float AS similarity
                FROM business_knowledge_chunks
                WHERE user_id = %s
                ORDER BY embedding <=> %s::vector
                LIMIT %s
                """,
                (vec_literal, user_id, vec_literal, top_k),
            ).fetchall()
            return [dict(r) for r in rows]

    def get_sales_summary(self, user_id: int, start_date: str, end_date: str) -> dict[str, Any]:
        with self._conn() as conn:
            totals = conn.execute(
                """
                SELECT COUNT(*)::int AS orders_count,
                       COALESCE(SUM(total), 0)::float AS total_sales,
                       COALESCE(AVG(total), 0)::float AS avg_ticket,
                       COALESCE(SUM(CASE WHEN is_delivery THEN total ELSE 0 END), 0)::float AS delivery_sales,
                       COALESCE(SUM(CASE WHEN NOT is_delivery THEN total ELSE 0 END), 0)::float AS local_sales,
                       COALESCE(SUM(delivery_cost), 0)::float AS delivery_fees
                FROM orders
                WHERE user_id = %s
                  AND business_day BETWEEN %s::date AND %s::date
                """,
                (user_id, start_date, end_date),
            ).fetchone()
            daily = conn.execute(
                """
                SELECT business_day::text AS business_day,
                       COUNT(*)::int AS orders_count,
                       COALESCE(SUM(total), 0)::float AS total_sales
                FROM orders
                WHERE user_id = %s
                  AND business_day BETWEEN %s::date AND %s::date
                GROUP BY business_day
                ORDER BY business_day ASC
                """,
                (user_id, start_date, end_date),
            ).fetchall()
            res = dict(totals or {})
            res["start_date"] = start_date
            res["end_date"] = end_date
            res["daily_breakdown"] = [dict(d) for d in daily]
            return res

    def get_top_products(
        self, user_id: int, start_date: str, end_date: str, limit: int = 5
    ) -> list[dict[str, Any]]:
        with self._conn() as conn:
            rows = conn.execute(
                """
                SELECT p.id AS product_id,
                       p.name,
                       p.masa,
                       COALESCE(SUM(oi.quantity), 0)::int AS total_quantity,
                       COALESCE(SUM(oi.line_total), 0)::float AS total_revenue
                FROM order_items oi
                JOIN orders o ON o.id = oi.order_id
                JOIN products p ON p.id = oi.product_id
                WHERE o.user_id = %s
                  AND o.business_day BETWEEN %s::date AND %s::date
                GROUP BY p.id, p.name, p.masa
                ORDER BY total_revenue DESC, total_quantity DESC
                LIMIT %s
                """,
                (user_id, start_date, end_date, limit),
            ).fetchall()
            return [dict(r) for r in rows]

    def get_open_days_status(self, user_id: int, month: str) -> list[dict[str, Any]]:
        with self._conn() as conn:
            rows = conn.execute(
                """
                SELECT date::text AS date, is_open
                FROM open_days
                WHERE user_id = %s
                  AND TO_CHAR(date, 'YYYY-MM') = %s
                ORDER BY date ASC
                """,
                (user_id, month),
            ).fetchall()
            return [dict(r) for r in rows]

    def log_copilot_audit(
        self,
        user_id: int,
        guard_label: str,
        guard_score: float,
        guard_layer: str,
        tools_called: list[str],
        latency_ms: int,
    ) -> None:
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO copilot_audit_logs
                  (user_id, guard_label, guard_score, guard_layer, tools_called, latency_ms)
                VALUES (%s, %s, %s, %s, %s::jsonb, %s)
                """,
                (user_id, guard_label, guard_score, guard_layer, json.dumps(tools_called), latency_ms),
            )


class FakeTenantRepository:
    """In-memory multi-tenant repository for offline unit tests and CI evals."""

    def __init__(self):
        self.profiles: dict[int, dict[str, Any]] = {}
        self.products: dict[int, list[dict[str, Any]]] = {}
        self.orders: dict[int, list[dict[str, Any]]] = {}
        self.open_days: dict[int, list[dict[str, Any]]] = {}
        self.chunks: list[dict[str, Any]] = []
        self.audit_logs: list[dict[str, Any]] = []

    def get_business_profile(self, user_id: int) -> dict[str, Any] | None:
        return self.profiles.get(user_id)

    def list_products(self, user_id: int) -> list[dict[str, Any]]:
        return list(self.products.get(user_id, []))

    def get_recent_daily_summaries(self, user_id: int, days: int = 30) -> list[dict[str, Any]]:
        by_day: dict[str, dict[str, Any]] = {}
        for o in self.orders.get(user_id, []):
            d = o["business_day"]
            entry = by_day.setdefault(
                d, {"business_day": d, "orders_count": 0, "total_sales": 0.0, "delivery_orders": 0}
            )
            entry["orders_count"] += 1
            entry["total_sales"] = round(entry["total_sales"] + float(o["total"]), 2)
            if o.get("is_delivery"):
                entry["delivery_orders"] += 1
        return sorted(by_day.values(), key=lambda x: x["business_day"], reverse=True)[:days]

    def upsert_knowledge_chunk(
        self,
        user_id: int,
        source_type: str,
        source_key: str,
        content: str,
        metadata: dict[str, Any],
        embedding: list[float],
    ) -> None:
        for ch in self.chunks:
            if (
                ch["user_id"] == user_id
                and ch["source_type"] == source_type
                and ch["source_key"] == source_key
            ):
                ch["content"] = content
                ch["metadata"] = metadata
                ch["embedding"] = embedding
                return
        self.chunks.append(
            {
                "user_id": user_id,
                "source_type": source_type,
                "source_key": source_key,
                "content": content,
                "metadata": metadata,
                "embedding": embedding,
            }
        )

    def prune_stale_chunks(self, user_id: int, valid_keys: list[tuple[str, str]]) -> int:
        valid_set = set(valid_keys)
        before = len(self.chunks)
        self.chunks = [
            c
            for c in self.chunks
            if c["user_id"] != user_id or (c["source_type"], c["source_key"]) in valid_set
        ]
        return before - len(self.chunks)

    @staticmethod
    def _cosine(a: list[float], b: list[float]) -> float:
        dot = sum(x * y for x, y in zip(a, b))
        na = math.sqrt(sum(x * x for x in a))
        nb = math.sqrt(sum(y * y for y in b))
        if na == 0.0 or nb == 0.0:
            return 0.0
        return dot / (na * nb)

    def search_knowledge_chunks(
        self, user_id: int, query_embedding: list[float], top_k: int = 5
    ) -> list[dict[str, Any]]:
        scoped = [c for c in self.chunks if c["user_id"] == user_id]
        scored = []
        for c in scoped:
            sim = self._cosine(query_embedding, c["embedding"])
            scored.append(
                {
                    "source_type": c["source_type"],
                    "source_key": c["source_key"],
                    "content": c["content"],
                    "metadata": c["metadata"],
                    "similarity": round(sim, 4),
                }
            )
        scored.sort(key=lambda x: x["similarity"], reverse=True)
        return scored[:top_k]

    def get_sales_summary(self, user_id: int, start_date: str, end_date: str) -> dict[str, Any]:
        orders = [
            o
            for o in self.orders.get(user_id, [])
            if start_date <= o["business_day"] <= end_date
        ]
        count = len(orders)
        total = round(sum(float(o["total"]) for o in orders), 2)
        delivery = round(sum(float(o["total"]) for o in orders if o.get("is_delivery")), 2)
        local = round(sum(float(o["total"]) for o in orders if not o.get("is_delivery")), 2)
        fees = round(sum(float(o.get("delivery_cost", 0.0)) for o in orders), 2)
        avg = round(total / count, 2) if count else 0.0
        by_day: dict[str, dict[str, Any]] = {}
        for o in orders:
            d = o["business_day"]
            row = by_day.setdefault(d, {"business_day": d, "orders_count": 0, "total_sales": 0.0})
            row["orders_count"] += 1
            row["total_sales"] = round(row["total_sales"] + float(o["total"]), 2)
        return {
            "start_date": start_date,
            "end_date": end_date,
            "orders_count": count,
            "total_sales": total,
            "avg_ticket": avg,
            "delivery_sales": delivery,
            "local_sales": local,
            "delivery_fees": fees,
            "daily_breakdown": sorted(by_day.values(), key=lambda x: x["business_day"]),
        }

    def get_top_products(
        self, user_id: int, start_date: str, end_date: str, limit: int = 5
    ) -> list[dict[str, Any]]:
        orders = [
            o
            for o in self.orders.get(user_id, [])
            if start_date <= o["business_day"] <= end_date
        ]
        prod_lookup = {p["id"]: p for p in self.products.get(user_id, [])}
        agg: dict[int, dict[str, Any]] = {}
        for o in orders:
            for it in o.get("items", []):
                pid = it["product_id"]
                p = prod_lookup.get(pid, {"name": f"Product #{pid}", "masa": None})
                row = agg.setdefault(
                    pid,
                    {
                        "product_id": pid,
                        "name": p["name"],
                        "masa": p.get("masa"),
                        "total_quantity": 0,
                        "total_revenue": 0.0,
                    },
                )
                row["total_quantity"] += int(it["quantity"])
                row["total_revenue"] = round(row["total_revenue"] + float(it["line_total"]), 2)
        ranked = sorted(
            agg.values(),
            key=lambda x: (x["total_revenue"], x["total_quantity"]),
            reverse=True,
        )
        return ranked[:limit]

    def get_open_days_status(self, user_id: int, month: str) -> list[dict[str, Any]]:
        return [
            d
            for d in sorted(self.open_days.get(user_id, []), key=lambda x: x["date"])
            if d["date"].startswith(month)
        ]

    def log_copilot_audit(
        self,
        user_id: int,
        guard_label: str,
        guard_score: float,
        guard_layer: str,
        tools_called: list[str],
        latency_ms: int,
    ) -> None:
        self.audit_logs.append(
            {
                "user_id": user_id,
                "guard_label": guard_label,
                "guard_score": guard_score,
                "guard_layer": guard_layer,
                "tools_called": tools_called,
                "latency_ms": latency_ms,
            }
        )
