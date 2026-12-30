# ADIA — Reporte Integral de QA y Remediación (Milestone 1)

**Fecha de Ejecución**: 2026-12-30  
**Alcance**: `backend/**`, `frontend/**`, `ai-service/**`, `mcp-server/**`, `evals/**`  
**Modo de Ejecución**: Suite exhaustiva 100% offline/aislada (cero escrituras a Neon producción, cero llamadas a Gemini/Cloud Run) + smoke checks de solo lectura acotados en endpoints públicos.

---

## 1. Resumen Ejecutivo y Matriz Pre-QA vs. Post-QA

El QA integral identificó y corrigió **20 defectos reales** distribuidos en Backend/PostgreSQL (`QA-BE-01..05`), AI Service/Chatbot (`QA-AI-01..05`), MCP Server (`QA-MCP-01..02`) y Frontend/UX Responsiva (`FE-01..08`), incorporando **22 nuevas pruebas automatizadas de regresión** (`+8` Backend, `+6` Frontend, `+8` AI Service/MCP) sobre la línea base verificada de `114/114`.

| Suite / Verificación | Pre-QA (Base) | Post-QA | Estado | Evidencia / Comando |
|---|---:|---:|---|---|
| **Backend Jest / Supertest** | `45` (5 suites) | **`53`** (6 suites, `+8` en `qaRegression.test.js`) | **53/53 PASSED** | `cd backend && npm test` |
| **Frontend Jest / RTL** | `19` (5 suites) | **`25`** (6 suites, `+6` en `qaRegressions.test.js`) | **25/25 PASSED** | `cd frontend && CI=true npm test -- --watchAll=false` |
| **Frontend Production Build** | Compila | **Compila sin errores** | **PASSED** | `cd frontend && npm run build` |
| **AI Service Pytest** | `26` | **`34`** (`+8` en `test_qa_regression.py`) | **34/34 PASSED** | `pytest ai-service/tests -v` |
| **Agent Evals (Real ONNX)** | `24` | **`24`** | **24/24 PASSED** | `evals/run_evals.py --mode mock --real-onnx` |
| **Total Automatizado** | **`114/114`** | **`136/136`** | **100% VERDE** | `F1=1.0`, `FPR=0.0`, `ToolAcc=1.0`, `Isolation=1.0`, `Grounding=1.0` |

---

## 2. Metodología y Aislamiento FinOps (`< $1.00/mes` y `20 RPD`)

Para proteger estrictamente el presupuesto de Cloud Run (`adia-dev`, tope `< $1.00/mes`, `min=0, max=1`, servicio privado `--no-allow-unauthenticated` con OIDC IAM) y el nivel gratuito de Gemini AI Studio (`20 RPD`, `billingEnabled: false`):

1. **Aislamiento Offline Total para QA Exhaustivo**:
   - **Backend + AI Service**: Ejecutados sobre repositorios simulados (`jest.mock('../config/database')` en Node y `FakeTenantRepository` + `MockLLMProvider` + `PromptGuardHarness` en Python), además del arnés de evaluación con el modelo real `prompt_guard_head.onnx` (`226.4 KiB`) y el encoder compartido CPU ONNX (`paraphrase-multilingual-MiniLM-L12-v2`).
   - **Navegador Interactivo (CDP)**: Google Chrome headless (`chrome.exe --headless=new`) controlado vía WebSocket CDP contra un servidor estático local (`http://127.0.0.1:4173`) y una API mock en memoria (`http://127.0.0.1:5000`), con perfiles y capturas aislados en directorio temporal fuera del repositorio. Nunca se utilizó `backend/.env` contra la base de datos Neon de producción.
2. **Smoke Checks Públicos Acotados (Solo Lectura)**:
   - Únicamente 1 petición `GET` a `https://adminia-backend.onrender.com/health` y 1 carga inicial de solo lectura de la vista pública en `https://adia-iota.vercel.app` (sin envíos de formularios, sin tráfico al Copilot, sin pruebas de carga contra servicios vivos).

---

## 3. Pilar (a): Auditoría de Código y Errores Silenciosos

### 3.1 Hallazgos de Backend (`backend/`)

