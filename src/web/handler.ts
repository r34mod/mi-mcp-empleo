import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import {
  getAuthRuntimeStatus,
  getSessionUser,
  handleBetterAuthRequest,
  type AuthRuntimeStatus
} from "../auth/better-auth.js";
import { getPgPool } from "../db/client.js";
import {
  computeApplicationStats,
  PostgresAppDataRepository,
  type AppDataRepository
} from "../db/repository.js";
import {
  CreateSavedSearchInputSchema,
  PatchTrackedApplicationInputSchema,
  SaveUserProfileInputSchema,
  UpsertTrackedApplicationInputSchema,
  type AccountUser
} from "../db/types.js";
import type { JobIndex } from "../domain/job-offer.js";
import { getDefaultGeoResolver, SpanishGeoResolver } from "../geo/resolver.js";
import { readJobIndex } from "../indexer/store.js";
import { draftApplicationEmail, findUnresolvedPlaceholders } from "../mailer/drafter.js";
import type { MxResolver } from "../mailer/preflight.js";
import { ApplicationSenderService } from "../mailer/sender.js";
import { ApplicationLedgerStore } from "../mailer/store.js";
import type { MailTransport } from "../mailer/transports/index.js";
import { evaluateMatchesForProfile } from "../matching/matcher.js";
import { createEmpleoMcpServer } from "../mcp/server.js";
import { executeFindJobs } from "../mcp/tools/find-jobs.js";
import { executeSalaryConventionLookup } from "../mcp/tools/salary-convention-lookup.js";
import { analyzeCvAgainstMarket, computeProfileCompletion } from "../profile/cv-coach.js";
import { extractProfileSuggestionsFromText } from "../profile/cv-text-extractor.js";
import {
  buildProfessionalCvFilename,
  DEFAULT_MAX_CV_BYTES,
  validateCvFile
} from "../profile/cv-validator.js";
import { CandidateProfileRepository } from "../profile/repository.js";
import {
  CandidateProfileSchema,
  type AllowedCvMimeType,
  type CandidateProfile,
  type CvMetadata
} from "../profile/schema.js";
import { ConventionRepository, getDefaultConventionRepository } from "../salaries/repository.js";

const MAX_JSON_BODY_BYTES = 10 * 1024 * 1024; // 10 MB (para CV base64 de hasta 5 MB)

const STATIC_MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

