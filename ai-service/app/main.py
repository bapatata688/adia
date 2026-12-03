"""FastAPI entrypoint for ADIA v2.5 Agentic Business Copilot microservice."""

from __future__ import annotations

import time
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI

from app.agent.orchestrator import CopilotOrchestrator, build_llm_provider
from app.config import get_settings
from app.db import PostgresTenantRepository
from app.embeddings.provider import build_embedding_provider
from app.guard.harness import PromptGuardHarness
from app.indexing.indexer import KnowledgeIndexer
from app.schemas import (
    ChatRequest,
    ChatResponse,
    GuardCheckRequest,
    GuardCheckResponse,
    IndexRequest,
    IndexResponse,
)
from app.security import verify_internal_auth
from app.tools.business_tools import BusinessToolbox


def create_app(
    repo_override=None,
    embedding_override=None,
    llm_override=None,
    guard_override=None,
) -> FastAPI:
    """Application factory supporting dependency overrides in unit tests and evals."""
    settings = get_settings()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        if repo_override is None:
            settings.validate_runtime_secrets()
        yield
        if hasattr(repo, "close"):
            repo.close()

    app = FastAPI(
        title="ADIA v2.5.1 Agentic Copilot AI Service",
        version="2.5.1",
        lifespan=lifespan,
    )

    repo = repo_override or PostgresTenantRepository(
        database_url=settings.database_url,
        db_ssl=settings.db_ssl,
    )
    embedding_provider = embedding_override or build_embedding_provider(
        provider_name=settings.embedding_provider,
        onnx_model=settings.onnx_embedding_model,
        gemini_api_key=settings.gemini_api_key,
    )
    guard = guard_override or PromptGuardHarness(
        embedding_provider=embedding_provider,
        mode=settings.guard_mode,
        head_onnx_path=settings.guard_head_onnx_path,
        hf_repo=settings.guard_hf_repo,
        threshold=settings.guard_threshold,
    )
    toolbox = BusinessToolbox(repo=repo, embedding_provider=embedding_provider)
    indexer = KnowledgeIndexer(repo=repo, embedding_provider=embedding_provider)
    llm_provider = llm_override or build_llm_provider(
        provider_name=settings.llm_provider,
        api_key=settings.gemini_api_key,
        model=settings.gemini_model,
    )
    orchestrator = CopilotOrchestrator(
        repo=repo,
        guard=guard,
        toolbox=toolbox,
        llm_provider=llm_provider,
        timezone_name=settings.timezone,
    )

    app.state.repo = repo
    app.state.guard = guard
    app.state.toolbox = toolbox
    app.state.indexer = indexer
    app.state.orchestrator = orchestrator

    @app.get("/health")
    def health():
        db_status = "skipped"
        if hasattr(repo, "ping"):
            try:
                repo.ping()
                db_status = "connected"
            except Exception:
                db_status = "disconnected"
        return {
            "status": "OK",
            "service": "ADIA AI Service",
            "version": "2.5.1",
            "llm_provider": settings.llm_provider,
            "embedding_provider": embedding_provider.name,
            "guard_mode": settings.guard_mode,
            "database": db_status,
        }

    @app.post(
        "/v1/guard/check",
        response_model=GuardCheckResponse,
        dependencies=[Depends(verify_internal_auth)],
    )
    def guard_check(payload: GuardCheckRequest):
        t0 = time.perf_counter()
        verdict, _ = guard.evaluate(payload.text)
        ms = int((time.perf_counter() - t0) * 1000)
        return GuardCheckResponse(verdict=verdict, latency_ms=ms)

    @app.post(
        "/v1/index",
        response_model=IndexResponse,
        dependencies=[Depends(verify_internal_auth)],
    )
    def index_tenant(payload: IndexRequest):
        t0 = time.perf_counter()
        count = indexer.index_tenant(user_id=payload.user_id)
        ms = int((time.perf_counter() - t0) * 1000)
        return IndexResponse(
            user_id=payload.user_id,
            chunks_indexed=count,
            embedding_provider=embedding_provider.name,
            embedding_dim=embedding_provider.dim,
            latency_ms=ms,
        )

    @app.post(
        "/v1/chat",
        response_model=ChatResponse,
        dependencies=[Depends(verify_internal_auth)],
    )
    def chat(payload: ChatRequest):
        return orchestrator.handle_chat(payload)

    return app


app = create_app()
