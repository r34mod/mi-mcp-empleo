import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { JobIndex } from "../domain/job-offer.js";
import { getDefaultGeoResolver, type SpanishGeoResolver } from "../geo/resolver.js";
import { readJobIndex } from "../indexer/store.js";
import type { MxResolver } from "../mailer/preflight.js";
import { ApplicationSenderService } from "../mailer/sender.js";
import { ApplicationLedgerStore } from "../mailer/store.js";
import type { MailTransport } from "../mailer/transport.js";
import { CandidateProfileStore } from "../profile/store.js";
import { getDefaultConventionRepository, type ConventionRepository } from "../salaries/repository.js";
import {
  executeListApplications,
  executePreviewApplicationEmail,
  executeRunAutonomousCycle,
  executeSendApplication,
  ListApplicationsInputSchema,
  PreviewApplicationEmailInputSchema,
  RunAutonomousCycleInputSchema,
  SendApplicationInputSchema
} from "./tools/applications.js";
import {
  BuildSearchLinksInputSchema,
  executeBuildSearchLinks
} from "./tools/build-search-links.js";
import {
  executeMatchJobsForProfile,
  MatchJobsForProfileInputSchema
} from "./tools/match-jobs-for-profile.js";
import {
  executeGetCandidateProfile,
  executeRegisterCv,
  executeUpsertCandidateProfile,
  GetCandidateProfileInputSchema,
  RegisterCvInputSchema,
  UpsertCandidateProfileInputSchema
} from "./tools/candidate-profile.js";
import { executeFindJobs, FindJobsInputSchema } from "./tools/find-jobs.js";
import { executeGetJobDetails, GetJobDetailsInputSchema } from "./tools/get-job-details.js";
import {
  executeSalaryConventionLookup,
  SalaryConventionLookupInputSchema
} from "./tools/salary-convention-lookup.js";

export interface EmpleoServerDependencies {
  indexPath?: string;
  privateDir?: string;
  loadIndex?: () => JobIndex;
  geoResolver?: SpanishGeoResolver;
  conventionRepository?: ConventionRepository;
  profileStore?: CandidateProfileStore;
  ledgerStore?: ApplicationLedgerStore;
  mailTransport?: MailTransport;
  mxResolver?: MxResolver;
  skipMxCheck?: boolean;
}

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
};

const LOCAL_WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
};

