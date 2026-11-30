# ADIA v2.0 — Inteligencia Digital Adaptativa para Administración

> 🌐 **Idioma / Language:** [English](./README.md) | **Español**

**ADIA** es una plataforma web multi-tenant de punto de venta (POS), calendario operativo y analítica de ventas construida con **React 18**, **Tailwind CSS**, **Express.js** y **PostgreSQL**. Diseñada originalmente para pupuserías salvadoreñas (con soporte de masa de maíz/arroz y promoción cruzada **3×\$1.00** en pupusas pequeñas), ofrece aislamiento estricto por negocio, interfaz bilingüe **ES | EN**, exportación diaria a CSV y gráficos mensuales interactivos.

---

## Arquitectura

```mermaid
flowchart LR
  Client["Navegador / SPA Móvil (React 18 + Tailwind + Recharts)"]
  Nginx["Hosting Estático Frontend (Nginx / Vercel)"]
  API["API REST Express.js (JWT, Helmet, CORS)"]
  DB[("PostgreSQL 16 (Esquema Multi-Tenant)")]

  Client -->|"Archivos Estáticos"| Nginx
  Client -->|"HTTPS JSON + Bearer JWT"| API
  API -->|"SQL Parametrizado (pg Pool)"| DB
```

### Estructura del Monorepo

- `backend/` — API REST en Node.js / Express.js, middleware JWT y validación de propiedad, pruebas Jest + Supertest.
- `frontend/` — SPA en React 18, contexto bilingüe `ES | EN`, gráficos mensuales con Recharts y pruebas con Jest.
- `database/` — DDL idempotente para PostgreSQL (`schema.sql`) y seed de demostración para pupusería salvadoreña (`seed.js`).
- `specs/` — Documentación SDD ([SPEC](./specs/SPEC.md), [ARCHITECTURE](./specs/ARCHITECTURE.md), [SECURITY](./specs/SECURITY.md), [QA_PLAN](./specs/QA_PLAN.md)).
- `Dockerfile.backend`, `Dockerfile.frontend`, `docker-compose.yml` — Despliegue completo en contenedores.
- `render.yaml`, `frontend/vercel.json` — Configuración lista para Render y Vercel.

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
