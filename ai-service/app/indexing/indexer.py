"""OLTP-to-pgvector indexer syncing business profile, catalog, and summaries per tenant."""

from __future__ import annotations

from typing import Any

from app.db import TenantRepositoryProtocol
from app.embeddings.provider import EmbeddingProvider


def build_tenant_chunks(
    profile: dict[str, Any] | None,
    products: list[dict[str, Any]],
    summaries: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Build deterministic semantic chunks from a tenant's OLTP state."""
    chunks: list[dict[str, Any]] = []

    if profile:
        bname = profile.get("business_name") or "ADIA Business"
        industry = profile.get("industry") or "General Retail / Food Service"
        desc = profile.get("description") or ""
        hours = profile.get("operating_hours") or ""
        policies = profile.get("policies") or ""
        notes = profile.get("notes") or ""

        profile_text = (
            f"Business Name: {bname}. Industry / Giro de negocio: {industry}. "
            f"Description: {desc}. Operating hours / Horarios: {hours}. "
            f"Policies / Políticas: {policies}. Operational notes: {notes}."
        ).strip()
        chunks.append(
            {
                "source_type": "profile",
                "source_key": "main_profile",
                "content": profile_text,
                "metadata": {"business_name": bname, "industry": industry},
            }
        )

    if products:
        catalog_lines = []
        for p in products:
            masa_txt = f" ({p['masa']})" if p.get("masa") else ""
            promo_txt = " [eligible for 3x$1.00 promo]" if p.get("is_small") else ""
            catalog_lines.append(
                f"#{p['id']} {p['name']}{masa_txt}: ${float(p['price']):.2f}{promo_txt}"
            )
        chunks.append(
            {
                "source_type": "product",
                "source_key": "catalog_overview",
                "content": "Active product catalog / Catálogo de productos: "
                + "; ".join(catalog_lines),
                "metadata": {"product_count": len(products)},
            }
        )
        for p in products:
            masa_txt = f", variant/masa: {p['masa']}" if p.get("masa") else ""
            promo_txt = (
                "Eligible for cross-item 3x$1.00 small-item bundle promo."
                if p.get("is_small")
                else "Standard regular-priced item."
            )
            chunks.append(
                {
                    "source_type": "product",
                    "source_key": f"product_{p['id']}",
                    "content": (
                        f"Product #{p['id']}: {p['name']}{masa_txt}. "
                        f"Unit price: ${float(p['price']):.2f}. {promo_txt}"
                    ),
                    "metadata": {"product_id": p["id"], "is_small": bool(p.get("is_small"))},
                }
            )

    if summaries:
        summary_lines = [
            f"{s['business_day']}: {s['orders_count']} orders, ${float(s['total_sales']):.2f} sales "
            f"({s['delivery_orders']} delivery)"
            for s in summaries[:14]
        ]
        chunks.append(
            {
                "source_type": "daily_summary",
                "source_key": "recent_14d",
                "content": "Recent 14-day sales activity / Resumen de ventas recientes: "
                + " | ".join(summary_lines),
                "metadata": {"days": len(summaries[:14])},
            }
        )

    return chunks


class KnowledgeIndexer:
    """Indexes tenant OLTP records into Neon pgvector business_knowledge_chunks."""

    def __init__(
        self,
        repo: TenantRepositoryProtocol,
        embedding_provider: EmbeddingProvider,
    ):
        self.repo = repo
        self.embedding_provider = embedding_provider

    def index_tenant(self, user_id: int) -> int:
        profile = self.repo.get_business_profile(user_id=user_id)
        products = self.repo.list_products(user_id=user_id)
        summaries = self.repo.get_recent_daily_summaries(user_id=user_id, days=30)
        chunks = build_tenant_chunks(profile, products, summaries)
        if not chunks:
            self.repo.prune_stale_chunks(user_id=user_id, valid_keys=[])
            return 0

        vectors = self.embedding_provider.embed_documents([c["content"] for c in chunks])
        for chunk, vec in zip(chunks, vectors):
            self.repo.upsert_knowledge_chunk(
                user_id=user_id,
                source_type=chunk["source_type"],
                source_key=chunk["source_key"],
                content=chunk["content"],
                metadata=chunk["metadata"],
                embedding=vec,
            )
        self.repo.prune_stale_chunks(
            user_id=user_id,
            valid_keys=[(c["source_type"], c["source_key"]) for c in chunks],
        )
        return len(chunks)
