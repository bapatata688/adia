# ADIA — Especificación de Anti-Patrones y Errores a Evitar (`ANTI_PATTERNS_SPEC`)

**Propósito**: Establecer reglas de ingeniería obligatorias derivadas directamente de los defectos reales detectados y corregidos durante el QA Integral de ADIA (`QA-BE-01..05`, `QA-AI-01..05`, `QA-MCP-01..02`, `FE-01..08`).  
**Principio Rector**: Todo anti-patrón documentado aquí corresponde a un fallo verificado en código o navegador; ninguna regla es teórica ni genérica.

---

## 1. Backend y PostgreSQL

### AP-01 — Confiar en la conversión implícita de `DATE` de `node-pg` (`OID 1082`) y `.toISOString()` sin guarda
- **Anti-Pattern (Qué evitar)**: Permitir que `pg` parsee columnas `DATE` como objetos `Date` en hora local del servidor o invocar `val.toISOString().split('T')[0]` sin verificar `Number.isNaN(val.getTime())`.
- **Referencia de Hallazgo Real y Causa Raíz (`QA-BE-01`)**: En `backend/config/database.js`, `backend/routes/orders.js` (`normalizeDateValue`) y `backend/routes/reports.js` (`escapeCsvCell`), un servidor en zona `UTC+X` convertía `2026-11-30` a medianoche local y al pasarlo a UTC retrocedía a `2026-11-29`; además, un `Date` inválido lanzaba `RangeError` no capturado (`500`).
- **Patrón Requerido (Qué hacer en su lugar)**: Registrar `pg.types.setTypeParser(1082, (val) => val)` al inicializar el pool para preservar `'YYYY-MM-DD'` como texto exacto, y validar `!Number.isNaN(val.getTime())` antes de formatear cualquier instancia `Date`.
- **Verificación / Prueba de Regresión**: `backend/__tests__/qaRegression.test.js` (`database.js configures pg OID 1082...` y `normalizeDateValue handles invalid Date objects...`).

### AP-02 — Desestructurar `req.body` o pasar campos sin verificar tipo exacto a `bcrypt`, hashing o SQL `INT4`/`NUMERIC`
- **Anti-Pattern (Qué evitar)**: Hacer `const { ... } = req.body` asumiendo un objeto plano, confiar en `if (!password)` sin `typeof === 'string'`, o aceptar números con `!Number.isNaN(x)` sin `Number.isFinite` ni topes de esquema PostgreSQL (`INT4`, `NUMERIC(10,2)`, `VARCHAR(N)`).
- **Referencia de Hallazgo Real y Causa Raíz (`QA-BE-02`)**: Payloads JSON `null`/`[]`, secretos tipo objeto/número (`password: {}`, `currentPassword: 12345`, `refreshToken: {}`), precios `Infinity`/`1e20`, IDs/cantidades `> 2147483647` y colisiones concurrentes `23505` en `/api/auth/register` provocaban errores `500` no controlados en `auth.js`, `products.js`, `orders.js`, `openDays.js` y `validateOwnership`.
- **Patrón Requerido (Qué hacer en su lugar)**: Normalizar cuerpos con `asBodyObject(req.body)`, exigir `typeof === 'string'` y límites de longitud (`password <= 128`, `email/businessName <= 255`, `product.name <= 150`) antes de `bcrypt`/SHA-256, validar con `Number.isFinite` + límites exactos (`INT4 <= 2147483647`, `NUMERIC(10,2) <= 99999999.99`, lote `openDays <= 366`) y mapear `err.code === '23505'` a HTTP `409`.
- **Verificación / Prueba de Regresión**: `backend/__tests__/qaRegression.test.js` (`non-object JSON payloads...`, `rejects Infinity, NUMERIC overflow, INT4 overflow...`, `register handles concurrent 23505...`).

