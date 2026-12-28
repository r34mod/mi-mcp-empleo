# agent.md — mi-mcp-empleo

Guía de visión, arquitectura, funcionamiento y reglas de trabajo para agentes de IA y desarrolladores que colaboren en **`mi-mcp-empleo`**.

---

## 2. Idea y visión del proyecto

**`mi-mcp-empleo`** es un asistente de búsqueda y envío de candidaturas laborales en España, diseñado para **cualquier perfil profesional** (comercio/supermercados, hostelería, administración/ADE, educación, logística y transporte, sanidad y cuidados, industria, atención al cliente, construcción y tecnología), no solo perfiles IT.

El objetivo final es un flujo **fluido, sencillo y fiable**:

2. El usuario **sube su CV** (PDF/DOCX) o **crea un perfil** indicando sus estudios, experiencia, carnets, idiomas, jornada deseada, ubicación y radio en km.
3. El sistema **busca y evalúa ofertas de empleo de forma autónoma**, cruzando requisitos reales, distancia geográfica (incluyendo provincias limítrofes) y referencias salariales mínimas de Convenios Colectivos (BOE).
4. Para las ofertas con canal de correo electrónico directo (`email_directo`), el software **redacta y envía correos adjuntando el CV del usuario de forma autónoma y sin fallos**, evitando duplicados, correos inválidos o adjuntos corruptos.
5. Todo el sistema se expone como un **servidor MCP (Model Context Protocol)** utilizable desde **Claude, ChatGPT, Gemini** y cualquier otro cliente compatible.

> **Principio rector:** *Nunca fallar ni improvisar en el envío del CV.* Es preferible bloquear o dejar en cola una candidatura ante cualquier duda que enviar un correo duplicado, a una dirección equivocada, con placeholders sin rellenar o sin el CV adjunto íntegro.

---

## 3. Estado actual vs. arquitectura objetivo

### Ya implementado (MVP actual)

- **Esquema de dominio (`src/domain/`)**: `JobOffer` validado con Zod, taxonomía laboral española (`SECTORS`, jornadas, contratos, requisitos no-tech, canales `ats_web` / `email_directo` / `portal_externo`).
- **Conectores ATS y agregadores modulares (`src/adapters/`)**: `Workday`, `SAP SuccessFactors`, `TalentClue`, `Viterbit`, `Greenhouse`, `Lever`, `Personio`, `SmartRecruiters`, `Arbeitnow`, `Jooble España`, `Adzuna España` y `GenericFeed` (JSON-LD `schema.org/JobPosting`, RSS/Atom/XML y JSON local/remoto), con cliente HTTP respetuoso (`PoliteHttpClient`), metadatos de fuentes (`category`, `sectors`, `scope`, `refreshIntervalHours`) y auditoría sin escritura (`npm run sources:check`).
- **Pipeline de indexación (`src/indexer/`, `src/cli/crawl.ts`)**: normalización, deduplicación por `fingerprint`, persistencia atómica y *stale carry-over* cuando una fuente falla.
- **Geolocalización española (`src/geo/`)**: resolución de municipios, provincias, códigos INE y códigos postales con cálculo de distancia Haversine por radio en km.
- **Normalizador y clasificador (`src/normalizer/`)**: detección de 13 sectores españoles, jornada, contrato, idiomas (MCER), requisitos no-tech (incl. TIP seguridad, TPC construcción, ADR, carnet D, fitosanitarios), salario publicado y extracción inteligente de email de candidatura (ignorando `noreply`/`rgpd`/`dpo`).
- **Convenios Colectivos BOE (`src/salaries/`, `data/convenios/`)**: 13 tablas de referencia validadas cubriendo todas las ramas principales de empleo en España (Comercio, Hostelería, Oficinas/ADE, Enseñanza, Logística/Transporte, Sanidad/Cuidados, Industria/Metal, Contact Center, Construcción, Consultoría/TIC, Seguridad/Limpieza, Comercial/Publicidad y Agroalimentario).
- **Perfil y CV validado (`src/profile/`)**: esquemas Zod (`CandidateProfileSchema`, `CvMetadataSchema`), repositorio atómico local en `data/private/profile.json` (`src/profile/repository.ts`, carpeta ignorada por Git), copia segura en bóveda privada, validación de cabecera mágica (`%PDF-` / `PK\x03\x04` DOCX), límite de tamaño (5 MB) e integridad `SHA-256` (`src/profile/cv-validator.ts`).
- **Motor de matching (`src/matching/matcher.ts` + `src/mcp/tools/match-jobs-for-profile.ts`)**: filtros excluyentes con motivo explícito (lista negra de empresas/dominios, `fingerprint` ya enviado, distancia `> maxRadiusKm` con Haversine, `noOwnVehicle`, salario bajo), puntuación transparente `0–100`, `salaryContext` (`publicado` vs `convenio_boe`), `matchedRequirements`, `missingRequirements` y `reasons` en español.
- **Motor de envío autónomo de correos (`src/mailer/`)**:
  - Máquina de 11 estados (`discovered`, `matched`, `drafted`, `queued`, `sending`, `sent`, `failed_retryable`, `failed_permanent`, `skipped`, `needs_review`, `bounced`) y auditoría atómica en `data/private/applications.json` (`src/mailer/store.ts`).
  - Redactor seguro (`src/mailer/drafter.ts`) que usa solo datos reales del perfil, respeta el asunto literal exigido por la oferta y bloquea placeholders (`{{...}}`, `[NOMBRE]`, `TODO`, `TBD`).
  - Gate pre-envío obligatorio (`src/mailer/preflight.ts`): `active: true`, idempotencia por `(profileId, offerFingerprint)`, enfriamiento por destinatario, formato RFC, bloqueo `noreply`/RGPD/dominios de ejemplo/empresas excluidas, verificación DNS MX y revalidación de CV en disco (magic bytes + `SHA-256`).
  - Transportes (`src/mailer/transports/`): `DryRunTransport` (por defecto), `InMemoryTransport` (tests) y `SmtpTransport` (`SMTP_*` vía env vars). Persistencia de `sending` antes del envío, backoff en errores 4xx, fallo permanente en 5xx y `needs_review` ante cortes inciertos de red (`src/mailer/sender.ts`).
