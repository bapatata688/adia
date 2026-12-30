"""FastAPI entrypoint for ADIA v2.5 Agentic Business Copilot microservice."""

from __future__ import annotations

import time
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.responses import JSONResponse

from app.agent.orchestrator import CopilotOrchestrator, LLMUpstreamError, build_llm_provider
from app.config import Settings, get_settings
from app.db import PostgresTenantRepository
from app.embeddings.provider import build_embedding_provider
from app.finops import FinOpsBudgetError, FinOpsBudgetGuard, estimate_input_tokens
from app.guard.harness import PromptGuardHarness
from app.indexing.indexer import KnowledgeIndexer
from app.rate_limit import SlidingWindowRateLimiter, extract_client_ip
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
    settings_override: Settings | None = None,
) -> FastAPI:
    """Application factory supporting dependency overrides in unit tests and evals."""
    settings = settings_override or get_settings()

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
    fallback_models = [
        m.strip() for m in settings.gemini_fallback_models.split(",") if m.strip()
    ]
    llm_provider = llm_override or build_llm_provider(
        provider_name=settings.llm_provider,
        api_key=settings.gemini_api_key,
        model=settings.gemini_model,
        max_output_tokens=settings.gemini_max_output_tokens,
        timeout_seconds=settings.gemini_timeout_seconds,
        max_hops=settings.gemini_max_hops,
        max_tool_calls_per_request=settings.gemini_max_tool_calls_per_request,
        fallback_models=fallback_models,
    )
    orchestrator = CopilotOrchestrator(
        repo=repo,
        guard=guard,
        toolbox=toolbox,
        llm_provider=llm_provider,
        timezone_name=settings.timezone,
    )
    rate_limiter = SlidingWindowRateLimiter(max_keys=5000)
    budget_guard = FinOpsBudgetGuard(
        timezone_name=settings.timezone,
        daily_global_request_cap=settings.ai_daily_global_request_cap,
        daily_user_request_cap=settings.ai_daily_user_request_cap,
        daily_global_token_cap=settings.ai_daily_global_token_cap,
        daily_user_token_cap=settings.ai_daily_user_token_cap,
        monthly_cost_cap_usd=settings.ai_monthly_cost_cap_usd,
        est_input_cost_per_1m=settings.gemini_est_input_cost_per_1m,
        est_output_cost_per_1m=settings.gemini_est_output_cost_per_1m,
        daily_index_user_cap=settings.ai_daily_index_user_cap,
    )

    app.state.settings = settings
    app.state.rate_limiter = rate_limiter
    app.state.budget_guard = budget_guard
    app.state.repo = repo
    app.state.guard = guard
    app.state.toolbox = toolbox
    app.state.indexer = indexer
    app.state.orchestrator = orchestrator

    @app.middleware("http")
    async def enforce_body_size_limit(request: Request, call_next):
        content_length = request.headers.get("content-length")
        if content_length is not None:
            try:
                parsed_len = int(content_length)
            except ValueError:
                return JSONResponse(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    content={"detail": "Invalid Content-Length header"},
                )
            if parsed_len < 0:
                return JSONResponse(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    content={"detail": "Invalid Content-Length header"},
                )
            if parsed_len > settings.ai_max_body_bytes:
                return JSONResponse(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    content={"detail": "Request payload too large"},
                )

        chunks: list[bytes] = []
        total_bytes = 0
        async for chunk in request.stream():
            total_bytes += len(chunk)
            if total_bytes > settings.ai_max_body_bytes:
                return JSONResponse(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    content={"detail": "Request payload too large"},
                )
            chunks.append(chunk)

        request._body = b"".join(chunks)
        return await call_next(request)

    @app.middleware("http")
    async def add_security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/health")
    def health(request: Request):
        client_ip = extract_client_ip(request, settings.app_env)
        rate_limiter.enforce(
            f"health_ip:{client_ip}",
            limit=settings.ai_health_ip_rpm,
            window_seconds=60,
            detail="Health check rate limit exceeded",
        )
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
        rate_limiter.enforce(
            "guard_global",
            limit=settings.ai_guard_global_rpm,
            window_seconds=60,
            detail="Guard check rate limit exceeded",
        )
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
        rate_limiter.enforce(
            f"index_user:{payload.user_id}",
            limit=settings.ai_index_user_rpm,
            window_seconds=60,
            detail="Index user rate limit exceeded",
        )
        rate_limiter.enforce(
            "index_global",
            limit=settings.ai_index_global_rpm,
            window_seconds=60,
            detail="Index global rate limit exceeded",
        )
        try:
            budget_guard.check_and_record_index(payload.user_id)
        except FinOpsBudgetError as exc:
            headers = {"Retry-After": str(exc.retry_after)} if exc.retry_after else None
            raise HTTPException(
                status_code=exc.status_code,
                detail=exc.detail,
                headers=headers,
            ) from None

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
        rate_limiter.enforce(
            f"chat_user:{payload.user_id}",
            limit=settings.ai_chat_user_rpm,
            window_seconds=60,
            detail="Chat user rate limit exceeded",
        )
        rate_limiter.enforce(
            "chat_global",
            limit=settings.ai_chat_global_rpm,
            window_seconds=60,
            detail="Chat global rate limit exceeded",
        )

        total_input_chars = len(payload.message) + sum(
            len(h.content) for h in payload.history
        )
        if total_input_chars > settings.ai_max_total_input_chars:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=(
                    f"Total prompt and history length ({total_input_chars} chars) "
                    f"exceeds maximum {settings.ai_max_total_input_chars} characters."
                ),
            )

        t0 = time.perf_counter()
        verdict, cached_embedding = orchestrator.evaluate_guard(payload)
        print(
            f"[chat] guard label={verdict.label} layer={verdict.layer} "
            f"ms={int((time.perf_counter() - t0) * 1000)}",
            flush=True,
        )
        if verdict.label == "INJECTION":
            ms = int((time.perf_counter() - t0) * 1000)
            return orchestrator.build_guard_blocked_response(payload, verdict, ms)

        est_input_tokens = estimate_input_tokens(payload.message, payload.history)
        try:
            reservation = budget_guard.reserve_chat(
                user_id=payload.user_id,
                estimated_input_tokens=est_input_tokens,
                max_output_tokens=settings.gemini_max_output_tokens,
            )
        except FinOpsBudgetError as exc:
            headers = {"Retry-After": str(exc.retry_after)} if exc.retry_after else None
            raise HTTPException(
                status_code=exc.status_code,
                detail=exc.detail,
                headers=headers,
            ) from None

        actual_in = 0
        actual_out = 0
        try:
            response, usage = orchestrator.run_after_guard(
                payload, verdict, cached_embedding, t0=t0
            )
            actual_in = usage["input_tokens"]
            actual_out = usage["output_tokens"]
            return response
        except LLMUpstreamError as exc:
            headers = {"Retry-After": str(exc.retry_after)} if exc.retry_after else None
            raise HTTPException(
                status_code=exc.status_code,
                detail=exc.detail,
                headers=headers,
            ) from None
        finally:
            budget_guard.reconcile(reservation, actual_in, actual_out)

    return app


app = create_app()