### AP-03 — Divergencia de contrato JSON de error entre rutas (`{ message }` vs. `{ error }`)
- **Anti-Pattern (Qué evitar)**: Devolver `{ message: '...' }` en una ruta de API mientras el resto del gateway y los interceptores del cliente esperan `{ error: '...' }`.
- **Referencia de Hallazgo Real y Causa Raíz (`QA-BE-03`, `FE-08`)**: `backend/routes/orders.js` omitía `error` en respuestas `400`/`404`, mientras `frontend/src/services/api.js` (rama `401` sin `refreshToken`) y `Login.js` solo leían `data?.error`, degradando mensajes de negocio a texto genérico de Axios.
- **Patrón Requerido (Qué hacer en su lugar)**: En backend, emitir respuestas de error consistentes con ambos campos (`orderErrorPayload` con `error` y `message`); en frontend, extraer siempre `data?.error || data?.message`.
- **Verificación / Prueba de Regresión**: `backend/__tests__/qaRegression.test.js` (`orders routes include both error and message...`) y `frontend/src/__tests__/qaRegressions.test.js` (`api.js 401 without refreshToken...`).

### AP-04 — Capturar `NODE_ENV` al cargar el módulo o identificar errores internos por subcadena de texto
- **Anti-Pattern (Qué evitar)**: Guardar `const NODE_ENV = process.env.NODE_ENV` una sola vez al inicio y usarlo en el manejador global de errores, o detectar rechazos CORS con `err.message.includes('CORS')`.
- **Referencia de Hallazgo Real y Causa Raíz (`QA-BE-04`)**: En `backend/server.js`, la captura estática impedía probar o aplicar dinámicamente la supresión de `stack` y detalles `5xx` en producción, y el match por subcadena acoplaba el control de flujo a texto legible.
- **Patrón Requerido (Qué hacer en su lugar)**: Resolver `process.env.NODE_ENV || NODE_ENV` dinámicamente dentro del middleware de error y asignar códigos máquina explícitos (`err.code = 'CORS_NOT_ALLOWED'`) en errores de infraestructura.
- **Verificación / Prueba de Regresión**: `backend/__tests__/qaRegression.test.js` (`server global error handler suppresses 5xx details and stack in production dynamically`).

---

## 2. Seguridad y Validación de Entradas

### AP-05 — Sanitización de inyección de fórmulas CSV sensible a espacios iniciales
- **Anti-Pattern (Qué evitar)**: Verificar únicamente el primer carácter con `/^[=+\-@\t\r]/` al neutralizar celdas CSV.
- **Referencia de Hallazgo Real y Causa Raíz (`QA-BE-05`)**: En `backend/routes/reports.js` (`escapeCsvCell`), cadenas con un espacio previo como `" =CMD(\"calc\")"` evadían el prefijo `'` y pueden ser interpretadas como fórmulas tras trimado en hojas de cálculo.
- **Patrón Requerido (Qué hacer en su lugar)**: Neutralizar con `/^[\t\r ]*[=+\-@]|^[\t\r]/` para cubrir cualquier combinación de espacios/tabuladores iniciales antes de `=`, `+`, `-` o `@`.
- **Verificación / Prueba de Regresión**: `backend/__tests__/qaRegression.test.js` (`escapeCsvCell neutralizes whitespace-prefixed formula injection payloads`).

### AP-06 — Almacenar todo `await request.body()` en memoria antes de aplicar límites de tamaño (Chunked DoS)
- **Anti-Pattern (Qué evitar)**: Confiar solo en `Content-Length` o llamar `await request.body()` completo en FastAPI antes de comprobar `max_body_bytes`.
- **Referencia de Hallazgo Real y Causa Raíz (`QA-AI-04`)**: En `ai-service/app/main.py` (`enforce_body_size_limit`), una petición `Transfer-Encoding: chunked` podía obligar al worker a bufferizar megabytes en RAM antes de devolver `413`, y encabezados `Content-Length` negativos no eran rechazados como `400`.
- **Patrón Requerido (Qué hacer en su lugar)**: Rechazar `Content-Length < 0` con `400` y consumir `request.stream()` chunk por chunk, cortando inmediatamente con `413` en cuanto `total_bytes > ai_max_body_bytes`.
- **Verificación / Prueba de Regresión**: `ai-service/tests/test_qa_regression.py` (`test_streaming_body_limit_rejects_negative_content_length_and_valid_chunked_passes`) + `test_body_size_limit_413_content_length_and_chunked_stream`.

