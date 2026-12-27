import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport as McpInMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import type { JobIndex, JobOffer } from "../src/domain/job-offer.js";
import { ApplicationLedgerStore } from "../src/mailer/store.js";
import { InMemoryTransport } from "../src/mailer/transports/index.js";
import { createEmpleoMcpServer } from "../src/mcp/server.js";
import { registerValidatedCv } from "../src/profile/cv-validator.js";
import { CandidateProfileRepository } from "../src/profile/repository.js";
import type { CandidateProfile } from "../src/profile/schema.js";
import { runAutonomousJobCycle } from "../src/scheduler/cycle.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mi-mcp-empleo-scheduler-"));
  tempDirs.push(dir);
  return dir;
}

function createValidPdf(dir: string, filename = "cv-elena.pdf"): string {
  const filePath = join(dir, filename);
  writeFileSync(filePath, "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n", "utf8");
  return filePath;
}

function parseToolPayload(result: { content: unknown }): Record<string, unknown> {
  const items = result.content as Array<{ type: string; text?: string }>;
  const first = items.find((c) => c.type === "text");
  if (!first?.text) throw new Error("La herramienta MCP no devolvió texto JSON.");
  return JSON.parse(first.text) as Record<string, unknown>;
}

function makeOffer(overrides: Partial<JobOffer> = {}): JobOffer {
  const base: JobOffer = {
    id: "generic-feed:cordoba:elec-01",
    fingerprint: "fp-sched-elec-01",
    source: { adapter: "generic-feed", boardId: "cordoba", externalId: "elec-01" },
    title: "Oficial de 1ª Electricista y Climatización",
    company: "Instalaciones Guadalquivir S.L.",
    sector: "construccion_oficios",
    location: {
      postalCode: "14001",
      municipality: "Córdoba",
      province: "Córdoba",
      provinceCode: "14",
      coordinates: { lat: 37.8882, lon: -4.7794 }
    },
    workplaceMode: "presencial",
    schedule: "completa",
    contractType: "indefinido",
    requirements: {
      tags: ["carnet_b", "tpc_construccion"],
      languages: [],
      summary: []
    },
    application: {
      channel: "email_directo",
      email: "seleccion@instalacionesguadalquivir.es",
      instructions: "Indicar en el asunto 'Electricista Córdoba'."
    },
    descriptionSnippet: "Oficial electricista en Córdoba con carnet B y TPC.",
    keywords: ["electricista", "climatizacion", "cordoba"],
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

function makeProfile(privateDir: string, overrides: Partial<CandidateProfile> = {}): CandidateProfile {
  const pdfPath = createValidPdf(privateDir);
  const cv = registerValidatedCv({
    sourceFilePath: pdfPath,
    fullName: overrides.fullName ?? "Elena Torres Vega",
    profileId: overrides.id ?? "default",
    privateDir,
    nowIso: "2026-12-23T10:00:00Z"
  });

  return {
    id: "default",
    active: true,
    fullName: "Elena Torres Vega",
    replyToEmail: "elena.torres@candidato.es",
    phone: "+34 622 333 444",
    location: {
      municipalityOrPostalCode: "Córdoba",
      maxRadiusKm: 40
    },
    education: ["FP Grado Medio Instalaciones Eléctricas"],
    experienceSummary: "5 años en instalaciones eléctricas y reformas.",
    experienceYears: 5,
    requirements: ["carnet_b", "tpc_construccion", "prl_basico"],
    languages: [],
    targetSectors: ["construccion_oficios"],
    targetRoles: ["Electricista", "Climatización"],
    workSchedules: ["completa"],
    contractTypes: ["indefinido"],
    workplaceModes: ["presencial"],
    minAnnualGrossEur: 20000,
    exclusions: {
      blockedCompanies: [],
      blockedDomains: [],
      noOwnVehicle: false,
      excludedTags: []
    },
    cv,
    sendingPolicy: {
      mode: "dry_run",
      paused: false,
      maxPerDay: 2,
      maxPerHour: 1,
      cooldownDaysPerRecipient: 30
    },
    updatedAt: "2026-12-23T10:00:00Z",
    ...overrides
  };
}

function makeSampleIndex(): JobIndex {
  return {
    schemaVersion: 1,
    generatedAt: "2026-12-23T11:30:00Z",
    totalOffers: 3,
    sourcesSummary: [{ sourceId: "cordoba", adapter: "generic-feed", status: "ok", offerCount: 3 }],
    offers: [
      makeOffer({
        id: "email-1",
        fingerprint: "fp-sched-email-01",
        application: {
          channel: "email_directo",
          email: "seleccion@empresa-uno.es",
          instructions: "Asunto: 'Electricista Córdoba'."
        }
      }),
      makeOffer({
        id: "email-2",
        fingerprint: "fp-sched-email-02",
        company: "Instalaciones Sur S.A.",
        application: {
          channel: "email_directo",
          email: "rrhh@empresa-dos.es"
        }
      }),
      makeOffer({
        id: "ats-1",
        fingerprint: "fp-sched-ats-01",
        title: "Técnico/a Electricista de Obra",
        company: "Constructora Nacional S.A.",
        application: {
          channel: "ats_web",
          url: "https://careers.constructoranacional.es/job/123"
        }
      })
    ]
  };
}

const okMx = async () => [{ exchange: "mx.empresa.es", priority: 10 }];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Planificador autónomo de ciclos (src/scheduler/)", () => {
  it("ejecuta crawl automático si el índice no existe, omite crawl si es reciente y simula en modo dry_run", async () => {
    const dir = createTempDir();
    const projectRoot = fileURLToPath(new URL("..", import.meta.url));
    const indexPath = join(dir, "jobs.json");
    const repo = new CandidateProfileRepository(dir);
    repo.save(makeProfile(dir));

    const transport = new InMemoryTransport();
    const now = new Date("2026-12-27T18:00:00Z");

    // 1. No existe jobs.json -> crawl=if_stale ejecuta el pipeline offline y simula en dry_run
    const firstReport = await runAutonomousJobCycle({
      profileId: "default",
      privateDir: dir,
      indexPath,
      baseDir: projectRoot,
      offlineOnly: true,
      crawl: "if_stale",
      mode: "dry_run",
      transport,
      mxResolver: okMx,
      now
    });

    expect(firstReport.crawlPerformed).toBe(true);
    expect(existsSync(indexPath)).toBe(true);
    expect(firstReport.effectiveMode).toBe("dry_run");
    expect(firstReport.effectiveDryRun).toBe(true);
    expect(firstReport.simulatedCount).toBeGreaterThanOrEqual(1);
    expect(firstReport.sentCount).toBe(0);
    expect(transport.sentMessages).toHaveLength(0);

    // 2. El índice acaba de generarse -> crawl=if_stale NO repite el crawl
    const secondReport = await runAutonomousJobCycle({
      profileId: "default",
      privateDir: dir,
      indexPath,
      baseDir: projectRoot,
      offlineOnly: true,
      crawl: "if_stale",
      maxIndexAgeMinutes: 60,
      mode: "dry_run",
      transport,
      mxResolver: okMx,
      now: new Date("2026-12-27T18:10:00Z")
    });

    expect(secondReport.crawlPerformed).toBe(false);
    expect(transport.sentMessages).toHaveLength(0);
  });

  it("en modo confirm_before_send encola candidaturas en `queued` sin enviar y lista portales ATS asistidos", async () => {
    const dir = createTempDir();
    const profile = makeProfile(dir, {
      sendingPolicy: {
        mode: "confirm_before_send",
        paused: false,
        maxPerDay: 5,
        maxPerHour: 5,
        cooldownDaysPerRecipient: 30
      }
    });
    const transport = new InMemoryTransport();
    const ledger = new ApplicationLedgerStore(dir);

    const report = await runAutonomousJobCycle({
      profile,
      index: makeSampleIndex(),
      privateDir: dir,
      ledger,
      transport,
      mxResolver: okMx,
      now: new Date("2026-12-23T12:00:00Z")
    });

    expect(report.effectiveMode).toBe("confirm_before_send");
    expect(report.queuedCount).toBe(2);
    expect(report.sentCount).toBe(0);
    expect(transport.sentMessages).toHaveLength(0);
    expect(ledger.list({ status: "queued" })).toHaveLength(2);

    // Oferta ATS no se envía por correo: queda en assistedPortals con su URL oficial y resumen del candidato
    expect(report.assistedPortals).toHaveLength(1);
    expect(report.assistedPortals[0]?.applyUrl).toBe(
      "https://careers.constructoranacional.es/job/123"
    );
    expect(report.assistedPortals[0]?.candidateSummary.cvAttachmentName).toBe(
      "CV_Elena_Torres_Vega.pdf"
    );
  });

  it("en modo autonomous envía con InMemoryTransport respetando maxPerHour/maxPerDay y sin duplicar en el siguiente ciclo", async () => {
    const dir = createTempDir();
    // maxPerHour = 1 -> de las 2 ofertas email_directo solo debe enviar 1 en esta hora
    const profile = makeProfile(dir, {
      sendingPolicy: {
        mode: "autonomous",
        paused: false,
        maxPerDay: 2,
        maxPerHour: 1,
        cooldownDaysPerRecipient: 30
      }
    });
    const transport = new InMemoryTransport();
    const ledger = new ApplicationLedgerStore(dir);
    const index = makeSampleIndex();

    const first = await runAutonomousJobCycle({
      profile,
      index,
      privateDir: dir,
      ledger,
      transport,
      mxResolver: okMx,
      now: new Date("2026-12-23T12:00:00Z")
    });

    expect(first.effectiveMode).toBe("autonomous");
    expect(first.sentCount).toBe(1);
    expect(first.assistedPortals).toHaveLength(1);
    expect(transport.sentMessages).toHaveLength(1);
    expect(transport.sentMessages[0]?.subject).toBe("Electricista Córdoba");

    // 10 minutos después sigue alcanzado maxPerHour=1 -> no envía más
    const sameHour = await runAutonomousJobCycle({
      profile,
      index,
      privateDir: dir,
      ledger,
      transport,
      mxResolver: okMx,
      now: new Date("2026-12-23T12:10:00Z")
    });
    expect(sameHour.sentCount).toBe(0);
    expect(transport.sentMessages).toHaveLength(1);

    // 2 horas después puede enviar la 2.ª oferta (y NO duplica la 1.ª)
    const nextHour = await runAutonomousJobCycle({
      profile,
      index,
      privateDir: dir,
      ledger,
      transport,
      mxResolver: okMx,
      now: new Date("2026-12-23T14:00:00Z")
    });
    expect(nextHour.sentCount).toBe(1);
    expect(transport.sentMessages).toHaveLength(2);
    expect(transport.sentMessages[1]?.to).toBe("rrhh@empresa-dos.es");
  });

  it("detiene inmediatamente el ciclo cuando el kill switch está activado (active: false)", async () => {
    const dir = createTempDir();
    const inactiveProfile = makeProfile(dir, {
      active: false,
      sendingPolicy: {
        mode: "autonomous",
        paused: false,
        maxPerDay: 10,
        maxPerHour: 5,
        cooldownDaysPerRecipient: 30
      }
    });
    const transport = new InMemoryTransport();

    const report = await runAutonomousJobCycle({
      profile: inactiveProfile,
      index: makeSampleIndex(),
      privateDir: dir,
      transport,
      mxResolver: okMx
    });

    expect(report.stoppedByKillSwitch).toBe(true);
    expect(report.sentCount).toBe(0);
    expect(report.queuedCount).toBe(0);
    expect(report.emailActions).toHaveLength(0);
    expect(transport.sentMessages).toHaveLength(0);
    // Sigue ofreciendo los enlaces asistidos de portales ATS
    expect(report.assistedPortals).toHaveLength(1);
  });

  it("ejecuta run_autonomous_cycle a través del servidor MCP respetando modo autonomous y kill switch", async () => {
    const privateDir = createTempDir();
    const transport = new InMemoryTransport();
    const index = makeSampleIndex();

    const server = createEmpleoMcpServer({
      privateDir,
      loadIndex: () => index,
      mailTransport: transport,
      mxResolver: okMx
    });
    const client = new Client({ name: "scheduler-mcp-client", version: "0.1.0" });
    const [clientTransport, serverTransport] = McpInMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      await client.callTool({
        name: "upsert_candidate_profile",
        arguments: {
          active: true,
          full_name: "Elena Torres Vega",
          reply_to_email: "elena.torres@candidato.es",
          municipality_or_postal_code: "Córdoba",
          max_radius_km: 40,
          target_sectors: ["construccion_oficios"],
          target_roles: ["Electricista"],
          requirements: ["carnet_b", "tpc_construccion"],
          sending_mode: "autonomous",
          max_per_hour: 1,
          max_per_day: 2
        }
      });

      const pdfPath = createValidPdf(privateDir);
      await client.callTool({ name: "register_cv", arguments: { file_path: pdfPath } });

      // Ciclo autónomo vía MCP -> envía 1 por límite horario y devuelve 1 portal asistido
      const autoRes = parseToolPayload(
        await client.callTool({
          name: "run_autonomous_cycle",
          arguments: { mode: "autonomous" }
        })
      );
      expect(autoRes.stoppedByKillSwitch).toBe(false);
      expect(autoRes.sentCount).toBe(1);
      expect((autoRes.assistedPortals as unknown[]).length).toBe(1);
      expect(transport.sentMessages).toHaveLength(1);

      // Activamos kill switch (active: false) y verificamos detención inmediata
      await client.callTool({
        name: "upsert_candidate_profile",
        arguments: {
          active: false,
          full_name: "Elena Torres Vega",
          reply_to_email: "elena.torres@candidato.es",
          municipality_or_postal_code: "Córdoba",
          max_radius_km: 40
        }
      });

      const killedRes = parseToolPayload(
        await client.callTool({
          name: "run_autonomous_cycle",
          arguments: { mode: "autonomous" }
        })
      );
      expect(killedRes.stoppedByKillSwitch).toBe(true);
      expect(killedRes.sentCount).toBe(0);
      expect(transport.sentMessages).toHaveLength(1);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
