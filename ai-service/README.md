# ADIA AI Service — FastAPI Agentic Copilot, Shared ONNX Guard & FinOps

Python 3.12 + FastAPI + Pydantic v2 microservice deployed on **Google Cloud Run** (`adia-dev`, `--no-allow-unauthenticated`, `min-instances 0`, `max-instances 1`, `1 GiB` RAM) within a strict **&lt; $1.00/month** budget.

## Architecture Highlights

- **`app/security.py` & `app/rate_limit.py`**: UTF-8 constant-time `hmac.compare_digest` on `X-Internal-Auth`, auth-fail IP throttle (`10/m`), `OrderedDict` sliding-window limiter (`max_keys = 5,000`), rightmost `X-Forwarded-For` extraction in `production`, and `64 KB` body cap blocking streamed `chunked` bypasses (`413`).
- **`app/guard/harness.py`**: 3-layer prompt-injection defense combining ES/EN lexical rules, trained `models/prompt_guard_head.onnx` (`231.8 KB`), and multi-turn `history_smuggling` scanning—running at **$0** before budget reservation.
- **`app/embeddings/provider.py` & `app/indexing/indexer.py`**: Single shared `384d` multilingual ONNX encoder (`fastembed`), `pgvector` HNSW cosine indexing, and multi-tenant `prune_stale_chunks()`.
- **`app/finops.py`**: Fail-closed `FinOpsBudgetGuard` (`reserve_chat` under `threading.Lock` + `try/finally reconcile`), enforcing `80` req/day global, `25`/user, `$0.90/mo` soft cap, `1024` max output tokens, `3` hops, and `5` tool calls.
- **`app/agent/orchestrator.py` & `app/tools/business_tools.py`**: `google-genai` Interactions API loop + 5 read-only SQL/RAG tools + `verify_numeric_grounding()`.

## Commands

```bash
cp .env.example .env
pip install -r requirements.txt
pytest tests -v                         # 26/26 tests
uvicorn app.main:app --port 8080        # local server
```

Production deployment to Cloud Run uses `deploy-cloudrun.ps1` / `deploy-cloudrun.sh` (reading `DATABASE_URL`, `GEMINI_API_KEY`, and `INTERNAL_SERVICE_SECRET` from environment variables).