- **Planificador autónomo (`src/scheduler/cycle.ts` + `src/cli/run-cycle.ts`)**:
  - Orquesta el ciclo completo `crawl` (opcional según frescura `maxIndexAgeMinutes`) → `match` → `draft` + `preflight` → acción según modo (`dry_run`, `confirm_before_send` dejando en `queued`, o `autonomous` respetando `maxPerDay`/`maxPerHour`).
  - Separa ofertas `ats_web` / `portal_externo` como pendientes de inscripción asistida con URL oficial y datos clave del candidato.
  - Respeta el *kill switch* (`active: false` o `paused: true`) deteniendo cualquier envío de inmediato.
  - Ejecutable desde CLI/cron con `npm run cycle` y desde IA mediante la herramienta MCP `run_autonomous_cycle`.
- **Servidor MCP (`src/mcp/`)**:
  - Transportes: `stdio` (local) y `Streamable HTTP` (`/mcp` + `/health`).
  - Herramientas activas (12):
    - `find_jobs`, `get_job_details`, `salary_convention_lookup`, `build_search_links`
    - `upsert_candidate_profile`, `get_candidate_profile`, `register_cv`
    - `match_jobs_for_profile`, `preview_application_email`, `send_application`, `list_applications`, `run_autonomous_cycle`

### Roadmap / mejoras futuras

- **Extracción automática de CV a perfil (`src/profile/parser` — pendiente)**: leer el texto de un PDF/DOCX subido para pre-rellenar estudios, carnets, idiomas y experiencia automáticamente.
- **Proveedores OAuth2 (Gmail API / Microsoft Graph) y autenticación HTTP Bearer/OAuth para `/mcp` remoto**.

---

## 4. Arquitectura del sistema

