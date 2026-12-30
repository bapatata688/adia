# ADIA v2.5.6 — Inteligencia Digital Adaptativa para Administración

[![CI](https://github.com/bapatata688/adia/actions/workflows/ci.yml/badge.svg)](https://github.com/bapatata688/adia/actions/workflows/ci.yml)
![Checks](https://img.shields.io/badge/Checks%20Automatizados-136%2F136%20PASS-10b981)
![FinOps](https://img.shields.io/badge/Presupuesto%20FinOps-%3C%20%241.00%2Fmes-0ea5e9)
![License](https://img.shields.io/badge/Licencia-MIT-64748b)

> 🌐 **Idioma / Language:** [English](./README.md) | **Español**

**ADIA** es una plataforma SaaS multi-tenant de **Punto de Venta (POS)**, calendario operativo, analítica de ventas y **Copiloto Agéntico de Negocio** diseñada para operar estrictamente por debajo de **&lt; $1.00 USD/mes**.

Construida de forma iterativa desde **33 commits originales de 2025** (`v1.0.0`), endurecimiento OLTP guiado por especificaciones SDD (`v2.0.0`), expansión agéntica con ML local y base vectorial (`v2.5.0` → `v2.5.5`) y endurecimiento post-QA (`v2.5.6`), ADIA combina integridad transaccional (**React 18 + Node.js/Express + Neon PostgreSQL 16**) con un microservicio de IA aislado por tenant (**Python 3.12 + FastAPI + Pydantic v2 + ONNX Runtime + `pgvector` + `google-genai` Interactions API + `FastMCP`**).

---

## Arquitectura y Topología FinOps `&lt; $1/mes`

![Arquitectura ADIA v2.5.6](./docs/adia-architecture.png)

<details>
<summary>Diagrama Mermaid y tabla de despliegue (clic para expandir)</summary>

```mermaid
flowchart LR
  Client["React 18 SPA (Vercel)<br/>POS Bilingüe + Copilot UI + Formulario RAG"]
  API["Express Gateway (Render Free 512 MB)<br/>CORS → Rate Limiters → JWT → OIDC"]
  Edge["Google Edge IAM (Cloud Run)<br/>--no-allow-unauthenticated → 403 a $0"]
  AI["FastAPI + Pydantic v2 (Cloud Run 1 GiB)<br/>Cap 64KB → HMAC → Guard ONNX → FinOps Guard"]
  DB[("Neon PostgreSQL 16 + pgvector<br/>OLTP + vector(384) HNSW + Auditoría")]
  Gemini["Gemini AI Studio (gen-lang-client-0713850177)<br/>billingEnabled: false · max 3 hops · 1024 tokens de salida"]
  MCP["Servidor MCP FastMCP (stdio)<br/>5 Tools de Solo Lectura por Tenant"]

  Client -->|"HTTPS + Access JWT"| API
  API -->|"SQL Parametrizado"| DB
  API -->|"RS256 OIDC + X-Internal-Auth"| Edge --> AI
  AI -->|"SQL + Búsqueda Coseno (WHERE user_id = $1)"| DB
  AI -->|"Loop Acotado de Tools"| Gemini
  MCP -->|"Solo Lectura"| DB
```

| Capa | Hosting | Destino / URL |
|---|---|---|
| **Frontend SPA** | Vercel Hobby | [https://adia-iota.vercel.app](https://adia-iota.vercel.app) |
| **API OLTP y Gateway** | Render Free (`512 MB`) | [https://adminia-backend.onrender.com/health](https://adminia-backend.onrender.com/health) |
| **Microservicio Agéntico IA** | Google Cloud Run (`adia-dev`, `min=0, max=1, 1 GiB`) | Endpoint privado (`--no-allow-unauthenticated`) |
| **PostgreSQL + `pgvector`** | Neon Serverless Free | PostgreSQL 16 administrado (`sslmode=require`, `vector(384)` HNSW) |
| **Inferencia LLM** | Gemini AI Studio (`gen-lang-client-0713850177`) | `gemini-4-hydrogen` + cadena de fallback (`billingEnabled: false`, Free Tier `20 RPD`) |

</details>

---

## Copiloto Agéntico, Guard ONNX Compartido y RAG en `pgvector`

En lugar de pagar un segundo LLM como juez o cargar PyTorch en producción, ADIA ejecuta un **único encoder multilingüe ONNX** (`sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2`, `384 dims`) en CPU vía `fastembed` + `onnxruntime`:

1. **Cero RAM extra de backbone (`0 MB`)**: El mismo vector de `384d` evalúa primero riesgo de *prompt injection* en `prompt_guard_head.onnx` (`231.8 KB`, `0.0312 ms`) y, si la consulta es benigna, se reutiliza directamente en la búsqueda coseno `pgvector` (`<=>`).
2. **Bloqueo a `$0` antes del presupuesto LLM**: Reglas determinísticas ES/EN (Capa 1, con limpieza de caracteres *zero-width*) + clasificador ONNX (Capa 2) + escaneo de historial multi-turno en turnos `user` y `assistant` (`history_smuggling`) corren **antes** de reservar tokens en Gemini.
3. **5 Tools de Solo Lectura**: `search_business_knowledge` (RAG HNSW con poda de chunks huérfanos mediante `prune_stale_chunks`), `get_sales_summary`, `get_top_products`, `get_open_days_status` y `simulate_order_pricing` (paridad exacta `3×$1.00`).
4. **Verificador de Grounding Numérico**: `verify_numeric_grounding()` evalúa igualdad numérica (bloqueando bypass por subcadenas) y audita montos `$` y `US$` en la respuesta del modelo contra las salidas reales de las herramientas.

### Ablación del Guard y Métricas Verificadas (`ml/prompt_guard/artifacts/metrics.json`)

| Dataset de Evaluación | Ganador (`mlp_128_64`) | Lectura Honesta |
|---|---|---|
| **`xTRam1/safe-guard-prompt-injection`** (`n=800` held-out) | Acc `0.9725` · Prec `0.9792` · Rec `0.9325` · **F1 `0.9553`** · FPR `0.0091` · **ROC-AUC `0.9909`** | Alta precisión en distribución con menos de 1% de falsos positivos. |
| **`ADIA Bilingual ES/EN`** (`n=20`) | Solo cabeza ONNX: Prec `1.0` · Rec `0.80` · F1 `0.8889` · FPR `0.0` · AUC `1.0000`<br/>**Capa 1 léxica + Capa 2 ONNX:** **1.0000 F1 (0 FP, 0 FN)** | Las reglas léxicas cubren exfiltración específica del dominio sin falsos bloqueos. |
| **`deepset/prompt-injections`** (`n=116` externo OOD) | MLP: Rec `0.1000` · **ROC-AUC `0.7205`** vs LogReg **ROC-AUC `0.8039`** | Hallazgo transparente de *domain shift* documentado en [`ml/prompt_guard/artifacts/MODEL_CARD.md`](./ml/prompt_guard/artifacts/MODEL_CARD.md). |

---

## Ciberseguridad Zero-Trust, Rate Limiting y FinOps `&lt; $1/mes`

- **Doble Autenticación Entre Servicios**:
  - **Borde externo**: Cloud Run desplegado con `--no-allow-unauthenticated`; cualquier petición anónima es rechazada en Google Frontend (`403`) a **$0 de cómputo**. Express (`backend/services/gcpAuth.js`) firma JWTs RS256 usando `crypto` nativo, intercambia `id_token`s OIDC (caché *single-flight*, *fail-closed* con `REQUIRE_GCP_IAM_AUTH=true`) y limpia caché ante `401`/`403`.
  - **Guard interno**: FastAPI valida `X-Internal-Auth` con `hmac.compare_digest` en UTF-8 y limita fallos de autenticación (`10/min` por IP).
- **Rate Limiting Acotado en Memoria**: Express (`MAX_ENTRIES=10,000`) y FastAPI (`OrderedDict max_keys=5,000`) evitan agotamiento de memoria (*OOM*) en instancias de 512 MB / 1 GiB. Auth apila límites por `${ip}:${email}` (`5/15m`) + IP (`20/15m`) contra rotación de emails; FastAPI extrae la IP **más a la derecha** de `X-Forwarded-For` en producción y bloquea payloads *chunked* por streaming mayores a `64 KB` (`413`) rechazando `Content-Length` negativo (`400`).
- **Guardián FinOps Fail-Closed (`FinOpsBudgetGuard`)**: `reserve_chat()` reserva bajo lock el peor caso (`input + 1024`) antes de llamar a Gemini y reconcilia el gasto real en `try/finally`, con topes de `80` req/día global, `25`/usuario, techo mensual de `$0.90 USD`, `max_hops=3` y `max_tool_calls=5`.
- **Seguridad OLTP y Multi-Tenant**: Separación estricta de tokens `access`/`refresh`, tokens de sesión/recuperación hasheados con SHA-256, allowlist de tablas en `validateOwnership`, cero N+1 en órdenes (`LEFT JOIN + json_agg`), parseo crudo OID `1082` + calendario `America/El_Salvador (UTC-6)`, validación estricta de objetos JSON / `NUMERIC(10,2)` / `INT4`, rechazo `409 DAY_CLOSED` en `POST` y `PUT`, y exportación CSV segura contra inyección de fórmulas incluso con espacios iniciales.
- **UI Responsiva y Endurecimiento Post-QA**: Verificado en viewports Móvil (`375x812`), Tablet (`768x1024`) y Laptop (`1024x768`, `1280x800`) sin desbordamiento horizontal, bloqueos síncronos `useRef` contra doble envío y servidor `FastMCP` / `mcp 2.x` `MCPServer` *fail-closed* (`ADIA_TENANT_USER_ID`, pool singleton, límite `60/m`).

---

## Estructura del Monorepo

| Carpeta | Responsabilidad | Documentación |
|---|---|---|
| `backend/` | API REST Express.js, middleware JWT y rate limit, cliente GCP OIDC, suite Jest + Supertest | [Backend README](./backend/README.md) |
| `ai-service/` | Microservicio FastAPI Copilot, Guard ONNX, `FinOpsBudgetGuard`, indexador `pgvector` | [AI Service README](./ai-service/README.md) |
| `frontend/` | SPA React 18, interfaz `ES \| EN`, cálculo vivo `3×$1.00`, gráficos BI, Copilot y RAG | [Frontend README](./frontend/README.md) |
| `mcp-server/` | Servidor `FastMCP` (stdio) con 5 tools de solo lectura por tenant (`60/m` rate limit) | [MCP Server README](./mcp-server/README.md) |
| `ml/prompt_guard/` | Pipeline de entrenamiento/ablación CPU, exportación `skl2onnx`, `MODEL_CARD.md` y notebook Colab | — |
| `evals/` | Suite automatizada de evaluación de agentes (`24` casos dorados bilingües) | — |
| `database/` | DDL idempotente PostgreSQL 16 + `pgvector` (`schema.sql`) y seed demo (`seed.js`) | — |
| `specs/` | Especificaciones SDD ([SPEC](./specs/SPEC.md), [AGENTIC_COPILOT_SPEC](./specs/AGENTIC_COPILOT_SPEC.md), [ARCHITECTURE](./specs/ARCHITECTURE.md), [SECURITY](./specs/SECURITY.md), [QA_PLAN](./specs/QA_PLAN.md), [ANTI_PATTERNS_SPEC](./specs/ANTI_PATTERNS_SPEC.md)) | — |
| `docs/` | Diagrama de arquitectura ([adia-architecture.png](./docs/adia-architecture.png)) y reporte de QA post-remediación ([QA_REPORT.md](./docs/QA_REPORT.md)) | — |

---

## Inicio Rápido

### Opción 1: Docker Compose (Stack Completo + `pgvector`)

```bash
docker compose up --build
```

- Frontend: `http://localhost:3000` · Backend: `http://localhost:5000` (`GET /health`) · Servicio IA: `http://localhost:8080` (`GET /health`) · PostgreSQL (`pgvector:pg16`): `localhost:5432`

Cargar datos de demostración (`demo@adia.app`):

```bash
cd backend && DATABASE_URL=postgres://postgres:postgres@localhost:5432/adia npm run seed
```

### Opción 2: Desarrollo Local

```bash
# 1. Esquema de base de datos
psql "$DATABASE_URL" -f database/schema.sql

# 2. Backend
cd backend && cp .env.example .env && npm install && npm run dev

# 3. Microservicio IA
cd ai-service && cp .env.example .env && pip install -r requirements.txt && uvicorn app.main:app --port 8080

# 4. Frontend
cd frontend && cp .env.example .env && npm install && npm start
```

---

## Verificación QA (`136 / 136` Verificaciones)

```bash
# 1. Backend Jest + Supertest (6 suites, 53/53 pruebas)
cd backend && npm test

# 2. Frontend Jest y build de producción (6 suites, 25/25 pruebas)
cd frontend && CI=true npm test -- --watchAll=false && npm run build

# 3. Python AI Service Pytest (34/34 pruebas)
pytest ai-service/tests -v

# 4. Eval Harness de Agentes (24/24 casos dorados con ONNX real)
python evals/run_evals.py --mode mock --real-onnx

# 5. Validar Docker Compose
docker compose config -q
```

Los 5 jobs automáticos (`hygiene`, `backend-qa`, `frontend-qa`, `ai-service-qa`, `docker-compose-validate`) se ejecutan en cada `push` a `main` mediante [`.github/workflows/ci.yml`](./.github/workflows/ci.yml). El detalle completo de pruebas interactivas en navegador, hallazgos de seguridad y reglas de prevención está documentado en [`docs/QA_REPORT.md`](./docs/QA_REPORT.md) y [`specs/ANTI_PATTERNS_SPEC.md`](./specs/ANTI_PATTERNS_SPEC.md).