### AP-07 — Configuraciones de tenant con fallback por defecto silencioso o fugas de error en MCP
- **Anti-Pattern (Qué evitar)**: Usar `os.getenv("ADIA_TENANT_USER_ID", "1")` por defecto, recrear pools de base de datos / sesiones ONNX en cada invocación de herramienta, o propagar excepciones crudas de `psycopg` al cliente MCP.
- **Referencia de Hallazgo Real y Causa Raíz (`QA-MCP-01`)**: En `mcp-server/server.py`, una variable ausente asignaba silenciosamente al tenant `1`, `_get_toolbox()` abría un `ConnectionPool` y cargaba ONNX en cada llamada, `validate_date_span` aceptaba `YYYYMMDD` compacto, y fallos DB podían filtrar credenciales/URI.
- **Patrón Requerido (Qué hacer en su lugar)**: Fallar cerrado (`resolve_tenant_id()` sin default en `main()`), cachear el toolbox como singleton protegido por `threading.Lock()`, exigir `^\d{4}-\d{2}-\d{2}$` estricto y envolver herramientas en `_run_tool_safely()` sanitizando errores internos.
- **Verificación / Prueba de Regresión**: `ai-service/tests/test_qa_regression.py` (`test_mcp_server_tenant_validation_singleton_and_error_sanitization`).

---

## 3. IA, Guardrails Agénticos y MCP

### AP-08 — Dejar ramas de proveedor determinístico/mock sin respuesta cuando faltan subconjuntos de catálogo
- **Anti-Pattern (Qué evitar)**: Asumir que todo tenant tiene productos promocionales (`is_small=True`) o un catálogo no vacío dentro de `MockLLMProvider.run()`.
- **Referencia de Hallazgo Real y Causa Raíz (`QA-AI-01`)**: En `ai-service/app/agent/orchestrator.py`, una consulta de simulación (`wants_sim=True`) sobre un tenant sin productos `is_small` (o catálogo vacío) dejaba `parts_es`/`parts_en` vacíos y devolvía `answer: ""`.
- **Patrón Requerido (Qué hacer en su lugar)**: Implementar siempre una rama de respaldo explícita (simular sobre producto regular disponible o emitir mensaje guía bilingüe sin cifras `$` inventadas) asegurando invariante `answer.strip() != ""` y `grounded == True`.
- **Verificación / Prueba de Regresión**: `ai-service/tests/test_qa_regression.py` (`test_mock_llm_simulation_without_small_products_or_empty_catalog_never_blank`).

### AP-09 — Verificar *numeric grounding* por coincidencia de subcadenas (`in haystack`)
- **Anti-Pattern (Qué evitar)**: Comprobar si un monto monetario citado por el LLM aparece como subcadena dentro del JSON serializado de herramientas.
- **Referencia de Hallazgo Real y Causa Raíz (`QA-AI-02`)**: `verify_numeric_grounding()` en `ai-service/app/agent/orchestrator.py` aceptaba un falso `$5.00` porque `"5"` coincidía dentro de `"15.20"` o `"2026-11-05"`; al mismo tiempo, `calculate_order_items_pricing` (`business_tools.py`) no exponía `"promo_rule": "3x$1.00"`, haciendo que la cita dependiera de una coincidencia espuria.
- **Patrón Requerido (Qué hacer en su lugar)**: Extraer valores numéricos reales (excluyendo fechas ISO) con `_extract_grounded_numbers()` y comparar por tolerancia numérica (`abs(val - g) < 1e-6`), emitiendo explícitamente constantes de negocio (`"promo_rule": "3x$1.00"`) en la salida de la herramienta.
- **Verificación / Prueba de Regresión**: `ai-service/tests/test_qa_regression.py` (`test_verify_numeric_grounding_prevents_substring_bypass_and_handles_formats`) y `evals/run_evals.py --mode mock --real-onnx` (`24/24`).