```text
                        ┌────────────────────────────────────┐
                        │   Clientes IA compatibles con MCP  │
                        │  Claude · ChatGPT · Gemini · otros │
                        └────────────────┬───────────────────┘
                                         │ stdio / Streamable HTTP (/mcp)
                        ┌────────────────▼───────────────────┐
                        │        Servidor MCP (src/mcp)      │
                        │  Tools: búsqueda, detalle, BOE,    │
                        │  perfil/CV, matching, envíos*      │
                        └───────┬──────────────────┬─────────┘
                                │                  │
        ┌───────────────────────▼──┐        ┌──────▼──────────────────────┐
        │  Búsqueda e Indexación   │        │   Candidato y Autonomía*    │
        │  - src/adapters/ (ATS)   │        │  - src/profile/ (Perfil+CV) │
        │  - src/normalizer/       │        │  - src/matching/ (Scoring)  │
        │  - src/geo/ (radio km)   │        │  - src/scheduler/ (Ciclos)  │
        │  - src/salaries/ (BOE)   │        └──────┬──────────────────────┘
        │  - src/indexer/          │               │
        └──────────────┬───────────┘        ┌──────▼──────────────────────┐
                       │                    │  Motor de Envío Fiable*     │
        ┌──────────────▼───────────┐        │  - Validación CV + email/MX │
        │  Almacenamiento Local    │        │  - Idempotencia y cola      │
        │  - data/index/jobs.json  │        │  - Dry-run / aprobación     │
        │  - data/convenios/*.json │        │  - SMTP / OAuth3 + audit    │
        │  - data/geo/             │        └──────┬──────────────────────┘
        │  - data/private/* (CV,   │               │
        │    perfil, logs envíos)* │        ┌──────▼──────────────────────┐
        └──────────────────────────┘        │   Empresas (email_directo)  │
                                            │   y enlaces ats_web / portal│
                                            └─────────────────────────────┘

* Módulos previstos en el roadmap.
```

---

## 5. Cómo funcionará el flujo completo (de principio a fin)

### Paso 2 — Alta de perfil o carga de CV
- El usuario entrega su CV (PDF o DOCX) **o** rellena sus datos desde la IA / CLI:
  - Nombre completo, email de respuesta (donde recibirán las entrevistas) y teléfono opcional.
  - Municipio o código postal + radio máximo de desplazamiento en km.
  - Estudios/titulación, experiencia previa, carnets/certificados (B, C+E, carretillero, manipulador de alimentos, Máster de Profesorado, delitos sexuales, colegiación, etc.) e idiomas (MCER).
  - Sectores objetivo, jornadas/contratos aceptados, salario mínimo deseado y exclusiones (p. ej. no disponer de vehículo propio).
- El CV original se guarda en local (fuera de Git), se verifica su cabecera real (`%PDF-` o `PK\x03\x04` para DOCX), se calcula su `SHA-256` y se define un nombre de adjunto limpio (p. ej. `CV_Nombre_Apellido.pdf`).

### Paso 3 — Búsqueda periódica y normalización
- El pipeline (`src/cli/crawl.ts` / `runIndexingPipeline`) consulta las fuentes configuradas en `data/sources.json`.
- Cada oferta se normaliza con:
  - Coordenadas WGS84 y provincia INE.
  - Requisitos no-tech e idiomas.
  - Salario publicado o estimación mínima de Convenio Colectivo BOE (`data/convenios/`).
  - Canal de inscripción: `email_directo` (candidata a envío automático), `ats_web` o `portal_externo` (se entrega enlace listo para inscripción asistida).

### Paso 4 — Emparejamiento (matching)
- Se filtran ofertas según requisitos excluyentes, distancia por radio, disponibilidad y salario mínimo (publicado o convenio BOE).
- Cada oferta compatible recibe una puntuación y una explicación clara (por qué encaja, distancia en km, salario estimado y requisitos cumplidos o pendientes).
- Se descartan ofertas ya enviadas o bloqueadas por el usuario (por empresa, dominio o `fingerprint`).

### Paso 5 — Redacción personalizada
- Solo para ofertas `email_directo` con email válido:
  - Asunto claro y específico según las instrucciones de la oferta (si la oferta exige un asunto concreto como `'Cocinero Valencia'`, **se respeta literalmente**).
  - Cuerpo breve, profesional y adaptado al puesto, destacando únicamente datos reales del perfil/CV (sin inventar experiencia, titulaciones ni idiomas).
  - Verificación automática de ausencia de placeholders (`{{...}}`, `[NOMBRE]`, `TODO`, etc.).

### Paso 6 — Envío autónomo sin fallos (pipeline crítico)
Todo correo pasa por un proceso determinista y auditable:

