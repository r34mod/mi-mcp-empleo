import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { InMemoryAppDataRepository } from "../src/db/repository.js";
import { APP_SCHEMA_STATEMENTS } from "../src/db/schema.js";
import type { AccountUser } from "../src/db/types.js";
import { analyzeCvAgainstMarket, computeProfileCompletion } from "../src/profile/cv-coach.js";
import type { CandidateProfile } from "../src/profile/schema.js";
import { getDefaultConventionRepository } from "../src/salaries/repository.js";
import { createWebRequestHandler } from "../src/web/handler.js";
import { readJobIndex } from "../src/indexer/store.js";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const activeServers: Server[] = [];

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop()!;
    await new Promise<void>((res) => srv.close(() => res()));
  }
});

async function startAuthTestServer(opts: {
  repo: InMemoryAppDataRepository;
  usersByHeader: Record<string, AccountUser>;
}) {
  const handler = createWebRequestHandler({
    mode: "cloud",
    appDataRepository: opts.repo,
    authStatusOverride: { dbEnabled: true, authEnabled: true, googleEnabled: true },
    resolveSessionUser: async (req) => {
      const token = req.headers["x-test-user"];
      return typeof token === "string" ? (opts.usersByHeader[token] ?? null) : null;
    }
  });
  const server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", () => res()));
  activeServers.push(server);
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return `http://127.0.0.1:${port}`;
}

function makeProfile(overrides: Partial<CandidateProfile> = {}): CandidateProfile {
  return {
    id: "user-a",
    active: true,
    fullName: "Laura Sánchez Gómez",
    replyToEmail: "laura@ejemplo.es",
    phone: "+34 611 222 333",
    location: { municipalityOrPostalCode: "Madrid", maxRadiusKm: 40 },
    education: ["Grado en ADE"],
    experienceSummary:
      "Gestioné durante 4 años equipos de 6 personas en supermercado y caja TPV, aumentando ventas un 15%.",
    experienceYears: 4,
    requirements: ["tpv_caja", "carnet_b"],
    languages: [{ language: "inglés", level: "B2" }],
    targetSectors: ["comercio_retail"],
    targetRoles: ["Cajero/a", "Store Manager"],
    workSchedules: [],
    contractTypes: [],
    workplaceModes: [],
    minAnnualGrossEur: 20000,
    exclusions: { blockedCompanies: [], blockedDomains: [], noOwnVehicle: false, excludedTags: [] },
    cv: {
      filePath: "browser://demo/CV_Laura_Sanchez.pdf",
      attachmentName: "CV_Laura_Sanchez.pdf",
      mimeType: "application/pdf",
      sizeBytes: 120_000,
      sha256: "a".repeat(64),
      registeredAt: "2026-12-27T12:00:00Z"
    },
    sendingPolicy: {
      mode: "dry_run",
      paused: false,
      maxPerDay: 10,
      maxPerHour: 5,
      cooldownDaysPerRecipient: 30
    },
    updatedAt: "2026-12-27T12:00:00Z",
    ...overrides
  };
}