### AP-10 — Auditar solo turnos `user` en el historial, omitir normalización zero-width o compartir sesiones ONNX sin lock
- **Anti-Pattern (Qué evitar)**: Inspeccionar únicamente `h.role == "user"` en `request.history`, aplicar regex léxicos sin limpiar caracteres Unicode invisibles, o inicializar `onnxruntime.InferenceSession` sin sincronización.
- **Referencia de Hallazgo Real y Causa Raíz (`QA-AI-03`)**: En `ai-service/app/agent/orchestrator.py` y `ai-service/app/guard/harness.py`, un cliente podía contrabandear instrucciones maliciosas en un turno `role="assistant"`, evadir reglas léxicas con `\u200b` (`"ig\u200bnore..."`), o generar carreras de inicialización en `_get_session()`.
- **Patrón Requerido (Qué hacer en su lugar)**: Escanear ambos roles (`user` y `assistant`) en `history[-10:]`, eliminar caracteres zero-width/bidi (`\u200b-\u200f`, `\u202a-\u202e`, `\ufeff`) antes de evaluar reglas léxicas y proteger `_get_session()` con `threading.Lock()`.
- **Verificación / Prueba de Regresión**: `ai-service/tests/test_qa_regression.py` (`test_prompt_guard_blocks_assistant_history_smuggling_and_zero_width_obfuscation`).

### AP-11 — Confiar en validación regex de fechas sin calendario real ni filtro de tenant en joins SQL
- **Anti-Pattern (Qué evitar)**: Validar fechas únicamente con `^\d{4}-\d{2}-\d{2}$` en esquemas Pydantic de herramientas o filtrar solo la tabla principal (`o.user_id = %s`) en consultas `JOIN` multi-tenant.
- **Referencia de Hallazgo Real y Causa Raíz (`QA-AI-05`)**: `SalesSummaryArgs`, `TopProductsArgs` y `OpenDaysArgs` (`ai-service/app/schemas.py`) dejaban pasar fechas inexistentes como `2026-02-31` o `end < start`, y `PostgresTenantRepository.get_top_products` (`ai-service/app/db.py`) solo filtraba `o.user_id = %s` sin `AND p.user_id = %s`.
- **Patrón Requerido (Qué hacer en su lugar)**: Validar calendario real con `date.fromisoformat` y orden cronológico en Pydantic, y duplicar el predicado `user_id = %s` en toda tabla tenant unida por `JOIN` como defensa en profundidad.
- **Verificación / Prueba de Regresión**: `ai-service/tests/test_qa_regression.py` (`test_tool_schemas_reject_invalid_calendar_dates_and_db_filters_product_tenant`).

### AP-19 — Ocultar incompatibilidades de SDK externo mediante stubs en `sys.modules` e importar rutas de una sola versión mayor
- **Anti-Pattern (Qué evitar)**: Inyectar módulos falsos en `sys.modules` durante las pruebas unitarias sin mantener un smoke test que importe el SDK instalado real, y acoplar imports de nivel superior a una sola versión mayor del SDK (ej. `from mcp.server.fastmcp import FastMCP` exclusivo de `mcp` 1.x).
- **Referencia de Hallazgo Real y Causa Raíz (`QA-MCP-02`)**: `mcp-server/server.py` fallaba al arrancar con `ModuleNotFoundError: No module named 'mcp.server.fastmcp'` frente al paquete `mcp` 2.x instalado (donde el servidor vive en `mcp.server.mcpserver.MCPServer`), defecto enmascarado porque los tests stubbeaban `mcp` en `sys.modules`.
- **Patrón Requerido (Qué hacer en su lugar)**: Implementar compatibilidad explícita entre versiones mayores soportadas (`mcp.server.fastmcp.FastMCP` con fallback a `mcp.server.mcpserver.MCPServer as FastMCP`) y exigir siempre al menos una prueba de integración que importe el módulo real contra la dependencia instalada (`pytest.importorskip`) sin stubs.
- **Verificación / Prueba de Regresión**: `ai-service/tests/test_qa_regression.py` (`test_mcp_server_imports_cleanly_against_installed_mcp_sdk` verificando `mcp.list_tools()` sobre las 5 herramientas reales).