2. **Comprobaciones pre-envío (gate obligatorio):**
   - El perfil está completo y activo (no en pausa).
   - La oferta sigue vigente y no se ha enviado antes a esa combinación `(profileId, offerFingerprint)` ni al mismo `(recipientEmail, offerTitle)` dentro de la ventana de enfriamiento.
   - El correo destino cumple formato RFC válido, no pertenece a listas de bloqueo (`noreply@`, `no-reply@`, dominios de ejemplo o empresas excluidas) y su dominio tiene registros **MX válidos**.
   - El archivo CV existe, es legible, tamaño `> 0` y `<=` límite configurado (por defecto 5 MB), coincide con el `sha256` registrado y su cabecera coincide con su tipo MIME (`application/pdf` o DOCX).
   - Asunto y cuerpo no están vacíos, no contienen placeholders y cumplen límites de longitud.
3. **Modos de operación:**
   - `dry_run` (por defecto en desarrollo/primera configuración): genera vista previa exacta (destinatario, asunto, cuerpo, nombre/tamaño/hash del adjunto) sin enviar nada.
   - `confirm_before_send`: deja las candidaturas en cola para confirmación rápida del usuario desde el chat MCP.
   - `autonomous`: envía automáticamente respetando topes estrictos (`maxPerDay`, `maxPerHour`, mínimo intervalo entre correos, ventana horaria opcional).
4. **Máquina de estados persistida:**
   `discovered → matched → drafted → queued → sending → sent` (o `failed_retryable`, `failed_permanent`, `skipped`, `bounced`).
   - La transición a `sending` se persiste **antes** de llamar al proveedor de correo para impedir dobles envíos si el proceso se interrumpe.
   - Reintentos con *backoff* exponencial solo para errores transitorios (timeouts, 430, 4xx SMTP); nunca reintentar errores permanentes (550 buzón inexistente, adjunto inválido).
   - Si no hay certeza tras un corte de red durante el envío, se marca como `needs_review` en lugar de reenviar a ciegas.
5. **Confirmación y registro de auditoría:**
   - Se guarda `messageId` del proveedor, fecha/hora ISO, destinatario, asunto, hash del cuerpo, `cvSha256`, nombre del adjunto enviado, estado y respuesta del servidor.
   - El envío nunca se considera `sent` si el proveedor no confirma explícitamente la aceptación del mensaje.
6. **Canales no-email (`ats_web`, `portal_externo`):**
   - No se finge envío por correo. Se devuelve un resumen con la URL oficial, los datos clave del perfil y el texto listo para pegar.

### Paso 7 — Integración universal como MCP
- **Clientes locales (`stdio`)**: Claude Desktop, Cursor, Antigravity, clientes CLI (`npm run mcp:stdio` o `dist/mcp/transports/stdio.js`).
- **Clientes web/remotos (`Streamable HTTP`)**: ChatGPT, Gemini u otros clientes remotos apuntando al endpoint `/mcp` (requerirá capa de autenticación Bearer/OAuth y HTTPS al exponerse fuera de `128.0.0.1`).
- **Herramientas actuales**:
  - `find_jobs`: búsqueda con filtros por sector, provincia, radio en km, jornada, contrato, requisitos no-tech, exclusiones, salario mínimo (con estimación BOE) y canal.
  - `get_job_details`: ficha completa y contexto legal del convenio BOE.
  - `salary_convention_lookup`: consulta directa de tablas salariales BOE.
- **Herramientas planificadas** (para mantener la experiencia sencilla desde la IA):
  - `upsert_candidate_profile` / `get_candidate_profile`: crear, editar o consultar el perfil del usuario.
  - `register_cv`: registrar/validar el CV local (PDF/DOCX) y devolver sus metadatos y checksum.
  - `match_jobs_for_profile`: buscar y puntuar ofertas adecuadas al perfil actual.
  - `preview_application_email`: preparar el borrador exacto y ejecutar todas las validaciones pre-envío.
  - `send_application`: enviar (o simular con `dry_run`) una candidatura `email_directo` con idempotencia garantizada.
  - `list_applications`: historial, estados, fallos y enlaces pendientes de portales ATS.
  - `run_autonomous_cycle`: lanzar búsqueda + matching + envío/cola respetando los límites y el modo configurado.

---

## 6. Seguridad y privacidad

