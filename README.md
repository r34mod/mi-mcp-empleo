# mi-mcp-empleo

Servidor **MCP (Model Context Protocol)** open-source en **TypeScript / Node.js** para buscar, normalizar y consultar ofertas de empleo **generalistas en España** (comercio y supermercados, hostelería, oficinas/ADE, educación, logística, sanidad, mantenimiento, atención al cliente y más).

## Características principales

- **Esquema `JobOffer` adaptado al mercado laboral español:**
  - Ubicación normalizada con **código postal, municipio, provincia, código INE y coordenadas WGS84** para filtrar por **radio en km** (incluso cruzando límites provinciales, p. ej. Getafe ↔ Illescas).
  - **Tipo de jornada** (`completa`, `parcial`, `intensiva`, `fines_de_semana`, `turnos`) y horas semanales.
  - **Tipo de contrato** (`indefinido`, `temporal`, `fijo_discontinuo`, `sustitucion`, `practicas`).
  - **Requisitos no-tech estructurados** (`carnet_b`, `carnet_carretillero`, `vehiculo_propio`, `manipulador_alimentos`, `master_profesorado`, `certificado_delitos_sexuales`, `tpv_caja`, `idiomas` con nivel MCER, etc.).
  - **Canal de inscripción** (`ats_web`, `email_directo`, `portal_externo`).
- **Conectores ATS modulares (`src/adapters/`):**
  - Interfaz común `JobSourceAdapter` con cliente HTTP respetuoso (*throttling* por dominio y reintentos con `Retry-After`).
  - Conectores incluidos: **Workday**, **SAP SuccessFactors**, **TalentClue**, **Viterbit** y **GenericFeed** (JSON-LD `schema.org/JobPosting`, RSS/Atom/XML y JSON local).
- **Módulo de Convenios Colectivos BOE (`src/salaries/` + `data/convenios/`):**
  - Estima referencias salariales mínimas según tablas oficiales (Comercio/Grandes Almacenes, Hostelería ALEH, Oficinas y Despachos, Enseñanza Concertada) cuando una oferta no publica sueldo.
- **Servidor MCP (`src/mcp/`):**
  - Herramientas: `find_jobs`, `get_job_details` y `salary_convention_lookup`.
  - Compatible con transporte **stdio** (local) y **Streamable HTTP** (`/mcp`).

## Inicio rápido (local)

Requisitos: **Node.js >= 22**.

```bash
npm install
npm run crawl      # Genera data/index/jobs.json desde data/sources.json
npm test           # Ejecuta la batería completa de tests (dominio, geo, convenios, ATS y MCP)
npm run build      # Compila TypeScript a dist/
```

### Arrancar el servidor MCP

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
