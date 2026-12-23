import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { JobIndex } from "../domain/job-offer.js";
import { getDefaultGeoResolver, type SpanishGeoResolver } from "../geo/resolver.js";
import { readJobIndex } from "../indexer/store.js";
import { getDefaultConventionRepository, type ConventionRepository } from "../salaries/repository.js";
import { executeFindJobs, FindJobsInputSchema } from "./tools/find-jobs.js";
import { executeGetJobDetails, GetJobDetailsInputSchema } from "./tools/get-job-details.js";
import {
  executeSalaryConventionLookup,
  SalaryConventionLookupInputSchema
} from "./tools/salary-convention-lookup.js";

export interface EmpleoServerDependencies {
  indexPath?: string;
  loadIndex?: () => JobIndex;
  geoResolver?: SpanishGeoResolver;
  conventionRepository?: ConventionRepository;
}

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
};

function defaultIndexPath(): string {
  if (process.env.EMPLEO_INDEX_PATH) {
    return resolve(process.env.EMPLEO_INDEX_PATH);
  }
  const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
  return resolve(projectRoot, "data/index/jobs.json");
}

function asJsonToolResult(payload: unknown, isError = false) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2)
      }
    ],
    ...(isError ? { isError: true } : {})
  };
}

export function createEmpleoMcpServer(deps: EmpleoServerDependencies = {}): McpServer {
  const geoResolver = deps.geoResolver ?? getDefaultGeoResolver();
  const conventionRepository = deps.conventionRepository ?? getDefaultConventionRepository();
  const indexPath = deps.indexPath ?? defaultIndexPath();

  let cachedIndex: JobIndex | undefined;
  const getIndex = (): JobIndex => {
    if (deps.loadIndex) {
      return deps.loadIndex();
    }
    if (!cachedIndex) {
      const loaded = readJobIndex(indexPath);
      if (!loaded) {
        throw new Error(
          `No se encontró el índice de ofertas en "${indexPath}". Ejecuta primero "npm run crawl" para generarlo.`
        );
      }
      cachedIndex = loaded;
    }
    return cachedIndex;
  };

  const server = new McpServer({
    name: "mi-mcp-empleo",
    version: "0.1.0"
  });

  server.registerTool(
    "find_jobs",
    {
      title: "Buscar ofertas de empleo en España",
      description:
        "Busca ofertas de empleo generalistas en España (comercio, hostelería, oficinas/ADE, educación, logística, sanidad, industria y más). Permite filtrar por sector, provincia o radio en km alrededor de un municipio/código postal, jornada, contrato, requisitos no-tech (carnet B, manipulador de alimentos, máster de profesorado, idiomas) y salario mínimo incluyendo estimaciones por Convenio Colectivo (BOE).",
      inputSchema: FindJobsInputSchema.shape,
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      try {
        const index = getIndex();
        const result = executeFindJobs(index, args, geoResolver);
        return asJsonToolResult(result);
      } catch (err) {
        return asJsonToolResult(
          { error: err instanceof Error ? err.message : String(err) },
          true
        );
      }
    }
  );

  server.registerTool(
    "get_job_details",
    {
      title: "Obtener detalle completo de una oferta",
      description:
        "Devuelve la ficha completa de una oferta por su ID (obtenido en find_jobs): ubicación exacta, requisitos no-tech e idiomas, canal de inscripción (web ATS, email directo o portal externo) y desglose salarial con notas del Convenio Colectivo BOE aplicable.",
      inputSchema: GetJobDetailsInputSchema.shape,
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      try {
        const index = getIndex();
        const result = executeGetJobDetails(index, args, conventionRepository);
        return asJsonToolResult(result, !result.found);
      } catch (err) {
        return asJsonToolResult(
          { error: err instanceof Error ? err.message : String(err) },
          true
        );
      }
    }
  );

  server.registerTool(
    "salary_convention_lookup",
    {
      title: "Consultar salarios mínimos según Convenio Colectivo (BOE)",
      description:
        "Consulta las tablas salariales mínimas de referencia según Convenio Colectivo oficial (BOE) en España por sector (comercio, hostelería, oficinas y despachos, enseñanza concertada), puesto o categoría profesional.",
      inputSchema: SalaryConventionLookupInputSchema.shape,
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      try {
        const result = executeSalaryConventionLookup(args, conventionRepository);
        return asJsonToolResult(result);
      } catch (err) {
        return asJsonToolResult(
          { error: err instanceof Error ? err.message : String(err) },
          true
        );
      }
    }
  );

  return server;
}