describe("CV Coach, cuentas SQL aisladas por usuario, seguimiento Kanban y búsquedas guardadas", () => {
  it("define todas las tablas SQL idempotentes necesarias para Better Auth y el dominio", () => {
    const ddl = APP_SCHEMA_STATEMENTS.join("\n");
    for (const table of [
      '"user"',
      '"session"',
      '"account"',
      '"verification"',
      '"user_profiles"',
      '"tracked_applications"',
      '"saved_searches"'
    ]) {
      expect(ddl).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
    }
  });

  it("evalúa la fuerza del CV contra ofertas reales y Convenios BOE diferenciando perfil completo vs incompleto", () => {
    const root = fileURLToPath(new URL("..", import.meta.url));
    const idx = readJobIndex(resolve(root, "data/index/jobs.json"))!;
    const conventions = getDefaultConventionRepository();

    const weak = analyzeCvAgainstMarket({
      profile: { fullName: "Ana", targetSectors: ["comercio_retail"] },
      cvText: "",
      offers: idx.offers,
      conventionRepository: conventions
    });

    const strong = analyzeCvAgainstMarket({
      profile: makeProfile(),
      cvText:
        "Responsable de tienda y cajera reponedora en Madrid. Coordiné equipo de 8 personas, caja TPV, reposición y visual merchandising durante 4 años.",
      offers: idx.offers,
      conventionRepository: conventions
    });

    expect(strong.overallScore).toBeGreaterThan(weak.overallScore + 25);
    expect(strong.profileCompletionPct).toBe(100);
    expect(weak.profileCompletionPct).toBeLessThan(40);
    expect(strong.pillars).toHaveLength(5);
    expect(strong.topMarketKeywords.length).toBeGreaterThan(0);
    expect(strong.salaryBenchmarks.length).toBeGreaterThanOrEqual(1);
    expect(strong.salaryBenchmarks[0]?.boeReference).toMatch(/^BOE-A-/);
    expect(strong.aiRewritePrompt).toContain("Laura Sánchez Gómez");

    const completion = computeProfileCompletion({ fullName: "Carlos" });
    expect(completion.missingFields).toContain("Archivo CV verificado (.pdf o .docx)");
  });

  it("protege rutas /api/me/* con 401, aísla estrictamente por usuario, calcula KPIs de candidaturas y cuenta alertas", async () => {
    const repo = new InMemoryAppDataRepository();
    const baseUrl = await startAuthTestServer({
      repo,
      usersByHeader: {
        tokenA: { id: "user-a", email: "laura@ejemplo.es", name: "Laura Sánchez" },
        tokenB: { id: "user-b", email: "pedro@ejemplo.es", name: "Pedro Ruiz" }
      }
    });

    // 1. Sin sesión -> 401 en escrituras privadas
    const unauthProfile = await fetch(`${baseUrl}/api/me/profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile: makeProfile() })
    });
    expect(unauthProfile.status).toBe(401);

    // 2. Usuario A guarda su perfil + texto CV
    const saveRes = await fetch(`${baseUrl}/api/me/profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "x-test-user": "tokenA" },
      body: JSON.stringify({
        profile: makeProfile(),
        cvText: "Experiencia en retail y supermercados en Madrid."
      })
    });
    expect(saveRes.status).toBe(200);
    const savedData = (await saveRes.json()) as { saved: boolean; profileCompletion: { pct: number } };
    expect(savedData.saved).toBe(true);
    expect(savedData.profileCompletion.pct).toBe(100);

    // 3. Usuario A guarda 2 candidaturas y avanza una hasta entrevista
    const add1 = await fetch(`${baseUrl}/api/me/applications`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-test-user": "tokenA" },
      body: JSON.stringify({
        offerId: "offer-1",
        offerFingerprint: "fp-1",
        offerTitle: "Cajero/a Supermercado",
        company: "Supermercados Dia",
        location: "Madrid",
        sector: "comercio_retail",
        status: "solicitada"
      })
    });
    expect(add1.status).toBe(200);
    const app1 = ((await add1.json()) as { application: { id: string } }).application;

    await fetch(`${baseUrl}/api/me/applications`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-test-user": "tokenA" },
      body: JSON.stringify({
        offerId: "offer-2",
        offerFingerprint: "fp-2",
        offerTitle: "Store Manager",
        company: "Primark España",
        location: "Madrid",
        sector: "comercio_retail",
        status: "entrevista",
        notes: "Entrevista el martes a las 10:00"
      })
    });

    const patchRes = await fetch(`${baseUrl}/api/me/applications/${app1.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "x-test-user": "tokenA" },
      body: JSON.stringify({ status: "en_proceso", notes: "Llamada inicial superada", nextActionDate: "2026-12-30" })
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      application: { status: string; notes: string; nextActionDate: string };
      stats: { total: number; responseRatePct: number; entrevista: number; en_proceso: number };
    };
    expect(patched.application.status).toBe("en_proceso");
    expect(patched.application.nextActionDate).toBe("2026-12-30");
    expect(patched.stats.total).toBe(2);
    expect(patched.stats.responseRatePct).toBe(100);

    // 4. Usuario B NO puede ver ni modificar ni borrar las candidaturas de Usuario A
    const userBApps = (await (
      await fetch(`${baseUrl}/api/me/applications`, { headers: { "x-test-user": "tokenB" } })
    ).json()) as { applications: unknown[] };
    expect(userBApps.applications).toHaveLength(0);

    const forbiddenPatch = await fetch(`${baseUrl}/api/me/applications/${app1.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "x-test-user": "tokenB" },
      body: JSON.stringify({ status: "descartada" })
    });
    expect(forbiddenPatch.status).toBe(404);

    // 5. Usuario A crea una alerta y obtiene conteo en vivo contra el índice real
    const createSearch = await fetch(`${baseUrl}/api/me/searches`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-test-user": "tokenA" },
      body: JSON.stringify({
        name: "Retail en Madrid",
        sector: "comercio_retail",
        municipality: "Madrid",
        radiusKm: 40
      })
    });
    expect(createSearch.status).toBe(200);

    const listSearches = (await (
      await fetch(`${baseUrl}/api/me/searches`, { headers: { "x-test-user": "tokenA" } })
    ).json()) as { searches: Array<{ name: string; matchingOffersCount: number }> };
    expect(listSearches.searches).toHaveLength(1);
    expect(listSearches.searches[0]?.matchingOffersCount).toBeGreaterThan(0);

    // 6. Endpoint /api/cv-coach funciona sobre HTTP
    const coachRes = await fetch(`${baseUrl}/api/cv-coach`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile: makeProfile(), cvText: "Experiencia en retail Madrid." })
    });
    expect(coachRes.status).toBe(200);
    const coachData = (await coachRes.json()) as { overallScore: number; analyzedOffersCount: number };
    expect(coachData.overallScore).toBeGreaterThan(50);
    expect(coachData.analyzedOffersCount).toBeGreaterThan(0);
  });
});