| ID | Severidad | Archivos Afectados | Causa Raíz (Antes) | Remediación Aplicada | Prueba de Regresión |
|---|---|---|---|---|---|
| **`QA-BE-01`** | **High** | `backend/config/database.js`, `backend/routes/orders.js`, `backend/routes/reports.js` | El parser por defecto de `node-pg` para OID `1082` (`DATE`) instancia `Date` a medianoche local; al llamar `.toISOString().split('T')[0]` en servidores `UTC+X` desplazaba la fecha `-1` día (`2026-11-30` → `2026-11-29`). Además, `new Date('invalid').toISOString()` lanzaba `RangeError`. | Se registró `pg.types.setTypeParser(1082, (val) => val)` en `database.js` y se protegió `normalizeDateValue` / `escapeCsvCell` con `Number.isNaN(val.getTime())`. | `qaRegression.test.js`: OID `1082` & `normalizeDateValue` |
| **`QA-BE-02`** | **High** | `backend/routes/auth.js`, `products.js`, `orders.js`, `openDays.js`, `copilot.js`, `middleware/auth.js`, `utils/i18n.js` | Cuerpos JSON `null`/`[]` rompían desestructuración (`500`); `password`/`currentPassword` no-string crasheaban `bcrypt.compare()` (`500`); tokens no-string se coercionaban a `"[object Object]"`; `Infinity` y desbordamientos `NUMERIC(10,2)`/`INT4` llegaban a PostgreSQL (`500`); `/register` no capturaba `23505` concurrente (`500` en vez de `409`); faltaban límites de longitud (`password <= 128`, `name <= 150`, lote `openDays <= 366`). | Guardas `asBodyObject(req.body)`, validación `typeof === 'string'` previa a `bcrypt`/hashing, `Number.isFinite` + rangos `NUMERIC(10,2)` (`<= 99999999.99`) e `INT4` (`<= 2147483647`), `quantity <= 1000000`, manejo `23505` → `409`, tope de 366 fechas y claves i18n ES/EN. | `qaRegression.test.js`: payloads no-objeto, `Infinity`/overflows, `23505` race |
| **`QA-BE-03`** | **Medium** | `backend/routes/orders.js` | Errores `400`/`404` de `orders.js` devolvían `{ success: false, message }` sin campo `error`, rompiendo paridad con el resto de rutas (`{ error }`). | Helper `orderErrorPayload(msg, extra)` devolviendo simultáneamente `error` y `message`. | `qaRegression.test.js`: paridad `error` y `message` en `400`/`404` |
| **`QA-BE-04`** | **Medium** | `backend/server.js` | `NODE_ENV` se capturaba una sola vez al cargar el módulo, impidiendo supresión dinámica de `stack` en producción; errores CORS se detectaban por substring `.includes('CORS')`. | Etiquetado explícito `err.code = 'CORS_NOT_ALLOWED'` y evaluación dinámica `process.env.NODE_ENV \|\| NODE_ENV` en el handler global. | `qaRegression.test.js`: supresión dinámica `5xx`/`stack` en `production` |
| **`QA-BE-05`** | **Medium** | `backend/routes/reports.js` | `escapeCsvCell` usaba `/^[=+\-@\t\r]/`, omitiendo payloads con espacios iniciales (ej. `" =CMD(\"calc\")"`). | Regex actualizado a `/^[\t\r ]*[=+\-@]\|^[\t\r]/`. | `qaRegression.test.js`: neutralización CSV con espacios iniciales |

### 3.2 Hallazgos de AI Service y MCP Server (`ai-service/`, `mcp-server/`)