- **Datos sensibles fuera del repositorio**: el CV, el perfil del usuario, el historial de candidaturas y las credenciales SMTP/OAuth3 deben vivir en rutas ignoradas por Git (p. ej. `data/private/` y `.env`).
- **Nunca hardcodear credenciales**: usar variables de entorno (p. ej. `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, tokens OAuth3).
- **Veracidad del CV**: el sistema no debe inventar experiencia, estudios, carnets ni idiomas al redactar correos.
- **Transparencia de salario**: distinguir siempre entre salario `publicado` y referencia mínima de `convenio_boe`, e indicar que las tablas BOE excluyen pluses provinciales/antigüedad/nocturnidad.
- **Anti-spam y reputación**: respetar `maxPerDay`/`maxPerHour`, bloquear dominios `noreply`, y permitir al usuario activar una lista negra de empresas o pausar el envío autónomo de inmediato (`kill switch`).

---

## 7. Estructura actual del repositorio

```text
mi-mcp-empleo/
├── data/
│   ├── convenios/          # 13 tablas JSON de Convenios Colectivos BOE (validadas con Zod)
│   ├── geo/                # Dataset de municipios y códigos postales españoles
│   ├── index/              # Índice generado (jobs.json)
│   ├── private/            # Ignorado por Git: profile.json, cvs/ y applications.json
│   ├── samples/            # Ofertas de muestra offline (19 ofertas multisectoriales)
│   └── sources.json        # Configuración de fuentes ATS y agregadores
├── src/
│   ├── adapters/           # Workday, SuccessFactors, TalentClue, Viterbit, Greenhouse, Lever, Personio, Adzuna, GenericFeed
│   ├── cli/                # crawl.ts y run-cycle.ts (npm run cycle para cron)
│   ├── domain/             # Esquemas Zod (JobOffer, JobIndex) y taxonomía española (13 sectores)
│   ├── geo/                # Resolución geográfica y distancia Haversine
│   ├── indexer/            # Pipeline y escritura atómica del índice
│   ├── mailer/             # Redacción, validación pre-envío, transportes (DryRun/InMemory/SMTP) y auditoría
│   ├── matching/           # Motor de emparejamiento perfil-oferta explicable
│   ├── mcp/                # server.ts, tools/ (11 herramientas) y transportes (stdio, http)
│   ├── normalizer/         # Clasificación sector/jornada/contrato/requisitos/salario/email
│   ├── profile/            # Esquemas Zod, validador de CV (magic bytes + SHA-256) y repositorio atómico
│   ├── salaries/           # Esquema, repositorio y estimador de Convenios BOE
│   └── scheduler/          # Orquestador de ciclos autónomos (crawl -> match -> send/assist)
└── tests/                  # Suite Vitest (profile, matching, mailer, scheduler, dominio, geo, convenios, normalizer, ATS, MCP)
```

---

## 8. Reglas para agentes y contribuciones

2. **Validar todo con Zod**: tanto las ofertas como los convenios (`data/convenios/*.json`), el perfil del usuario y las entradas/salidas de herramientas MCP.
3. **Convenios BOE reales y verificables**:
   - El campo `sector` debe existir en `SECTORS` (`src/domain/taxonomy.ts`).
   - Prohibido inventar códigos `BOE-A-...` o URLs. Cada convenio debe usar una referencia oficial real, `boeUrl` de `boe.es`, importes coherentes (`annualGrossMinEur === monthlyGrossMinEur * paymentsPerYear`) y suelo igual o superior al SMI vigente.
4. **Prioridad absoluta en tests del mailer (cuando se implemente)**:
   - Nunca probar contra servidores SMTP reales en unit tests; usar transportes simulados/en memoria.
   - Cubrir siempre: idempotencia (no duplicar envío), validación de cabecera/tamaño/SHA-255 del adjunto, rechazo de emails inválidos/sin MX/`noreply`, detección de placeholders, manejo de errores 4xx vs 5xx, respeto del asunto exigido por la oferta y modo `dry_run`.
5. **Comandos de verificación obligatorios antes de hacer commit/merge**:
   ```bash
   npm run typecheck
   npm test
   npm run build
   ```
6. **Idioma y estilo**: TypeScript ESM (Node.js >= 22), código y contratos claros, textos y mensajes orientados al usuario en español natural.
7. **Mantener este documento actualizado**: cada vez que un módulo del roadmap (`profile`, `matching`, `mailer`, `scheduler`) pase a estar implementado o cambien las herramientas MCP, moverlo de la sección *Roadmap* a *Ya implementado*.