---

## 4. Frontend, UI Responsiva y Zonas Horarias

### AP-12 — Mostrar barras de navegación densas en `lg:` (`1024px`) sin presupuesto de ancho
- **Anti-Pattern (Qué evitar)**: Colocar 8+ botones de navegación + alertas + selector de idioma + menú de usuario en fila única desde `lg:flex` (`1024px`) sin `whitespace-nowrap` ni truncado.
- **Referencia de Hallazgo Real y Causa Raíz (`FE-01`)**: En `frontend/src/App.js`, el header desbordaba a `1448px` en viewport `1024x768` y `1538px` en `1280x800`, expulsando `ES | EN` y el perfil fuera de pantalla y envolviendo botones en dos líneas.
- **Patrón Requerido (Qué hacer en su lugar)**: Mantener el menú drawer en `<1280px` (`xl:`), mostrar la barra inline desde `xl:flex` con texto compacto (`text-xs whitespace-nowrap`), truncar nombres largos (`truncate max-w-[...]`) y ubicar avisos de estado (`showTrialWarning`) en su propia sub-franja dentro de `<header>`.
- **Verificación / Prueba de Regresión**: QA CDP en `375x812`, `768x1024`, `1024x768` y `1280x800` con `scrollWidth <= innerWidth` y `0` botones recortados/envueltos.

### AP-13 — Usar `position: fixed` dentro de un ancestro con `transform` CSS animado
- **Anti-Pattern (Qué evitar)**: Renderizar un Floating Action Button (`fixed bottom-6 right-6`) dentro de un contenedor que conserve `transform` mediante clases como `.animate-fadeIn` (`animation-fill-mode: forwards`).
- **Referencia de Hallazgo Real y Causa Raíz (`FE-02`)**: En `frontend/src/components/OrdersList.js`, `.animate-fadeIn` retenía `transform: translateY(0)`, convirtiéndose en el *containing block* del FAB y provocando que el botón `+` tapara el total `$2.00` y el chevron de la última orden en móvil (`375x812`).
- **Patrón Requerido (Qué hacer en su lugar)**: Extraer los elementos `position: fixed` como hermanos fuera del contenedor animado (`<> <div className="animate-fadeIn pb-24">...</div> <button className="fixed ...">+</button> </>`) y reservar padding inferior para que el FAB nunca obstruya filas finales.
- **Verificación / Prueba de Regresión**: Inspección visual CDP en `375x812` (`mobile_375x812_orders.png`) sin solapamiento sobre tarjetas ni botones.

### AP-14 — Confiar únicamente en `useState` para bloquear envíos duplicados (Double-Submit Race)
- **Anti-Pattern (Qué evitar)**: Depender solo de `if (sending) return;` o `disabled={loading}` sin un candado síncrono antes de que React confirme el re-render.
- **Referencia de Hallazgo Real y Causa Raíz (`FE-03`)**: En `Copilot.js` (y formularios de `Login.js`, `NewOrder.js`, `Products.js`), dos eventos `submit`/clic inmediatos ejecutaban la petición HTTP dos veces (`chatRequestsSent=3` en lugar de `2` pre-fix).
- **Patrón Requerido (Qué hacer en su lugar)**: Combinar el estado visual (`sending`) con una referencia síncrona (`const sendingRef = useRef(false)`) verificada y activada al inicio del handler y liberada en `finally`.
- **Verificación / Prueba de Regresión**: `frontend/src/__tests__/qaRegressions.test.js` (`Copilot blocks synchronous double-submit...`) y prueba CDP.