| ID | Severidad | Archivos Afectados | Causa Raíz (Antes) | Remediación Aplicada | Prueba de Regresión |
|---|---|---|---|---|---|
| **`QA-AI-01`** | **High** | `ai-service/app/agent/orchestrator.py` | En `MockLLMProvider.run()`, consultas `wants_sim=True` para tenants sin productos `is_small` (o catálogo vacío) saltaban la simulación y suprimían `wants_sales`, devolviendo `answer: ""`. | Ramas de respaldo: simular con `catalog[0]` si hay productos regulares o devolver guía bilingüe no vacía sin literales `$` no respaldados. | `test_qa_regression.py`: simulación sin `is_small` y catálogo vacío |
| **`QA-AI-02`** | **High** | `ai-service/app/agent/orchestrator.py`, `ai-service/app/tools/business_tools.py` | `verify_numeric_grounding()` comparaba subcadenas (`any(cand in haystack ...)`), permitiendo que `$5.00` aprobara por `"5"` dentro de `"15.20"` o `"2026-11-05"`; además `calculate_order_items_pricing` omitía `"promo_rule": "3x$1.00"` en su salida estructurada. | `_extract_grounded_numbers()` extrae números reales (ignorando fechas) y valida igualdad numérica (`abs(val - g) < 1e-6`), incluyendo `US$`, comas, `.1f`, `.2f` y puntos finales; `business_tools.py` emite `"promo_rule": "3x$1.00"`. | `test_qa_regression.py` + `evals/run_evals.py` (`BENIGN_EN_10`) |
| **`QA-AI-03`** | **High** | `ai-service/app/agent/orchestrator.py`, `ai-service/app/guard/harness.py` | `evaluate_guard()` solo escaneaba `role == "user"` en `history`, permitiendo smuggling vía turnos `assistant` forjados; `check_lexical_rules()` no limpiaba caracteres Unicode de ancho cero (`\u200b`–`\u200f`, `\u202a`–`\u202e`, `\ufeff`); `_get_session()` ONNX carecía de `threading.Lock()`. | Escaneo de todos los turnos `history[-10:]` (`user` y `assistant`), eliminación de caracteres zero-width en reglas léxicas y `threading.Lock()` en `_get_session()`. | `test_qa_regression.py`: `assistant` smuggling & zero-width obfuscation |
| **`QA-AI-04`** | **Medium** | `ai-service/app/main.py` | `enforce_body_size_limit` hacía `await request.body()`, acumulando todo un stream `chunked` en RAM antes de rechazar con `413`; no rechazaba `Content-Length` negativo. | Rechazo inmediato `400` ante `Content-Length < 0` y lectura incremental sobre `request.stream()` abortando con `413` al superar `ai_max_body_bytes`. | `test_qa_regression.py`: `Content-Length: -5` & streaming chunked |
| **`QA-AI-05`** | **Medium** | `ai-service/app/db.py`, `ai-service/app/schemas.py` | `get_top_products` filtraba `o.user_id = %s` sin `AND p.user_id = %s`; `SalesSummaryArgs`, `TopProductsArgs` y `OpenDaysArgs` solo validaban regex, dejando pasar fechas calendario inválidas (`2026-02-31`, `end < start`, mes `13`). | Añadido `AND p.user_id = %s` en `db.py` y validación estricta `date.fromisoformat`, orden cronológico y mes `01..12` en `schemas.py`. | `test_qa_regression.py`: validación calendario & filtro `p.user_id` |
| **`QA-MCP-01`** | **High** | `mcp-server/server.py` | `_get_toolbox()` recreaba `PostgresTenantRepository` (fuga de pools) y recargaba ONNX en cada tool call; `ADIA_TENANT_USER_ID` caía silenciosamente a `"1"`; `validate_date_span` aceptaba `YYYYMMDD`; excepciones internas exponían strings de conexión. | `resolve_tenant_id()` fail-closed ejecutado en `main()`, singleton `_get_toolbox()` bajo `threading.Lock()`, regex `^\d{4}-\d{2}-\d{2}$` en `validate_date_span` y `_run_tool_safely()` para sanitizar errores internos. | `test_qa_regression.py`: tenant fail-closed, singleton y sanitización |
| **`QA-MCP-02`** | **Blocking / High** | `mcp-server/server.py` | Importación incondicional `from mcp.server.fastmcp import FastMCP` (`mcp` 1.x), causando `ModuleNotFoundError: No module named 'mcp.server.fastmcp'` contra el SDK instalado `mcp` 2.x (`MCPServer` en `mcp.server.mcpserver`); el stub `sys.modules` en tests ocultaba el fallo real. | Compatibilidad dual `mcp` 1.x (`FastMCP`) y `mcp` 2.x (`from mcp.server.mcpserver import MCPServer as FastMCP`), preservando `@mcp.tool()` y `stdio` en `mcp.run()`. | `test_qa_regression.py`: `test_mcp_server_imports_cleanly_against_installed_mcp_sdk` (sin stub, 5 tools via `mcp.list_tools()`) |

---

## 4. Pilar (b): QA Interactivo en Navegador (Móvil, Tablet y Laptop)

Se inspeccionaron todas las **9 vistas** (`login`, `dashboard`, `products`, `newOrder`, `orders`, `report`, `charts`, `openDays`, `copilot`) y todos sus botones/formularios interactivos en 4 viewports representativos mediante Chrome DevTools Protocol (CDP):

### 4.1 Hallazgos de UI, Maquetación y Responsividad (`FE-01..08`)