export interface WebAppDependencies {
  projectRoot?: string;
  publicDir?: string;
  indexPath?: string;
  privateDir?: string;
  loadIndex?: () => JobIndex;
  mode?: "local" | "cloud";
  geoResolver?: SpanishGeoResolver;
  conventionRepository?: ConventionRepository;
  profileRepository?: CandidateProfileRepository;
  ledger?: ApplicationLedgerStore;
  mailTransport?: MailTransport;
  mxResolver?: MxResolver;
  skipMxCheck?: boolean;
  appDataRepository?: AppDataRepository | null;
  resolveSessionUser?: (req: IncomingMessage) => Promise<AccountUser | null>;
  authStatusOverride?: AuthRuntimeStatus;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  // Soporte para entornos serverless donde req.body ya viene parseado
  const preParsed = (req as IncomingMessage & { body?: unknown }).body;
  if (preParsed !== undefined && preParsed !== null) {
    return typeof preParsed === "string" ? JSON.parse(preParsed) : preParsed;
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > MAX_JSON_BODY_BYTES) {
      throw new Error("El cuerpo de la petición supera el límite permitido (10 MB).");
    }
    chunks.push(buf);
  }
  if (total === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function validateUploadedCvBuffer(params: {
  filename: string;
  contentBase64: string;
  fullName: string;
}): { valid: boolean; errors: string[]; buffer?: Buffer; metadata?: Omit<CvMetadata, "filePath"> } {
  const ext = extname(params.filename).toLowerCase();
  if (ext !== ".pdf" && ext !== ".docx") {
    return {
      valid: false,
      errors: [`Formato no soportado ("${ext || "sin extensión"}"). Sube un archivo .pdf o .docx.`]
    };
  }

  const cleanedBase64 = params.contentBase64.replace(/^data:[^;]+;base64,/i, "").trim();
  const buffer = Buffer.from(cleanedBase64, "base64");
  if (buffer.byteLength === 0) {
    return { valid: false, errors: ["El archivo CV está vacío (0 bytes)."] };
  }
  if (buffer.byteLength > DEFAULT_MAX_CV_BYTES) {
    return {
      valid: false,
      errors: [
        `El CV supera el tamaño máximo de 5 MB (${buffer.byteLength} bytes).`
      ]
    };
  }

  let mimeType: AllowedCvMimeType;
  if (ext === ".pdf") {
    const isPdf =
      buffer.length >= 5 &&
      buffer[0] === 0x25 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x44 &&
      buffer[3] === 0x46 &&
      buffer[4] === 0x2d;
    if (!isPdf) {
      return {
        valid: false,
        errors: ["El archivo .pdf no tiene una cabecera PDF válida (%PDF-). Puede estar corrupto."]
      };
    }
    mimeType = "application/pdf";
  } else {
    const isZip =
      buffer.length >= 4 &&
      buffer[0] === 0x50 &&
      buffer[1] === 0x4b &&
      buffer[2] === 0x03 &&
      buffer[3] === 0x04;
    if (!isZip) {
      return {
        valid: false,
        errors: ["El archivo .docx no tiene una cabecera Office/ZIP válida (PK\\x03\\x04)."]
      };
    }
    mimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }

  const sha256 = createHash("sha256").update(buffer).digest("hex");
  const attachmentName = buildProfessionalCvFilename(params.fullName || "Candidato", ext);

  return {
    valid: true,
    errors: [],
    buffer,
    metadata: {
      attachmentName,
      mimeType,
      sizeBytes: buffer.byteLength,
      sha256,
      registeredAt: new Date().toISOString()
    }
  };
}

function buildEmailLinks(recipientEmail: string, subject: string, bodyText: string) {
  const mailtoUrl = `mailto:${encodeURIComponent(recipientEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyText)}`;
  const gmailComposeUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(recipientEmail)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyText)}`;
  return { mailtoUrl, gmailComposeUrl };
}

const ValidateCvBodySchema = z.object({
  filename: z.string().min(3),
  contentBase64: z.string().min(4),
  fullName: z.string().default("Candidato"),
  profileId: z.string().default("default")
});

const ParseCvTextBodySchema = z.object({
  text: z.string().min(10).max(50_000)
});

const MatchBodySchema = z.object({
  profile: CandidateProfileSchema,
  onlyDirectEmail: z.boolean().default(false),
  minScore: z.number().min(0).max(100).default(20),
  limit: z.number().int().min(1).max(50).default(30),
  excludeFingerprints: z.array(z.string()).default([]),
  includeDiscarded: z.boolean().default(true)
});

const DraftEmailBodySchema = z.object({
  profile: CandidateProfileSchema,
  offerId: z.string().min(3),
  subjectOverride: z.string().optional(),
  bodyOverride: z.string().optional()
});

const SendApplicationBodySchema = z.object({
  profile: CandidateProfileSchema,
  offerId: z.string().min(3),
  dryRun: z.boolean().default(true),
  confirmed: z.boolean().default(false),
  subjectOverride: z.string().optional(),
  bodyOverride: z.string().optional()
});

const CvCoachBodySchema = z.object({
  profile: CandidateProfileSchema.partial().default({}),
  cvText: z.string().max(50_000).optional()
});

/**
 * Crea un handler HTTP compatible tanto con Node `http.createServer` en local
 * como con funciones serverless de Vercel (`api/index.ts`).
 */
export function createWebRequestHandler(deps: WebAppDependencies = {}) {
  const projectRoot = deps.projectRoot ?? fileURLToPath(new URL("../..", import.meta.url));
  const publicDir = deps.publicDir ?? resolve(projectRoot, "public");
  const indexPath = deps.indexPath ?? resolve(projectRoot, "data/index/jobs.json");
  const mode: "local" | "cloud" =
    deps.mode ?? (process.env.VERCEL || process.env.CLOUDFLARE ? "cloud" : "local");

  const geoResolver =
    deps.geoResolver ??
    (existsSync(resolve(projectRoot, "data/geo/municipios-es.json"))
      ? SpanishGeoResolver.fromFile(resolve(projectRoot, "data/geo/municipios-es.json"))
      : getDefaultGeoResolver());
  const conventionRepository =
    deps.conventionRepository ??
    (existsSync(resolve(projectRoot, "data/convenios"))
      ? ConventionRepository.fromDirectory(resolve(projectRoot, "data/convenios"))
      : getDefaultConventionRepository());
  const profileRepository = deps.profileRepository ?? new CandidateProfileRepository(deps.privateDir);
  const ledger = deps.ledger ?? new ApplicationLedgerStore(deps.privateDir);
  const sender = new ApplicationSenderService({
    ledger,
    transport: deps.mailTransport,
    mxResolver: deps.mxResolver,
    skipMxCheck: deps.skipMxCheck,
    geoResolver
  });

  const getIndex = (): JobIndex => {
    if (deps.loadIndex) return deps.loadIndex();
    const loaded = readJobIndex(indexPath);
    if (!loaded) {
      throw new Error(`No se encontró el índice de ofertas en "${indexPath}".`);
    }
    return loaded;
  };

  const getAppDataRepo = (): AppDataRepository | null => {
    if (deps.appDataRepository !== undefined) return deps.appDataRepository;
    const pool = getPgPool();
    return pool ? new PostgresAppDataRepository(pool) : null;
  };

  const getAuthStatus = (): AuthRuntimeStatus => {
    if (deps.authStatusOverride) return deps.authStatusOverride;
    const base = getAuthRuntimeStatus();
    if (deps.appDataRepository) {
      return { ...base, dbEnabled: true, authEnabled: true };
    }
    return base;
  };

  const resolveUser = (req: IncomingMessage): Promise<AccountUser | null> =>
    deps.resolveSessionUser ? deps.resolveSessionUser(req) : getSessionUser(req);

  const isSmtpConfigured = (): boolean =>
    Boolean(deps.mailTransport || (process.env.SMTP_HOST?.trim() && (process.env.SMTP_FROM?.trim() || process.env.SMTP_USER?.trim())));

  return async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;

    try {
      // 0. Proveedores y rutas Better Auth (/api/auth/*)
      if (method === "GET" && pathname === "/api/auth/providers") {
        sendJson(res, 200, getAuthStatus());
        return;
      }

      if (pathname === "/api/auth" || pathname.startsWith("/api/auth/")) {
        const handled = await handleBetterAuthRequest(req, res);
        if (!handled) {
          sendJson(res, 503, {
            error:
              "La base de datos SQL (Neon Postgres) todavía no está conectada. Configura DATABASE_URL para activar cuentas de usuario."
          });
        }
        return;
      }

      // 1. Endpoint MCP Streamable HTTP integrado (/api/mcp o /mcp)
      if (pathname === "/api/mcp" || pathname === "/mcp") {
        const mcpServer = createEmpleoMcpServer({
          indexPath,
          privateDir: deps.privateDir,
          loadIndex: deps.loadIndex,
          geoResolver,
          conventionRepository,
          profileStore: profileRepository,
          ledgerStore: ledger,
          mailTransport: deps.mailTransport,
          mxResolver: deps.mxResolver,
          skipMxCheck: deps.skipMxCheck
        });
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        res.on("close", () => {
          void transport.close();
          void mcpServer.close();
        });
        await mcpServer.connect(transport);
        const preParsedBody = (req as IncomingMessage & { body?: unknown }).body;
        await transport.handleRequest(req, res, preParsedBody);
        return;
      }

      // 2. Salud y estado del servidor
      if (method === "GET" && (pathname === "/api/health" || pathname === "/health")) {
        const index = getIndex();
        const authStatus = getAuthStatus();
        sendJson(res, 200, {
          status: "ok",
          service: "mi-mcp-empleo-web",
          mode,
          smtpConfigured: isSmtpConfigured(),
          dbEnabled: authStatus.dbEnabled,
          authEnabled: authStatus.authEnabled,
          googleEnabled: authStatus.googleEnabled,
          totalOffers: index.totalOffers,
          indexGeneratedAt: index.generatedAt,
          totalConventions: conventionRepository.getAll().length
        });
        return;
      }

      // 2b. Cuenta autenticada, perfil SQL, seguimiento Kanban de candidaturas y alertas guardadas
      if (method === "GET" && pathname === "/api/me") {
        const authStatus = getAuthStatus();
        const user = await resolveUser(req);
        const repo = getAppDataRepo();
        if (!user || !repo) {
          sendJson(res, 200, {
            auth: authStatus,
            authenticated: false,
            user: null,
            profile: null,
            cvText: "",
            stats: null,
            applicationsCount: 0,
            savedSearchesCount: 0
          });
          return;
        }
        const [profileRec, apps, searches] = await Promise.all([
          repo.getProfile(user.id),
          repo.listApplications(user.id),
          repo.listSavedSearches(user.id)
        ]);
        const completion = profileRec
          ? computeProfileCompletion(profileRec.profile, profileRec.cvText)
          : { pct: 0, missingFields: [] };
        sendJson(res, 200, {
          auth: authStatus,
          authenticated: true,
          user,
          profile: profileRec?.profile ?? null,
          cvText: profileRec?.cvText ?? "",
          profileCompletion: completion,
          stats: computeApplicationStats(apps),
          applicationsCount: apps.length,
          savedSearchesCount: searches.length
        });
        return;
      }

      if (pathname === "/api/me/profile") {
        const user = await resolveUser(req);
        const repo = getAppDataRepo();
        if (!user) {
          sendJson(res, 401, { error: "Inicia sesión para guardar o consultar tu perfil en la nube." });
          return;
        }
        if (!repo) {
          sendJson(res, 503, { error: "Base de datos SQL no configurada." });
          return;
        }
        if (method === "GET") {
          const rec = await repo.getProfile(user.id);
          sendJson(res, 200, {
            found: Boolean(rec),
            profile: rec?.profile ?? null,
            cvText: rec?.cvText ?? "",
            profileCompletion: rec ? computeProfileCompletion(rec.profile, rec.cvText) : { pct: 0, missingFields: [] }
          });
          return;
        }
        if (method === "PUT" || method === "POST") {
          const input = SaveUserProfileInputSchema.parse(await readJsonBody(req));
          const saved = await repo.saveProfile(user.id, input.profile, input.cvText);
          sendJson(res, 200, {
            saved: true,
            storage: repo.kind,
            profile: saved.profile,
            cvText: saved.cvText,
            profileCompletion: computeProfileCompletion(saved.profile, saved.cvText)
          });
          return;
        }
        if (method === "DELETE") {
          await repo.deleteProfile(user.id);
          sendJson(res, 200, { deleted: true });
          return;
        }
      }

      if (pathname === "/api/me/applications") {
        const user = await resolveUser(req);
        const repo = getAppDataRepo();
        if (!user) {
          sendJson(res, 401, { error: "Inicia sesión para gestionar tu tablero de candidaturas." });
          return;
        }
        if (!repo) {
          sendJson(res, 503, { error: "Base de datos SQL no configurada." });
          return;
        }
        if (method === "GET") {
          const applications = await repo.listApplications(user.id);
          sendJson(res, 200, {
            applications,
            stats: computeApplicationStats(applications)
          });
          return;
        }
        if (method === "POST") {
          const input = UpsertTrackedApplicationInputSchema.parse(await readJsonBody(req));
          const application = await repo.upsertApplication(user.id, input);
          const applications = await repo.listApplications(user.id);
          sendJson(res, 200, {
            application,
            stats: computeApplicationStats(applications)
          });
          return;
        }
      }

      if (pathname.startsWith("/api/me/applications/")) {
        const appId = decodeURIComponent(pathname.slice("/api/me/applications/".length));
        const user = await resolveUser(req);
        const repo = getAppDataRepo();
        if (!user) {
          sendJson(res, 401, { error: "Inicia sesión para editar tus candidaturas." });
          return;
        }
        if (!repo) {
          sendJson(res, 503, { error: "Base de datos SQL no configurada." });
          return;
        }
        if (method === "PATCH") {
          const patch = PatchTrackedApplicationInputSchema.parse(await readJsonBody(req));
          const updated = await repo.patchApplication(user.id, appId, patch);
          if (!updated) {
            sendJson(res, 404, { error: "Candidatura no encontrada." });
            return;
          }
          const applications = await repo.listApplications(user.id);
          sendJson(res, 200, {
            application: updated,
            stats: computeApplicationStats(applications)
          });
          return;
        }
        if (method === "DELETE") {
          const deleted = await repo.deleteApplication(user.id, appId);
          if (!deleted) {
            sendJson(res, 404, { error: "Candidatura no encontrada." });
            return;
          }
          const applications = await repo.listApplications(user.id);
          sendJson(res, 200, {
            deleted: true,
            stats: computeApplicationStats(applications)
          });
          return;
        }
      }

      if (pathname === "/api/me/searches") {
        const user = await resolveUser(req);
        const repo = getAppDataRepo();
        if (!user) {
          sendJson(res, 401, { error: "Inicia sesión para guardar búsquedas y alertas." });
          return;
        }
        if (!repo) {
          sendJson(res, 503, { error: "Base de datos SQL no configurada." });
          return;
        }
        const index = getIndex();
        if (method === "GET") {
          const searches = await repo.listSavedSearches(user.id);
          const enriched = searches.map((s) => {
            const matchRes = executeFindJobs(
              index,
              {
                query: s.query,
                sector: s.sector,
                municipality_or_postal_code: s.municipality,
                radius_km: s.municipality ? s.radiusKm : undefined,
                min_salary_eur: s.minSalaryEur,
                application_channel: s.onlyDirectEmail ? "email_directo" : undefined,
                include_convention_estimates: true,
                limit: 1
              },
              geoResolver
            );
            return { ...s, matchingOffersCount: matchRes.totalMatches };
          });
          sendJson(res, 200, { searches: enriched });
          return;
        }
        if (method === "POST") {
          const input = CreateSavedSearchInputSchema.parse(await readJsonBody(req));
          const created = await repo.createSavedSearch(user.id, input);
          sendJson(res, 200, { search: created });
          return;
        }
      }

      if (pathname.startsWith("/api/me/searches/")) {
        const searchId = decodeURIComponent(pathname.slice("/api/me/searches/".length));
        const user = await resolveUser(req);
        const repo = getAppDataRepo();
        if (!user) {
          sendJson(res, 401, { error: "Inicia sesión para gestionar tus alertas." });
          return;
        }
        if (!repo) {
          sendJson(res, 503, { error: "Base de datos SQL no configurada." });
          return;
        }
        if (method === "DELETE") {
          const deleted = await repo.deleteSavedSearch(user.id, searchId);
          sendJson(res, deleted ? 200 : 404, deleted ? { deleted: true } : { error: "Búsqueda no encontrada." });
          return;
        }
      }

      // 2c. CV Coach (análisis real contra las ofertas del índice y Convenios BOE)
      if (method === "POST" && pathname === "/api/cv-coach") {
        const input = CvCoachBodySchema.parse(await readJsonBody(req));
        const index = getIndex();
        const report = analyzeCvAgainstMarket({
          profile: input.profile,
          cvText: input.cvText,
          offers: index.offers,
          conventionRepository
        });
        sendJson(res, 200, report);
        return;
      }

      // 3. Búsqueda de ofertas
      if (method === "GET" && pathname === "/api/offers") {
        const index = getIndex();
        const sector = url.searchParams.get("sector") || undefined;
        const query = url.searchParams.get("query") || undefined;
        const municipality = url.searchParams.get("municipality") || undefined;
        const radiusRaw = url.searchParams.get("radiusKm");
        const minSalaryRaw = url.searchParams.get("minSalary");
        const channel = url.searchParams.get("channel") || undefined;
        const limitRaw = url.searchParams.get("limit");

        const result = executeFindJobs(
          index,
          {
            sector: sector as never,
            query,
            municipality_or_postal_code: municipality,
            radius_km: radiusRaw ? Number(radiusRaw) : undefined,
            min_salary_eur: minSalaryRaw ? Number(minSalaryRaw) : undefined,
            application_channel: channel as never,
            include_convention_estimates: true,
            limit: limitRaw ? Math.min(50, Math.max(1, Number(limitRaw))) : 30
          },
          geoResolver
        );
        sendJson(res, 200, result);
        return;
      }

      // 4. Consulta de los 13 Convenios Colectivos BOE
      if (method === "GET" && pathname === "/api/conventions") {
        const sector = url.searchParams.get("sector") || undefined;
        const query = url.searchParams.get("query") || undefined;
        const result = executeSalaryConventionLookup(
          { sector: sector as never, query },
          conventionRepository
        );
        sendJson(res, 200, result);
        return;
      }

      // 5. Perfil local (solo persistencia en disco en modo local; en nube se valida y persiste en localStorage del usuario)
      if (method === "GET" && pathname === "/api/profile") {
        if (mode === "cloud") {
          sendJson(res, 200, { mode: "cloud", found: false, profile: null });
          return;
        }
        const profileId = url.searchParams.get("profileId") || "default";
        const profile = profileRepository.get(profileId);
        sendJson(res, 200, { mode: "local", found: Boolean(profile), profile: profile ?? null });
        return;
      }

      if (method === "POST" && pathname === "/api/profile") {
        const body = await readJsonBody(req);
        const parsed = CandidateProfileSchema.parse({
          ...(typeof body === "object" && body !== null ? body : {}),
          updatedAt: new Date().toISOString()
        });

        if (mode === "local") {
          const saved = profileRepository.save(parsed);
          sendJson(res, 200, { saved: true, storage: "local_file", profile: saved });
        } else {
          sendJson(res, 200, { saved: true, storage: "browser_local_storage", profile: parsed });
        }
        return;
      }

      // 6. Auto-rellenado de perfil pegando el texto del CV
      if (method === "POST" && pathname === "/api/parse-cv-text") {
        const { text } = ParseCvTextBodySchema.parse(await readJsonBody(req));
        const suggestions = extractProfileSuggestionsFromText(text, geoResolver);
        sendJson(res, 200, { ok: true, suggestions });
        return;
      }

      // 7. Validación de CV subido (.pdf / .docx: magic bytes + <= 5 MB + SHA-256)
      if (method === "POST" && pathname === "/api/validate-cv") {
        const input = ValidateCvBodySchema.parse(await readJsonBody(req));
        const check = validateUploadedCvBuffer(input);
        if (!check.valid || !check.buffer || !check.metadata) {
          sendJson(res, 400, { valid: false, errors: check.errors });
          return;
        }

        let filePath = `browser://${check.metadata.sha256.slice(0, 12)}/${check.metadata.attachmentName}`;
        if (mode === "local") {
          const safeId = input.profileId.replace(/[^a-z0-9_-]/gi, "") || "default";
          const vaultDir = join(profileRepository.privateDir, "cvs", safeId);
          mkdirSync(vaultDir, { recursive: true });
          const targetPath = join(
            vaultDir,
            `${check.metadata.sha256.slice(0, 12)}_${check.metadata.attachmentName}`
          );
          writeFileSync(targetPath, check.buffer);
          const diskCheck = validateCvFile(targetPath, { expectedSha256: check.metadata.sha256 });
          if (!diskCheck.valid) {
            sendJson(res, 500, { valid: false, errors: diskCheck.errors });
            return;
          }
          filePath = targetPath;
        }

        const cv: CvMetadata = { ...check.metadata, filePath };
        sendJson(res, 200, {
          valid: true,
          mode,
          cv,
          message: `CV "${cv.attachmentName}" verificado correctamente (${Math.round(cv.sizeBytes / 1024)} KB, SHA-256 ${cv.sha256.slice(0, 12)}…).`
        });
        return;
      }

      // 8. Matching explicable contra todas las ofertas
      if (method === "POST" && pathname === "/api/match") {
        const input = MatchBodySchema.parse(await readJsonBody(req));
        const index = getIndex();
        const appliedSet = new Set<string>(input.excludeFingerprints);
        if (mode === "local") {
          for (const fp of ledger.getAppliedFingerprints(input.profile.id)) {
            appliedSet.add(fp);
          }
        }

        const report = evaluateMatchesForProfile(input.profile, index.offers, {
          geoResolver,
          conventionRepository,
          onlyDirectEmail: input.onlyDirectEmail,
          excludeFingerprints: appliedSet,
          minScore: input.minScore,
          limit: input.limit
        });

        sendJson(res, 200, {
          totalMatches: report.matches.length,
          totalDiscarded: report.discarded.length,
          matches: report.matches.map((m) => ({
            offerId: m.offer.id,
            fingerprint: m.offer.fingerprint,
            title: m.offer.title,
            company: m.offer.company,
            sector: m.offer.sector,
            score: m.score,
            distanceKm: m.distanceKm ?? null,
            location: `${m.offer.location.municipality}, ${m.offer.location.province}`,
            workplaceMode: m.offer.workplaceMode,
            schedule: m.offer.schedule ?? null,
            contractType: m.offer.contractType ?? null,
            salaryContext: m.salaryContext,
            channel: m.offer.application.channel,
            canAutoEmail: m.canAutoEmail,
            applyEmail: m.offer.application.email ?? null,
            applyUrl: m.offer.application.url ?? null,
            instructions: m.offer.application.instructions ?? null,
            descriptionSnippet: m.offer.descriptionSnippet ?? null,
            matchedRequirements: m.matchedRequirements,
            missingRequirements: m.missingRequirements,
            reasons: m.reasons
          })),
          ...(input.includeDiscarded ? { discarded: report.discarded } : {})
        });
        return;
      }

      // 9. Redacción + previsualización del correo + enlaces 1-clic Gmail/mailto
      if (method === "POST" && pathname === "/api/draft-email") {
        const input = DraftEmailBodySchema.parse(await readJsonBody(req));
        const index = getIndex();
        const offer = index.offers.find((o) => o.id === input.offerId);
        if (!offer) {
          sendJson(res, 404, { error: `No se encontró la oferta "${input.offerId}".` });
          return;
        }

        const drafted = draftApplicationEmail(input.profile, offer, {
          subject: input.subjectOverride,
          bodyText: input.bodyOverride
        });
        const placeholders = [
          ...findUnresolvedPlaceholders(drafted.subject),
          ...findUnresolvedPlaceholders(drafted.bodyText)
        ];
        const recipientEmail = offer.application.email;
        const links = recipientEmail
          ? buildEmailLinks(recipientEmail, drafted.subject, drafted.bodyText)
          : null;

        sendJson(res, 200, {
          offerId: offer.id,
          offerTitle: offer.title,
          company: offer.company,
          channel: offer.application.channel,
          recipientEmail: recipientEmail ?? null,
          applyUrl: offer.application.url ?? null,
          drafted,
          placeholders,
          hasValidCv: Boolean(input.profile.cv),
          attachmentName: input.profile.cv?.attachmentName ?? null,
          smtpConfigured: isSmtpConfigured(),
          links
        });
        return;
      }

      // 10. Envío (o simulación dry_run) de candidatura con validación completa
      if (method === "POST" && pathname === "/api/send-application") {
        const input = SendApplicationBodySchema.parse(await readJsonBody(req));
        const index = getIndex();
        const offer = index.offers.find((o) => o.id === input.offerId);
        if (!offer) {
          sendJson(res, 404, { error: `No se encontró la oferta "${input.offerId}".` });
          return;
        }

        // En modo nube sin SMTP ni archivo en disco local, redactamos y entregamos enlaces 1-clic seguros
        if (mode === "cloud" && (!isSmtpConfigured() || input.profile.cv?.filePath.startsWith("browser://"))) {
          const drafted = draftApplicationEmail(input.profile, offer, {
            subject: input.subjectOverride,
            bodyText: input.bodyOverride
          });
          const recipient = offer.application.email;
          const links = recipient ? buildEmailLinks(recipient, drafted.subject, drafted.bodyText) : null;
          sendJson(res, 200, {
            status: "dry_run_ok",
            sent: false,
            dryRun: true,
            cloudAssistedMode: true,
            drafted,
            links,
            message: recipient
              ? `Borrador validado para ${recipient}. En modo web pública gratuita abre Gmail o tu correo con 1 clic y adjunta "${input.profile.cv?.attachmentName ?? "tu CV"}" para enviar desde tu propia cuenta sin compartir tu contraseña.`
              : "Esta oferta no dispone de email directo; usa el enlace oficial del portal."
          });
          return;
        }

        const effectiveProfile: CandidateProfile = {
          ...input.profile,
          sendingPolicy: {
            ...input.profile.sendingPolicy,
            mode: input.dryRun ? "dry_run" : input.profile.sendingPolicy.mode
          }
        };

        const result = await sender.send(effectiveProfile, offer, {
          dryRun: input.dryRun,
          confirmed: input.confirmed,
          subjectOverride: input.subjectOverride,
          bodyOverride: input.bodyOverride
        });
        sendJson(res, 200, result);
        return;
      }

      // 11. Historial de candidaturas (en modo local)
      if (method === "GET" && pathname === "/api/applications") {
        if (mode === "cloud") {
          sendJson(res, 200, { mode: "cloud", total: 0, applications: [] });
          return;
        }
        const profileId = url.searchParams.get("profileId") || undefined;
        const records = ledger.list({ profileId, includeDryRun: true }).slice(0, 50);
        sendJson(res, 200, { mode: "local", total: records.length, applications: records });
        return;
      }

      // 12. Archivos estáticos de la SPA (public/)
      if (method === "GET") {
        const requested = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
        const safePath = resolve(publicDir, requested);
        if (safePath.startsWith(resolve(publicDir)) && existsSync(safePath)) {
          const ext = extname(safePath).toLowerCase();
          res.writeHead(200, { "Content-Type": STATIC_MIME[ext] ?? "application/octet-stream" });
          res.end(readFileSync(safePath));
          return;
        }
      }

      sendJson(res, 404, { error: "Ruta no encontrada." });
    } catch (err) {
      const status = err instanceof z.ZodError ? 400 : 500;
      sendJson(res, status, {
        error: err instanceof Error ? err.message : String(err)
      });
    }
  };
}