const EXTERNAL_SEND_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true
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
  const profileStore = deps.profileStore ?? new CandidateProfileStore(deps.privateDir);
  const ledgerStore = deps.ledgerStore ?? new ApplicationLedgerStore(deps.privateDir);
  const senderService = new ApplicationSenderService({
    ledger: ledgerStore,
    transport: deps.mailTransport,
    mxResolver: deps.mxResolver,
    skipMxCheck: deps.skipMxCheck,
    geoResolver
  });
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
        "Consulta las tablas salariales mínimas de referencia según Convenio Colectivo oficial (BOE) en España para cualquier sector (comercio, hostelería, oficinas/ADE, educación, logística, sanidad, industria/metal, contact center, construcción, TIC, seguridad/limpieza, comercial/marketing y agroalimentario), puesto o categoría profesional.",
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

  server.registerTool(
    "build_search_links",
    {
      title: "Generar enlaces de búsqueda filtrados (InfoJobs, Indeed, LinkedIn y Empleo Público AGE)",
      description:
        "Genera URLs de búsqueda ya filtradas y codificadas (sin scraping) para InfoJobs, Indeed España, LinkedIn Jobs España y el Buscador de Empleo Público AGE (administracion.gob.es), heredando opcionalmente el perfil activo del candidato y adjuntando la referencia salarial mínima del Convenio Colectivo BOE aplicable.",
      inputSchema: BuildSearchLinksInputSchema.shape,
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      try {
        const result = executeBuildSearchLinks(args, {
          profileStore,
          geoResolver,
          conventionRepository
        });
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
    "upsert_candidate_profile",
    {
      title: "Crear o actualizar perfil de candidato",
      description:
        "Guarda en almacenamiento privado local el perfil del usuario (estudios, experiencia, carnets/certificaciones, idiomas, municipio y radio en km, sectores objetivo y política de envío de CV).",
      inputSchema: UpsertCandidateProfileInputSchema.shape,
      annotations: LOCAL_WRITE_ANNOTATIONS
    },
    async (args) => {
      try {
        return asJsonToolResult(executeUpsertCandidateProfile(args, profileStore));
      } catch (err) {
        return asJsonToolResult(
          { error: err instanceof Error ? err.message : String(err) },
          true
        );
      }
    }
  );

  server.registerTool(
    "get_candidate_profile",
    {
      title: "Consultar perfil de candidato",
      description: "Devuelve el perfil guardado del candidato, sus preferencias y el estado de su CV registrado.",
      inputSchema: GetCandidateProfileInputSchema.shape,
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      try {
        return asJsonToolResult(executeGetCandidateProfile(args, profileStore));
      } catch (err) {
        return asJsonToolResult(
          { error: err instanceof Error ? err.message : String(err) },
          true
        );
      }
    }
  );

  server.registerTool(
    "register_cv",
    {
      title: "Registrar y validar archivo CV (PDF/DOCX)",
      description:
        "Valida un archivo CV local (.pdf o .docx) comprobando tamaño, cabecera mágica e integridad SHA-256, guarda una copia protegida en la bóveda privada y lo vincula al perfil para envíos sin fallos.",
      inputSchema: RegisterCvInputSchema.shape,
      annotations: LOCAL_WRITE_ANNOTATIONS
    },
    async (args) => {
      try {
        const result = executeRegisterCv(args, profileStore);
        return asJsonToolResult(result, !result.registered);
      } catch (err) {
        return asJsonToolResult(
          { error: err instanceof Error ? err.message : String(err) },
          true
        );
      }
    }
  );

  server.registerTool(
    "match_jobs_for_profile",
    {
      title: "Emparejar ofertas de empleo con el perfil del candidato",
      description:
        "Analiza todas las ofertas indexadas contra el perfil del usuario (estudios, experiencia, requisitos no-tech, idiomas, distancia por radio y salario/convenio BOE), devolviendo puntuación explicable y canal de candidatura.",
      inputSchema: MatchJobsForProfileInputSchema.shape,
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      try {
        const index = getIndex();
        return asJsonToolResult(
          executeMatchJobsForProfile(
            args,
            index,
            profileStore,
            ledgerStore,
            geoResolver,
            conventionRepository
          )
        );
      } catch (err) {
        return asJsonToolResult(
          { error: err instanceof Error ? err.message : String(err) },
          true
        );
      }
    }
  );

  server.registerTool(
    "preview_application_email",
    {
      title: "Previsualizar y validar correo con CV antes de enviar",
      description:
        "Redacta el correo personalizado respetando instrucciones de asunto de la oferta y ejecuta todas las validaciones pre-envío (CV íntegro, email destino, MX, idempotencia, límites y ausencia de placeholders) sin enviar nada.",
      inputSchema: PreviewApplicationEmailInputSchema.shape,
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      try {
        const index = getIndex();
        const result = await executePreviewApplicationEmail(
          args,
          index,
          profileStore,
          senderService
        );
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
    "send_application",
    {
      title: "Enviar candidatura por correo adjuntando el CV validado",
      description:
        "Envía (o simula en dry_run / encola en confirm_before_send) una candidatura por correo electrónico adjuntando el CV verificado del candidato, con idempotencia estricta, comprobación SHA-256 y registro de auditoría.",
      inputSchema: SendApplicationInputSchema.shape,
      annotations: EXTERNAL_SEND_ANNOTATIONS
    },
    async (args) => {
      try {
        const index = getIndex();
        const result = await executeSendApplication(args, index, profileStore, senderService);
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
    "list_applications",
    {
      title: "Consultar historial y auditoría de candidaturas",
      description:
        "Lista los envíos de CV realizados, en cola, simulados o fallidos, incluyendo destinatario, huella SHA-256 del CV enviado y messageId confirmado por el servidor.",
      inputSchema: ListApplicationsInputSchema.shape,
      annotations: READ_ONLY_ANNOTATIONS
    },
    async (args) => {
      try {
        return asJsonToolResult(executeListApplications(args, ledgerStore));
      } catch (err) {
        return asJsonToolResult(
          { error: err instanceof Error ? err.message : String(err) },
          true
        );
      }
    }
  );

  server.registerTool(
    "run_autonomous_cycle",
    {
      title: "Ejecutar ciclo autónomo de búsqueda y envío de CV",
      description:
        "Empareja automáticamente ofertas compatibles para el perfil, procesa candidaturas email_directo respetando el modo y límites diarios/horarios (dry_run, confirm_before_send o autonomous), y devuelve enlaces listos para portales ATS.",
      inputSchema: RunAutonomousCycleInputSchema.shape,
      annotations: EXTERNAL_SEND_ANNOTATIONS
    },
    async (args) => {
      try {
        const index = getIndex();
        return asJsonToolResult(
          await executeRunAutonomousCycle(
            args,
            index,
            profileStore,
            ledgerStore,
            senderService,
            geoResolver,
            conventionRepository
          )
        );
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
