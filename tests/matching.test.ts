import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import type { JobOffer } from "../src/domain/job-offer.js";
import { evaluateMatchesForProfile, matchJobsForProfile } from "../src/matching/matcher.js";
import { createEmpleoMcpServer } from "../src/mcp/server.js";
import type { CandidateProfile } from "../src/profile/schema.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mi-mcp-empleo-matching-"));
  tempDirs.push(dir);
  return dir;
}

function parseToolPayload(result: { content: unknown }): Record<string, unknown> {
  const items = result.content as Array<{ type: string; text?: string }>;
  const first = items.find((c) => c.type === "text");
  if (!first?.text) {
    throw new Error("La herramienta MCP no devolvió texto JSON.");
  }
  return JSON.parse(first.text) as Record<string, unknown>;
}

function makeProfile(overrides: Partial<CandidateProfile> = {}): CandidateProfile {
  return {
    id: "default",
    active: true,
    fullName: "Sergio Navarro Díaz",
    replyToEmail: "sergio.navarro@candidato.es",
    location: {
      municipalityOrPostalCode: "Getafe",
      maxRadiusKm: 30
    },
    education: ["FP Grado Medio Transporte y Logística"],
    experienceSummary: "4 años como carretillero y mozo de almacén.",
    experienceYears: 4,
    requirements: ["carnet_b", "carnet_carretillero", "disponibilidad_turnos"],
    languages: [{ language: "inglés", level: "B1" }],
    targetSectors: ["logistica_transporte"],
    targetRoles: ["Carretillero", "Mozo de Almacén"],
    workSchedules: ["completa", "turnos"],
    contractTypes: ["indefinido"],
    workplaceModes: ["presencial"],
    minAnnualGrossEur: 19000,
    exclusions: {
      blockedCompanies: ["Empresa Vetada"],
      blockedDomains: ["bloqueada.es"],
      noOwnVehicle: true,
      excludedTags: []
    },
    sendingPolicy: {
      mode: "dry_run",
      paused: false,
      maxPerDay: 10,
      maxPerHour: 5,
      cooldownDaysPerRecipient: 30
    },
    updatedAt: "2026-12-27T18:00:00Z",
    ...overrides
  };
}

