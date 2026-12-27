# mi-mcp-empleo

Servidor **MCP (Model Context Protocol)** open-source en **TypeScript / Node.js** para buscar, normalizar y consultar ofertas de empleo **generalistas en España** (comercio y supermercados, hostelería, oficinas/ADE, educación, logística, sanidad, mantenimiento, atención al cliente y más).

## Características principales

- **Esquema `JobOffer` adaptado al mercado laboral español:**
  - Ubicación normalizada con **código postal, municipio, provincia, código INE y coordenadas WGS84** para filtrar por **radio en km** (incluso cruzando límites provinciales, p. ej. Getafe ↔ Illescas).
  - **Tipo de jornada** (`completa`, `parcial`, `intensiva`, `fines_de_semana`, `turnos`) y horas semanales.
  - **Tipo de contrato** (`indefinido`, `temporal`, `fijo_discontinuo`, `sustitucion`, `practicas`).
  - **Requisitos no-tech estructurados** (`carnet_b`, `carnet_carretillero`, `vehiculo_propio`, `manipulador_alimentos`, `master_profesorado`, `certificado_delitos_sexuales`, `tpv_caja`, `idiomas` con nivel MCER, etc.).
  - **Canal de inscripción** (`ats_web`, `email_directo`, `portal_externo`).
- **Conectores ATS y agregadores modulares (`src/adapters/`):**
  - Interfaz común `JobSourceAdapter` con cliente HTTP respetuoso (*throttling* por dominio y reintentos con `Retry-After`).
  - Conectores incluidos: **Workday**, **SAP SuccessFactors**, **TalentClue**, **Viterbit**, **Greenhouse**, **Lever**, **Personio**, **SmartRecruiters**, **Adzuna España** y **GenericFeed** (JSON-LD `schema.org/JobPosting`, RSS/Atom/XML y JSON local/remoto).
- **Módulo de Convenios Colectivos BOE (`src/salaries/` + `data/convenios/`):**
  - Cubre las 13 ramas principales de empleo en España con tablas oficiales BOE (Comercio/Grandes Almacenes, Hostelería ALEH, Oficinas y Despachos, Enseñanza Concertada, Logística y Transporte, Sanidad Privada y Cuidados, Industria/Metal, Contact Center, Construcción, Consultoría y TIC, Seguridad y Servicios Auxiliares, Comercial/Publicidad y Agroalimentario/Industrias Cárnicas).
- **Perfil, CV validado y envío autónomo sin fallos (`src/profile/`, `src/matching/`, `src/mailer/`):**
  - Guarda perfiles y CVs (`.pdf`/`.docx`) en `data/private/` (ignorado por Git) verificando cabecera mágica, tamaño y huella `SHA-256`.
  - Empareja automáticamente cualquier perfil contra todas las ofertas (estudios, experiencia, carnets, idiomas, radio en km y salario/convenio BOE).
  - Envía correos adjuntando el CV mediante SMTP/TLS (`nodemailer`) con puerta pre-envío (formato, MX, bloqueo de `noreply`/RGPD, sin placeholders, asunto literal exigido por la oferta), idempotencia anti-duplicados, límites horarios/diarios, modos `dry_run` / `confirm_before_send` / `autonomous` y auditoría completa.
- **Servidor MCP (`src/mcp/`):**
  - Herramientas de búsqueda y convenios: `find_jobs`, `get_job_details`, `salary_convention_lookup`.
  - Herramientas de perfil y envío autónomo: `upsert_candidate_profile`, `get_candidate_profile`, `register_cv`, `match_jobs_for_profile`, `preview_application_email`, `send_application`, `list_applications`, `run_autonomous_cycle`.
  - Compatible con transporte **stdio** (Claude Desktop, Cursor, Antigravity) y **Streamable HTTP** (`/mcp`).

## Inicio rápido (local)

Requisitos: **Node.js >= 22**.

```bash
npm install
npm run sources:check  # Audita las fuentes habilitadas en data/sources.json sin modificar jobs.json
npm run crawl          # Genera data/index/jobs.json desde data/sources.json (respeta refreshIntervalHours)
npm run cycle          # Ejecuta un ciclo autónomo (crawl si está obsoleto -> match -> envío/simulación + enlaces ATS)
npm test               # Ejecuta la batería completa de tests
npm run build          # Compila TypeScript a dist/
```

### Arrancar la versión web (y despliegue gratuito en Vercel)

```bash
# En local (http://127.0.0.1:3334 + endpoint MCP en /api/mcp)
npm run web
```

Para alojarla **gratis en Vercel** (sin base de datos ni APIs de pago):
1. Sube este repositorio a GitHub y conéctalo en [vercel.com](https://vercel.com) (o ejecuta `npx vercel --prod`).
2. `vercel.json` compila automáticamente TypeScript (`npm run build`), sirve la interfaz desde `public/` y expone `/api/*` y `/mcp` mediante `api/index.mjs`.
3. **Actualización diaria automática:** el workflow `.github/workflows/daily-crawl.yml` ejecuta `npm run crawl` cada mañana a las 06:00 UTC (y admite disparo manual desde GitHub → Actions), valida tests e integridad del índice y actualiza `data/index/jobs.json` en `main` para que Vercel redespliegue automáticamente.

### Arrancar solo el servidor MCP

```bash
# Modo stdio (para clientes MCP locales)
npm run mcp:stdio

# Modo Streamable HTTP (http://127.0.0.1:3333/mcp)
npm run mcp:http
```

### Ejemplo de configuración en un cliente MCP (Claude Desktop / Cursor / Antigravity)

```json
{
  "mcpServers": {
    "empleo-espana": {
      "command": "node",
      "args": ["dist/mcp/transports/stdio.js"],
      "cwd": "/ruta/a/mi-mcp-empleo"
    }
  }
}
```

## Cómo añadir fuentes reales o nuevos convenios

1. **Añadir una empresa o portal:** edita `data/sources.json` activando alguna de las plantillas (`workday`, `talentclue`, `successfactors`, `viterbit` o `generic-feed`) y ejecuta `npm run crawl`.
2. **Añadir o actualizar un Convenio Colectivo:** crea o edita un archivo JSON en `data/convenios/` siguiendo el esquema de `src/salaries/schema.ts`. Se carga y valida automáticamente al arrancar.

## Licencia

MIT
