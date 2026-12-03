# ADIA v2.5 — Inteligencia Digital Adaptativa para Administración

[![CI](https://github.com/bapatata688/adia/actions/workflows/ci.yml/badge.svg)](https://github.com/bapatata688/adia/actions/workflows/ci.yml)

> 🌐 **Idioma / Language:** [English](./README.md) | **Español**

**ADIA** es una plataforma web multi-tenant de punto de venta (POS), calendario operativo, analítica de ventas y **Copiloto Agéntico de Negocio** construida con **React 18**, **Tailwind CSS**, **Express.js**, **Python FastAPI + Pydantic v2**, **ONNX Runtime** y **PostgreSQL (`pgvector`)**. Diseñada para pequeños negocios y comercios gastronómicos (con variantes de producto y promoción cruzada **3×\$1.00** en productos pequeños), combina integridad OLTP con un asistente IA aislado por tenant, guard anti-prompt-injection entrenado en ONNX, Eval Harness y servidor MCP.

## Despliegue en Vivo

| Capa | Hosting | URL |
|---|---|---|
| **Frontend SPA** | Vercel | [https://adia-iota.vercel.app](https://adia-iota.vercel.app) |
| **API OLTP & Gateway** | Render | [https://adminia-backend.onrender.com/health](https://adminia-backend.onrender.com/health) |
| **Microservicio IA (v2.5)** | Google Cloud Run (`1 GiB` Free Tier) | `ai-service/` (FastAPI + Pydantic v2 + ONNX Runtime) |
| **PostgreSQL + `pgvector`** | Neon Serverless | PostgreSQL administrado (`sslmode=require`, `vector(384)` HNSW) |

> Evolución continua desde **2025** (`v1.0.0`, `33` commits de 2025 preservados) pasando por el **endurecimiento SDD v2.0.0** hasta el **Copiloto Agéntico + SLM ONNX + pgvector + MCP (`v2.5.0`)**.

---

## Arquitectura

```mermaid
flowchart LR
  Client["React 18 SPA (Vercel)<br/>POS + Gráficos + ADIA Copilot (ES/EN)"]
  API["Gateway Express.js (Render)<br/>JWT Auth -> inyecta user_id -> X-Internal-Auth"]
  AI["FastAPI + Pydantic v2 (Cloud Run)<br/>Guard 3 Capas + Agente Gemini + Verificador"]
  ONNX["ONNX Runtime Compartido (CPU)<br/>Multilingüe 384d + prompt_guard_head.onnx"]
  DB[("Neon PostgreSQL + pgvector<br/>Tablas OLTP + business_knowledge_chunks")]
  MCP["Servidor MCP (Python FastMCP)<br/>5 Tools de Solo Lectura por Tenant"]

  Client -->|"HTTPS + Bearer JWT"| API
  API -->|"SQL OLTP"| DB
  API -->|"POST /v1/chat & /v1/index"| AI
  AI -->|"Embed & Classify (0 MB RAM extra)"| ONNX
  AI -->|"SQL + Búsqueda Coseno (WHERE user_id = $1)"| DB
  MCP -->|"Tools Solo Lectura"| DB
```

### Estructura del Monorepo

- `backend/` — API REST Express.js y gateway del Copiloto, middleware JWT y validación de propiedad, pruebas Jest + Supertest.
- `ai-service/` — Microservicio Python 3.12 + FastAPI + Pydantic v2 (`google-genai` Interactions API, embeddings locales ONNX 384d, guard anti-injection de 3 capas, indexador `pgvector`, verificador numérico, `pytest`).
- `ml/prompt_guard/` — Pipeline reproducible de entrenamiento en CPU y exportación ONNX sobre `xTRam1/safe-guard-prompt-injection`, `deepset/prompt-injections` y calibración bilingüe ES/EN + notebook Colab T4 para fine-tuning completo de Transformer.
- `evals/` — Harness de evaluación automatizada de agentes (`golden_dataset.json`, Guard F1, Tool Accuracy, Aislamiento Multi-Tenant y Grounding Numérico).
- `mcp-server/` — Servidor MCP (`FastMCP` stdio) exponiendo las 5 herramientas de solo lectura aisladas por tenant.
- `frontend/` — SPA React 18, interfaz bilingüe `ES | EN`, gráficos mensuales Recharts, panel ADIA Copilot y editor de Giro de Negocio (`pgvector`), pruebas Jest + RTL.
- `database/` — DDL idempotente PostgreSQL + `pgvector` (`schema.sql`) y seed demo (`seed.js`).
- `specs/` — Documentación SDD ([SPEC](./specs/SPEC.md), [AGENTIC_COPILOT_SPEC](./specs/AGENTIC_COPILOT_SPEC.md), [ARCHITECTURE](./specs/ARCHITECTURE.md), [SECURITY](./specs/SECURITY.md), [QA_PLAN](./specs/QA_PLAN.md)).

---

## Características Principales

- **Aislamiento Multi-Tenant**: Todos los productos, pedidos, días abiertos y reportes se filtran por `user_id` con verificación de propiedad.
- **Motor de Promoción Cruzada 3×\$1.00**: Agrupa automáticamente todos los ítems `is_small` de un pedido (ej. 2 *Revueltas* + 1 *Queso* = \$1.00) tanto en el backend como en la vista previa en tiempo real del frontend.
- **Zona Horaria de El Salvador (`UTC-6`)**: Fechas operativas consistentes en `America/El_Salvador` entre cliente y servidor.
- **Seguridad Endurecida**: `JWT_SECRET` obligatorio en producción, separación de tipos de token (`access` vs `refresh`), tokens de recuperación/sesión hasheados con SHA-256, limitación de intentos compuesta, protección contra inyección de fórmulas en CSV y consultas agregadas sin N+1.
- **Interfaz Bilingüe (`ES | EN`)**: Cambio instantáneo en Login y barra de navegación, persistido en `localStorage`.

---

## Inicio Rápido

### Opción 1: Docker Compose (Recomendado)

```bash
docker compose up --build
```

- Frontend: `http://localhost:3000`
- Backend API: `http://localhost:5000` (Health check: `GET /health`)
- PostgreSQL: `localhost:5432` (el esquema se aplica automáticamente al iniciar)

Para cargar los datos de demostración (`demo@adia.app`):

```bash
cd backend
DATABASE_URL=postgres://postgres:postgres@localhost:5432/adia npm run seed
```

### Opción 2: Desarrollo Local

1. **Base de datos**:
   ```bash
   psql "$DATABASE_URL" -f database/schema.sql
   ```
2. **Backend**:
   ```bash
   cd backend
   cp .env.example .env
   npm install
   npm run seed   # datos de demostración opcionales
   npm run dev
   ```
3. **Frontend**:
   ```bash
   cd frontend
   cp .env.example .env
   npm install
   npm start
   ```

---

## Pruebas QA y Compilación

```bash
# Suite Jest + Supertest del backend
cd backend && npm test

# Pruebas Jest y build de producción del frontend
cd frontend && CI=true npm test -- --watchAll=false && npm run build

# Validar configuración de Docker Compose
docker compose config -q
```