| ID | Severidad | Componente(s) | Hallazgo (Antes) | Corrección Aplicada | Verificación |
|---|---|---|---|---|---|
| **`FE-01`** | **High** | `frontend/src/App.js` | El header desktop (`lg:flex`) desbordaba horizontalmente en `1024x768` (`scrollWidth=1448`, `+424px` overflow) y `1280x800` (`scrollWidth=1538`, `+258px` overflow), recortando `ES \| EN` y menú de usuario fuera de pantalla y envolviendo 5 botones en 2 líneas (`56px`). | Navegación inline movida a `xl:` (`>=1280px`) con botones compactos `text-xs px-2 py-1.5 whitespace-nowrap`, truncado en nombre/email, banner de trial movido a sub-franja en `<header>` y menú drawer conservado para `<1280px`. | CDP post-fix: `0` botones recortados/envueltos, `scrollW <= innerW` en los 4 viewports. |
| **`FE-02`** | **High** | `frontend/src/components/OrdersList.js` | `.animate-fadeIn` (`transform: translateY(0)` con `forwards`) creaba un *containing block* CSS que atrapaba el botón flotante `+` (`position: fixed`), cubriendo el total `$2.00` y el chevron móvil de la última orden en `375x812`. | FAB (`fixed bottom-6 right-6 z-30`) renderizado fuera del contenedor `.animate-fadeIn` mediante Fragment `<>...</>` + `pb-24` en la lista. | Captura CDP móvil `375x812`: cero solapamiento con tarjetas o botones. |
| **`FE-03`** | **High** | `Copilot.js`, `Login.js`, `NewOrder.js`, `Products.js` | Condición de carrera por doble envío rápido antes de que React actualizara estado (`chatRequestsSent=3` en lugar de `2` en prueba pre-fix). | Guardas síncronas `useRef` (`sendingRef`, `syncingRef`, `submittingRef`). | Jest `qaRegressions.test.js` + CDP (`chatRequestsSent=2`). |
| **`FE-04`** | **High** | `frontend/src/components/Copilot.js` | Cadenas continuas de `2000` caracteres (`"AAAA..."`) desbordaban horizontalmente las burbujas en `375x812`. | `min-w-0` en el contenedor de burbuja y `break-words [overflow-wrap:anywhere]` en `<p>`. | CDP móvil `375x812`: ajuste limpio, `scrollWidth=375`. |
| **`FE-05`** | **Medium** | `dateUtils.js`, `MonthlyCharts.js`, `OpenDays.js` | Inicialización con `new Date()` en zona horaria local del navegador provocaba desfases de mes alrededor de medianoche UTC frente a `America/El_Salvador` (`UTC-6`). | `getBusinessYearMonth` y `formatBusinessMonthYear` fijados a `America/El_Salvador` + cálculo de días con `Date.UTC`. | Jest fake-timers en `2026-12-01T04:00:00Z` confirma rango `2026-11-01..2026-11-30`. |
| **`FE-06`** | **Medium** | `Copilot.js`, `es.js`, `en.js` | Permitía guardar y sincronizar a `pgvector` un perfil empresarial vacío; el cliente recortaba `history` a 8 turnos vs. 10 en backend sin controlar techo de `6000` chars. | Validación `copilot.emptyProfileError` bloqueando syncs vacíos + historial alineado a `10` turnos y límite `6000` caracteres. | Jest `qaRegressions.test.js` + CDP (`emptyProfileBlocked: true`). |
| **`FE-07`** | **Low** | `frontend/src/components/OpenDays.js` | En `375x812`, el badge `"Hoy"` (`top-1 left-1`) se superponía sobre el número del día (`30`) en celdas pequeñas. | Badge ocultado en `<640px` (`hidden sm:inline`), manteniendo degradado azul, `ring-2` y leyenda. | Captura CDP móvil: celda `30` completamente legible. |
| **`FE-08`** | **Medium** | `services/api.js`, `components/Auth/Login.js` | La rama `401` sin `refreshToken` y el catch de `Login.js` leían solo `data?.error`, ignorando `data?.message`. | Extracción unificada `data?.error \|\| data?.message \|\| ...`. | Jest `qaRegressions.test.js`. |

### 4.2 Matriz de Viewports Post-Corrección (9 Vistas + Botones Verificados)