### AP-15 — Omitir `min-w-0` y `[overflow-wrap:anywhere]` en burbujas flex con texto largo continuo
- **Anti-Pattern (Qué evitar)**: Renderizar mensajes de usuario/IA dentro de contenedores `flex` sin `min-w-0` ni quiebre de palabras arbitrarias.
- **Referencia de Hallazgo Real y Causa Raíz (`FE-04`)**: En `frontend/src/components/Copilot.js`, una cadena continua de `2000` caracteres (`"AAAA..."`) sin espacios forzaba el ancho de la burbuja y rompía la vista móvil `375x812`.
- **Patrón Requerido (Qué hacer en su lugar)**: Aplicar `min-w-0` al contenedor flex de la burbuja y `break-words [overflow-wrap:anywhere]` al elemento de texto `<p>`.
- **Verificación / Prueba de Regresión**: QA CDP móvil `375x812` con payload de 2000 caracteres (`scrollWidth === 375`).

### AP-16 — Inicializar calendarios o gráficos mensuales con `new Date()` en zona local del navegador
- **Anti-Pattern (Qué evitar)**: Usar `new Date().getFullYear()`, `getMonth()` o `toLocaleDateString()` sin `timeZone: 'America/El_Salvador'` en pantallas de negocio.
- **Referencia de Hallazgo Real y Causa Raíz (`FE-05`)**: En `MonthlyCharts.js` y `OpenDays.js`, cuando el navegador operaba cerca de la medianoche UTC (ej. `2026-12-01T04:00:00Z`, aún `2026-11-30 22:00` en El Salvador `UTC-6`), la UI consultaba y titulaba el mes incorrecto (`diciembre` en vez de `noviembre`).
- **Patrón Requerido (Qué hacer en su lugar)**: Centralizar `getBusinessYearMonth` y `formatBusinessMonthYear` en `frontend/src/utils/dateUtils.js` fijados a `America/El_Salvador` y calcular días de semana con `Date.UTC(...)`.
- **Verificación / Prueba de Regresión**: `frontend/src/__tests__/qaRegressions.test.js` (`MonthlyCharts and OpenDays query America/El_Salvador month at UTC month boundary`).

### AP-17 — Permitir sincronizaciones RAG vacías y desalinear ventanas de historial cliente/servidor
- **Anti-Pattern (Qué evitar)**: Enviar llamadas de guardado + embeddings `pgvector` cuando todos los campos del perfil están vacíos, o truncar el historial en frontend con límites distintos al backend.
- **Referencia de Hallazgo Real y Causa Raíz (`FE-06`)**: `Copilot.js` permitía sincronizar un perfil vacío (desperdiciando cómputo y DB) y enviaba hasta `8` turnos mientras el backend soporta `10` sin vigilar el techo de `6000` caracteres en cliente.
- **Patrón Requerido (Qué hacer en su lugar)**: Validar que al menos un campo del perfil tenga contenido (`copilot.emptyProfileError`) antes de invocar `saveProfile`/`syncKnowledge`, y sincronizar los límites de historial (`10` turnos y techo `6000` chars) con `ai-service`.
- **Verificación / Prueba de Regresión**: `frontend/src/__tests__/qaRegressions.test.js` (`Copilot blocks empty business profile...` y `Copilot preserves at most 10 recent turns...`).

### AP-18 — Superponer etiquetas de texto en celdas de calendario pequeñas (`<640px`)
- **Anti-Pattern (Qué evitar)**: Colocar badges de texto absolutos (`top-1 left-1`, `"Hoy"`) sobre celdas cuadradas en pantallas de `375px`.
- **Referencia de Hallazgo Real y Causa Raíz (`FE-07`)**: En `frontend/src/components/OpenDays.js`, la etiqueta `"Hoy"` se superponía al número del día `30` en vista móvil `375x812`.
- **Patrón Requerido (Qué hacer en su lugar)**: Ocultar el badge textual en móviles (`hidden sm:inline`) apoyándose en indicadores no obstructivos (degradado azul, `ring-2` y leyenda inferior).
- **Verificación / Prueba de Regresión**: Captura CDP en `375x812` verificando legibilidad limpia del día actual.