function makeOffer(overrides: Partial<JobOffer> = {}): JobOffer {
  const base: JobOffer = {
    id: "generic-feed:test:offer-1",
    fingerprint: "fp-000000000001",
    source: { adapter: "generic-feed", boardId: "test", externalId: "offer-1" },
    title: "Carretillero/a Retráctil de Almacén",
    company: "Logística Sur S.L.",
    sector: "logistica_transporte",
    location: {
      postalCode: "28901",
      municipality: "Getafe",
      province: "Madrid",
      provinceCode: "28",
      coordinates: { lat: 40.3083, lon: -3.7327 }
    },
    workplaceMode: "presencial",
    schedule: "completa",
    contractType: "indefinido",
    requirements: {
      tags: ["carnet_b", "carnet_carretillero"],
      languages: [{ language: "inglés", level: "B1" }],
      minExperienceYears: 2,
      summary: []
    },
    publishedSalary: {
      minAnnualGrossEur: 22000,
      maxAnnualGrossEur: 24000,
      currency: "EUR",
      period: "anual"
    },
    application: {
      channel: "email_directo",
      email: "rrhh@logisticasur.es"
    },
    descriptionSnippet: "Carretillero retráctil en Getafe, contrato indefinido.",
    keywords: ["carretillero", "almacen", "getafe"],
    firstSeenAt: "2026-12-23T10:00:00Z",
    lastSeenAt: "2026-12-23T10:00:00Z"
  };

  return {
    ...base,
    ...overrides,
    location: { ...base.location, ...(overrides.location ?? {}) },
    requirements: { ...base.requirements, ...(overrides.requirements ?? {}) },
    application: { ...base.application, ...(overrides.application ?? {}) }
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Motor de Matching (src/matching/)", () => {
  it("ordena ofertas por score descendente y devuelve matchedRequirements, missingRequirements y reasons en español", () => {
    const profile = makeProfile();

    const perfectOffer = makeOffer({
      id: "perfect",
      fingerprint: "fp-perfect-0001"
    });

    // Oferta compatible pero algo más lejos (Illescas ~24 km), temporal y pidiendo idioma C1 faltante
    const partialOffer = makeOffer({
      id: "partial",
      fingerprint: "fp-partial-0002",
      title: "Mozo/a de Almacén",
      location: {
        postalCode: "45200",
        municipality: "Illescas",
        province: "Toledo",
        provinceCode: "45",
        coordinates: { lat: 40.1235, lon: -3.848 }
      },
      contractType: "temporal",
      requirements: {
        tags: ["carnet_b", "carnet_c_ce"],
        languages: [{ language: "inglés", level: "C1" }],
        summary: []
      },
      publishedSalary: undefined,
      conventionSalaryRef: undefined
    });

    const matches = matchJobsForProfile(profile, [partialOffer, perfectOffer]);
    expect(matches).toHaveLength(2);
    expect(matches[0]?.offer.id).toBe("perfect");
    expect(matches[1]?.offer.id).toBe("partial");
    expect(matches[0]!.score).toBeGreaterThan(matches[1]!.score);
    expect(matches[0]!.score).toBeLessThanOrEqual(100);
    expect(matches[0]!.matchedRequirements).toEqual(
      expect.arrayContaining(["carnet_b", "carnet_carretillero", "idioma:inglés(B1)"])
    );
    expect(matches[0]!.missingRequirements).toEqual([]);
    expect(matches[0]!.reasons.length).toBeGreaterThanOrEqual(3);

    expect(matches[1]!.missingRequirements).toEqual(
      expect.arrayContaining(["carnet_c_ce", "idioma:inglés(C1)"])
    );
  });

  it("descarta con motivo explícito por radio km, lista negra, dominio bloqueado, fingerprint ya enviado y noOwnVehicle", () => {
    const profile = makeProfile();

    const okOffer = makeOffer({ id: "ok", fingerprint: "fp-ok-00000001" });
    const farOffer = makeOffer({
      id: "far",
      fingerprint: "fp-far-0000002",
      location: {
        postalCode: "46001",
        municipality: "Valencia",
        province: "Valencia",
        provinceCode: "46",
        coordinates: { lat: 39.4699, lon: -0.3763 }
      }
    });
    const blockedCompanyOffer = makeOffer({
      id: "blocked-company",
      fingerprint: "fp-blk-0000003",
      company: "Empresa Vetada S.A."
    });
    const blockedDomainOffer = makeOffer({
      id: "blocked-domain",
      fingerprint: "fp-dom-0000004",
      application: { channel: "email_directo", email: "seleccion@rrhh.bloqueada.es" }
    });
    const alreadyAppliedOffer = makeOffer({
      id: "already-applied",
      fingerprint: "fp-sent-000005"
    });
    const vehicleOffer = makeOffer({
      id: "needs-car",
      fingerprint: "fp-car-0000006",
      requirements: { tags: ["carnet_b", "vehiculo_propio"], languages: [], summary: [] }
    });

    const report = evaluateMatchesForProfile(
      profile,
      [okOffer, farOffer, blockedCompanyOffer, blockedDomainOffer, alreadyAppliedOffer, vehicleOffer],
      { excludeFingerprints: ["fp-sent-000005"] }
    );

    expect(report.matches.map((m) => m.offer.id)).toEqual(["ok"]);

    const discardById = new Map(report.discarded.map((d) => [d.offerId, d]));
    expect(discardById.get("far")?.reasonCode).toBe("out_of_radius");
    expect(discardById.get("blocked-company")?.reasonCode).toBe("blocked_company_or_domain");
    expect(discardById.get("blocked-domain")?.reasonCode).toBe("blocked_company_or_domain");
    expect(discardById.get("already-applied")?.reasonCode).toBe("already_applied");
    expect(discardById.get("needs-car")?.reasonCode).toBe("no_own_vehicle");
  });

  it("diferencia explícitamente salario publicado vs convenio_boe y estima por convenio si no viene precalculado", () => {
    const profile = makeProfile({ minAnnualGrossEur: 19000 });

    const publishedOffer = makeOffer({
      id: "pub",
      fingerprint: "fp-pub-0000001",
      publishedSalary: {
        minAnnualGrossEur: 23000,
        maxAnnualGrossEur: 25000,
        currency: "EUR",
        period: "anual"
      }
    });

    // Sin publishedSalary ni conventionSalaryRef: el matcher debe estimarlo con el convenio BOE de logística
    const boeOffer = makeOffer({
      id: "boe",
      fingerprint: "fp-boe-0000002",
      title: "Carretillero/a de Almacén",
      publishedSalary: undefined,
      conventionSalaryRef: undefined
    });

    // Oferta por debajo del mínimo esperado (17.000 < 19.000) -> descartada
    const lowSalaryOffer = makeOffer({
      id: "low",
      fingerprint: "fp-low-0000003",
      publishedSalary: {
        minAnnualGrossEur: 17000,
        maxAnnualGrossEur: 17000,
        currency: "EUR",
        period: "anual"
      }
    });

    const report = evaluateMatchesForProfile(profile, [publishedOffer, boeOffer, lowSalaryOffer]);
    expect(report.matches).toHaveLength(2);

    const pubMatch = report.matches.find((m) => m.offer.id === "pub");
    const boeMatch = report.matches.find((m) => m.offer.id === "boe");

    expect(pubMatch?.salaryContext.source).toBe("publicado");
    expect(pubMatch?.salaryContext.annualGrossMinEur).toBe(23000);
    expect(pubMatch?.salaryContext.annualGrossMaxEur).toBe(25000);
    expect(pubMatch?.salaryContext.meetsExpectation).toBe(true);

    expect(boeMatch?.salaryContext.source).toBe("convenio_boe");
    expect(boeMatch?.salaryContext.boeReference).toBe("BOE-A-2026-15644");
    expect(boeMatch?.salaryContext.annualGrossMinEur).toBe(20400);
    expect(boeMatch?.salaryContext.meetsExpectation).toBe(true);

    expect(report.discarded.find((d) => d.offerId === "low")?.reasonCode).toBe("below_min_salary");
  });

  it("expone match_jobs_for_profile vía MCP con minScore, limit, onlyDirectEmail e includeDiscarded", async () => {
    const privateDir = createTempDir();
    const projectRoot = fileURLToPath(new URL("..", import.meta.url));
    const indexPath = resolve(projectRoot, "data/index/jobs.json");

    const server = createEmpleoMcpServer({ indexPath, privateDir });
    const client = new Client({ name: "matching-mcp-client", version: "0.1.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      await client.callTool({
        name: "upsert_candidate_profile",
        arguments: {
          full_name: "Elena Romero Castro",
          reply_to_email: "elena.romero@candidato.es",
          municipality_or_postal_code: "Córdoba",
          max_radius_km: 40,
          target_sectors: ["construccion_oficios"],
          target_roles: ["Electricista"],
          requirements: ["carnet_b", "tpc_construccion", "prl_basico"],
          min_annual_gross_eur: 20000
        }
      });

      const res = parseToolPayload(
        await client.callTool({
          name: "match_jobs_for_profile",
          arguments: {
            minScore: 60,
            limit: 5,
            onlyDirectEmail: true,
            includeDiscarded: true
          }
        })
      );

      expect(res.foundProfile).toBe(true);
      const matches = res.matches as Array<{
        offerId: string;
        score: number;
        salaryContext: { source: string; boeReference?: string };
        matchedRequirements: string[];
        reasons: string[];
      }>;

      expect(matches).toHaveLength(1);
      expect(matches[0]?.offerId).toContain("cons-cordoba-015");
      expect(matches[0]!.score).toBeGreaterThanOrEqual(60);
      expect(matches[0]?.salaryContext.source).toBe("convenio_boe");
      expect(matches[0]?.salaryContext.boeReference).toBe("BOE-A-2025-25234");
      expect(matches[0]?.matchedRequirements).toContain("tpc_construccion");
      expect(matches[0]?.reasons.length).toBeGreaterThan(0);

      const discarded = res.discarded as Array<{ reasonCode: string }>;
      expect(discarded.length).toBeGreaterThan(0);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