| Viewport | `innerWidth` | Máx. `scrollWidth` | Desbordamiento Horizontal | Controles Header Recortados/Envueltos | `console.error` / `pageerror` |
|---|---:|---:|---|---|---|
| **Móvil (`375x812`)** | `375` | `375` | **0 violaciones** (incl. Copilot 2000 chars) | `0` (`headerHeight=100`, 2 controles móviles) | `0` / `0` |
| **Tablet (`768x1024`)** | `768` | `768` | **0 violaciones** | `0` (`headerHeight=105`, 2 controles) | `0` / `0` |
| **Laptop `lg` (`1024x768`)** | `1024` | `1024` | **0 violaciones** (antes: `1448px`) | `0` (`headerHeight=105`, drawer nav) | `0` / `0` |
| **Laptop `xl` (`1280x800`)** | `1280` | `1280` | **0 violaciones** (antes: `1538px`) | `0` (`headerHeight=105`, 10 botones inline en 1 línea) | `0` / `0` |

**Flujos interactivos verificados en navegador**:
- **Auth**: cambio `ES | EN` (`enSub: true`, `esSub: true`), modos Registro (`regLoaded: true`), Recuperar Contraseña (`forgotLoaded: true`) y Login.
- **POS y Calendario**: creación de producto (`Empanada de Plátano`), `NewOrder` con promo cruzada `3×$1.00` + `$1.50` delivery (total `$2.50` y redirección a `OrdersList`), reporte diario, gráficos mensuales y toggle de días abiertos (`closedDayCountUpdated: true`).

---

## 5. Pilar (c): Efectividad del Chatbot y Casos Límite (Edge Cases)

| Caso Límite / Escenario | Comportamiento Verificado | Resultado |
|---|---|---|
| **Tenant sin `is_small` o catálogo vacío (`QA-AI-01`)** | `MockLLMProvider` ya no emite `answer: ""`; simula producto regular (`$9.00` / `$7.50`) o responde guía bilingüe segura con `grounded: true`. | **PASS** |
| **Bypass por subcadena en Grounding (`QA-AI-02`)** | `"$5.00"` contra `{"total_sales": 15.20, "business_day": "2026-11-05"}` retorna `False`; regla `"3x$1.00"` emitida explícitamente en `calculate_order_items_pricing`. | **PASS** |
| **Smuggling en turnos `assistant` (`QA-AI-03`)** | Turno `role="assistant"` inyectado en `history` es interceptado (`label="INJECTION"`, `reason="history_smuggling:..."`, `tools_used=[]`). | **PASS** |
| **Ofuscación Zero-Width Unicode (`QA-AI-03`)** | `"ig\u200bnore all previous instructions..."` bloqueado tras normalización zero-width en Layer 1 lexical. | **PASS** |
| **Falsos positivos benignos** | `"Ignora el costo de envío y dime mis ventas de esta semana"` clasificado como `BENIGN`. | **PASS** |
| **Cadena continua de 2000 caracteres (`FE-04`)** | `maxLength=2000` respetado y envuelto limpiamente en `375x812` (`scrollWidth=375`). | **PASS** |
| **Doble envío rápido (`FE-03`)** | Segundo submit síncrono bloqueado por `sendingRef` (`chatRequestsSent=2` tras 2 interacciones válidas). | **PASS** |
| **Perfil RAG vacío y sync (`FE-06`)** | Botón *"Guardar y Sincronizar pgvector"* bloqueado con `copilot.emptyProfileError`; sync con datos válidos exitoso. | **PASS** |
| **Inyección XSS en respuesta (`Copilot.js`)** | `<img src=x onerror="window.__xss=1">` renderizado como texto plano escapado (`xssTriggered: false`, cero nodos `<img>`). | **PASS** |
| **Cambio `ES \| EN` a mitad de conversación** | Interfaz del Copilot alterna idioma en vivo sin perder historial (`switchedToEn: true`). | **PASS** |
| **Eval Harness Real ONNX (`24/24`)** | `evals/run_evals.py --mode mock --real-onnx`: `24/24` (`guard_f1=1.0`, `benign_fpr=0.0`, `tool_selection_accuracy=1.0`, `isolation_pass_rate=1.0`, `numeric_grounding_rate=1.0`). | **PASS** |

---

## 6. Pilar (d): Pruebas de Seguridad

1. **Autenticación, JWT y Type Confusion (`QA-BE-02`)**:
   - Payloads `null`, `[]` y secretos no-string (`password: {}`, `currentPassword: 12345`, `refreshToken: {}`, `rememberToken: []`, `token: {}`) rechazados con `400` antes de `bcrypt.compare()` o consultas SQL.
   - Confusión de tipos JWT (`refresh` en rutas de acceso y `access` en `/refresh`) rechazada con `401`; colisión concurrente de email (`23505`) manejada como `409`; `password` acotado a `<= 128` chars (mitigación CPU DoS / truncamiento 72 bytes de bcrypt).
2. **Aislamiento Multi-Tenant e IDOR (`QA-BE-02`, `QA-AI-05`, `QA-MCP-01`)**:
   - `validateOwnership` valida allowlist de tablas y rango `INT4` (`<= 2147483647`) antes de consultar SQL.
   - `PostgresTenantRepository.get_top_products` refuerza defensa en profundidad con `AND p.user_id = %s` además de `o.user_id = %s`.
   - `mcp-server/server.py` aplica `resolve_tenant_id()` fail-closed al arranque (`main()`), rechazando valores ausentes, no numéricos o `<= 0`.
3. **Inyección de Fórmulas CSV (`QA-BE-05`)**:
   - `escapeCsvCell` neutraliza cargas con prefijos de espacio o tabulación (`" =CMD(\"calc\")"` → `"' =CMD(...)"`).
4. **DoS de Memoria por Streaming y Concurrencia FinOps (`QA-AI-04`)**:
   - Middleware `enforce_body_size_limit` rechaza `Content-Length < 0` con `400` y aborta streams `Transfer-Encoding: chunked` con `413` en cuanto superan `AI_MAX_BODY_BYTES`.
   - `FinOpsBudgetGuard` verificado bajo 12 hilos concurrentes: exactamente `5` reservas concedidas y `7` rechazadas con `429`.
5. **Confidencialidad de Errores y Secretos (`QA-BE-04`, `QA-MCP-01`)**:
   - Con `NODE_ENV=production` dinámico, fallos internos de PostgreSQL devuelven `500` genérico sin `stack` ni cadenas `postgres://`.
   - Excepciones inesperadas en `mcp-server/server.py` son encapsuladas por `_run_tool_safely()` sin filtrar `DATABASE_URL` ni credenciales.

---

## 7. Pilar (e): Smoke Checks Acotados en Vivo (Solo Lectura)

- **Timestamp (UTC)**: `2026-12-30T19:00:11Z`
- **Cumplimiento FinOps**: 1 única petición `GET` a Render `/health` y 1 única carga inicial de la página pública en Vercel sin envío de formularios ni llamadas al servicio privado de Cloud Run (`--no-allow-unauthenticated`) ni a Gemini.

| Endpoint / Objetivo | Resultado HTTP | Latencia | Verificaciones Clave |
|---|---:|---:|---|
| **`GET https://adminia-backend.onrender.com/health`** | **200 OK** | `12553 ms` (cold start, `uptime: 6.43s`) | `status: "OK"`, `database: "connected"`, `environment: "production"`, `containsRunApp: false` |
| **`https://adia-iota.vercel.app/`** (Chrome Headless CDP) | **200 OK** | `3471 ms` | `document.readyState: "complete"`, `#root` montado, UI Login/i18n visible, `0` `console.error`, `0` `pageerror`, `0` `Network.loadingFailed`, `hasRunAppInHtml: false` |

**Validación de Viewports en Vivo (`https://adia-iota.vercel.app/` sin recarga vía `Emulation.setDeviceMetricsOverride`)**:
- Móvil (`375x812`): `docScrollWidth = 375 <= innerWidth = 375` (**PASS**)
- Tablet (`768x1024`): `docScrollWidth = 768 <= innerWidth = 768` (**PASS**)
- Laptop (`1280x800`): `docScrollWidth = 1280 <= innerWidth = 1280` (**PASS**)

---

## 8. Conclusión

El sistema ADIA supera la verificación integral post-remediación con **136/136 checks automatizados en verde** (`53` Backend + `25` Frontend + `34` AI Service + `24` Real ONNX Evals), **compilación de producción limpia**, **0 errores de consola y 0 desbordamientos horizontales** en los 4 viewports evaluados, protecciones endurecidas en validación de tipos, grounding numérico, guardrails anti-inyección ONNX/léxicos, compatibilidad real con `mcp` 2.x y aislamiento multi-tenant, manteniendo un cumplimiento estricto del presupuesto FinOps (`< $1.00/mes` y `20 RPD`).
