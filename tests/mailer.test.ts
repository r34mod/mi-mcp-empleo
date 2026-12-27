import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport as McpInMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import type { JobIndex, JobOffer } from "../src/domain/job-offer.js";
import { draftApplicationEmail, findUnresolvedPlaceholders } from "../src/mailer/drafter.js";
import { APPLICATION_STATUSES } from "../src/mailer/schema.js";
import { ApplicationSenderService } from "../src/mailer/sender.js";
import { ApplicationLedgerStore } from "../src/mailer/store.js";
import { DryRunTransport, InMemoryTransport } from "../src/mailer/transports/index.js";
import { createEmpleoMcpServer } from "../src/mcp/server.js";
import { registerValidatedCv } from "../src/profile/cv-validator.js";
import type { CandidateProfile } from "../src/profile/schema.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mi-mcp-empleo-mailer-"));
  tempDirs.push(dir);
  return dir;
}

function createValidPdf(dir: string, filename = "cv-valido.pdf"): string {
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
    id: "generic-feed:valencia:cocinero-01",
    fingerprint: "fp-cocinero-valencia-01",
    source: { adapter: "generic-feed", boardId: "valencia", externalId: "cocinero-01" },
    title: "Cocinero/a de Menú y Carta",
    company: "Arrocerías del Turia S.L.",
    sector: "hosteleria_turismo",
    location: {
      postalCode: "46001",
      municipality: "Valencia",
      province: "Valencia",
      provinceCode: "46",
      coordinates: { lat: 39.4699, lon: -0.3763 }
    },
    workplaceMode: "presencial",
    schedule: "turnos",
    contractType: "indefinido",
    requirements: {
      tags: ["manipulador_alimentos"],
      languages: [],
      summary: []
    },
    application: {
      channel: "email_directo",
      email: "seleccion@arroceriasturia.es",
      instructions: "Enviar CV actualizado indicando en el asunto 'Cocinero Valencia'."
    },
    descriptionSnippet: "Buscamos cocinero/a con 2 años de experiencia y manipulador de alimentos.",
    keywords: ["cocinero", "cocina", "valencia"],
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
    fullName: overrides.fullName ?? "Diego Martínez Soler",
    profileId: overrides.id ?? "default",
    privateDir,
    nowIso: "2026-12-23T10:00:00Z"
  });

  return {
    id: "default",
    active: true,
    fullName: "Diego Martínez Soler",
    replyToEmail: "diego.martinez@candidato.es",
    phone: "+34 655 000 111",
    location: {
      municipalityOrPostalCode: "Valencia",
      maxRadiusKm: 30
    },
    education: ["FP Grado Medio Cocina y Gastronomía"],
    experienceSummary: "6 años en cocina mediterránea, arroces y gestión de partida de calientes.",
    experienceYears: 6,
    requirements: ["manipulador_alimentos", "disponibilidad_turnos"],
    languages: [{ language: "inglés", level: "B1" }],
    targetSectors: ["hosteleria_turismo"],
    targetRoles: ["Cocinero"],
    workSchedules: ["completa", "turnos"],
    contractTypes: ["indefinido"],
    workplaceModes: ["presencial"],
    minAnnualGrossEur: 18000,
    exclusions: {
      blockedCompanies: ["Restaurante Vetado"],
      blockedDomains: ["vetado.es"],
      noOwnVehicle: false,
      excludedTags: []
    },
    cv,
    sendingPolicy: {
      mode: "autonomous",
      paused: false,
      maxPerDay: 2,
      maxPerHour: 2,
      cooldownDaysPerRecipient: 30
    },
    updatedAt: "2026-12-23T10:00:00Z",
    ...overrides
  };
}

const okMx = async () => [{ exchange: "mx.arroceriasturia.es", priority: 10 }];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Motor de envío autónomo de candidaturas (src/mailer/)", () => {
  it("soporta los 11 estados de máquina de estados y persiste `sending` ANTES de invocar el transporte", async () => {
    expect(APPLICATION_STATUSES).toEqual(
      expect.arrayContaining([
        "discovered",
        "matched",
        "drafted",
        "queued",
        "sending",
        "sent",
        "failed_retryable",
        "failed_permanent",
        "skipped",
        "needs_review",
        "bounced"
      ])
    );

    const dir = createTempDir();
    const ledger = new ApplicationLedgerStore(dir);
    let statusDuringSend: string | undefined;

    const transport = new InMemoryTransport(async (msg) => {
      // Justo cuando el transporte es invocado, el archivo applications.json YA debe reflejar status="sending"
      const persisted = JSON.parse(readFileSync(ledger.filePath, "utf8")) as {
        records: Array<{ status: string }>;
      };
      statusDuringSend = persisted.records[0]?.status;
      return {
        messageId: "<audit-msg-001@mx.test>",
        response: "250 2.0.0 Queued for delivery",
        accepted: [msg.to],
        rejected: []
      };
    });

    const sender = new ApplicationSenderService({
      ledger,
      transport,
      mxResolver: okMx,
      retryBaseDelayMs: 0
    });

    const profile = makeProfile(dir);
    const offer = makeOffer();
    const res = await sender.send(profile, offer, {
      dryRun: false,
      now: new Date("2026-12-23T12:00:00Z")
    });

    expect(statusDuringSend).toBe("sending");
    expect(res.sent).toBe(true);
    expect(res.status).toBe("sent");
    expect(existsSync(join(dir, "applications.json"))).toBe(true);

    // Verifica auditoría completa
    expect(res.record).toMatchObject({
      status: "sent",
      messageId: "<audit-msg-001@mx.test>",
      providerResponse: "250 2.0.0 Queued for delivery",
      recipientEmail: "seleccion@arroceriasturia.es",
      subject: "Cocinero Valencia",
      attachmentName: "CV_Diego_Martinez_Soler.pdf",
      cvSha256: profile.cv!.sha256
    });
    expect(res.record?.bodyHash).toMatch(/^[a-f0-9]{64}$/);
    expect(res.record?.sentAt).toBeDefined();
  });

  it("respeta el asunto literal exigido por la oferta y rechaza placeholders (TODO, TBD, {{...}}, [NOMBRE])", async () => {
    const dir = createTempDir();
    const profile = makeProfile(dir);
    const offer = makeOffer();

    const drafted = draftApplicationEmail(profile, offer);
    expect(drafted.subject).toBe("Cocinero Valencia");
    expect(drafted.usedOfferSubjectInstruction).toBe(true);
    expect(drafted.bodyText).toContain("FP Grado Medio Cocina y Gastronomía");
    expect(findUnresolvedPlaceholders(drafted.bodyText)).toEqual([]);

    expect(findUnresolvedPlaceholders("Hola {{empresa}}")).toContain("{{empresa}}");
    expect(findUnresolvedPlaceholders("Me llamo [NOMBRE]")).toContain("[NOMBRE]");
    expect(findUnresolvedPlaceholders("Experiencia: TBD")).toContain("TBD");
    expect(findUnresolvedPlaceholders("TODO rellenar")).toContain("TODO");

    const ledger = new ApplicationLedgerStore(dir);
    const transport = new InMemoryTransport();
    const sender = new ApplicationSenderService({ ledger, transport, mxResolver: okMx });

    const blocked = await sender.send(profile, offer, {
      dryRun: false,
      bodyOverride: "Estimado equipo, adjunto CV. Experiencia pendiente TBD para el puesto."
    });
    expect(blocked.sent).toBe(false);
    expect(blocked.preview.preflight.errors.join(" ")).toContain("marcadores sin rellenar");
    expect(transport.sentMessages).toHaveLength(0);
  });

  it("garantiza idempotencia, enfriamiento por destinatario, límites maxPerHour/maxPerDay y kill switch active=false", async () => {
    const dir = createTempDir();
    const ledger = new ApplicationLedgerStore(dir);
    const transport = new InMemoryTransport();
    const sender = new ApplicationSenderService({ ledger, transport, mxResolver: okMx });

    // Kill switch active=false bloquea envío real
    const inactiveProfile = makeProfile(dir, { active: false });
    const inactiveRes = await sender.send(inactiveProfile, makeOffer(), { dryRun: false });
    expect(inactiveRes.sent).toBe(false);
    expect(inactiveRes.message).toContain("active = false");

    // Envío #1 exitoso
    const profile = makeProfile(dir);
    const offer1 = makeOffer({ fingerprint: "fp-rate-000001" });
    const now = new Date("2026-12-23T12:00:00Z");
    expect((await sender.send(profile, offer1, { dryRun: false, now })).sent).toBe(true);

    // Duplicado exacto por (profileId, offerFingerprint) -> bloqueado
    const dupRes = await sender.send(profile, offer1, { dryRun: false, now });
    expect(dupRes.sent).toBe(false);
    expect(dupRes.message).toContain("evitar duplicados");

    // Mismo destinatario dentro de ventana de enfriamiento -> bloqueado
    const sameRecipient = makeOffer({
      id: "generic-feed:valencia:cocinero-02",
      fingerprint: "fp-rate-000002"
    });
    const cooldownRes = await sender.send(profile, sameRecipient, { dryRun: false, now });
    expect(cooldownRes.sent).toBe(false);
    expect(cooldownRes.message).toContain("enfriamiento");

    // Envío #2 a otro destinatario alcanza maxPerHour=2 y maxPerDay=2
    const offer2 = makeOffer({
      id: "generic-feed:valencia:cocinero-03",
      fingerprint: "fp-rate-000003",
      company: "Restaurante Puerto",
      application: { channel: "email_directo", email: "rrhh@restaurantepuerto.es" }
    });
    expect((await sender.send(profile, offer2, { dryRun: false, now })).sent).toBe(true);

    // Envío #3 en la misma hora/día -> bloqueado por límites
    const offer3 = makeOffer({
      id: "generic-feed:valencia:cocinero-04",
      fingerprint: "fp-rate-000004",
      company: "Restaurante Playa",
      application: { channel: "email_directo", email: "empleo@restauranteplaya.es" }
    });
    const rateLimited = await sender.send(profile, offer3, { dryRun: false, now });
    expect(rateLimited.sent).toBe(false);
    expect(rateLimited.message).toContain("límite horario");
    expect(transport.sentMessages).toHaveLength(2);
  });

  it("rechaza emails inválidos, noreply, sin MX, dominios de ejemplo, empresas bloqueadas y CV alterado/corrupto", async () => {
    const dir = createTempDir();
    const ledger = new ApplicationLedgerStore(dir);
    const transport = new InMemoryTransport();
    const sender = new ApplicationSenderService({ ledger, transport, mxResolver: okMx });
    const profile = makeProfile(dir);

    // noreply@
    const rNoReply = await sender.send(
      profile,
      makeOffer({
        fingerprint: "fp-err-000001",
        application: { channel: "email_directo", email: "no-reply@restaurante.es" }
      }),
      { dryRun: false }
    );
    expect(rNoReply.sent).toBe(false);
    expect(rNoReply.message).toContain("buzón automático");

    // Dominio de ejemplo en envío real
    const rExample = await sender.send(
      profile,
      makeOffer({
        fingerprint: "fp-err-000002",
        application: { channel: "email_directo", email: "rrhh@arroceria.example.es" }
      }),
      { dryRun: false }
    );
    expect(rExample.sent).toBe(false);
    expect(rExample.message).toContain("dominio de prueba");

    // Empresa/dominio bloqueado
    const rBlocked = await sender.send(
      profile,
      makeOffer({
        fingerprint: "fp-err-000003",
        company: "Restaurante Vetado S.L.",
        application: { channel: "email_directo", email: "rrhh@vetado.es" }
      }),
      { dryRun: false }
    );
    expect(rBlocked.sent).toBe(false);
    expect(rBlocked.message).toContain("lista de exclusión");

    // Sin registros MX
    const noMxSender = new ApplicationSenderService({
      ledger,
      transport,
      mxResolver: async () => []
    });
    const rNoMx = await noMxSender.send(
      profile,
      makeOffer({
        fingerprint: "fp-err-000004",
        application: { channel: "email_directo", email: "rrhh@sin-mx.es" }
      }),
      { dryRun: false }
    );
    expect(rNoMx.sent).toBe(false);
    expect(rNoMx.message).toContain("registros MX");

    // CV alterado en disco tras registro (fallo de integridad SHA-256)
    writeFileSync(profile.cv!.filePath, "%PDF-1.7\nALTERADO\n");
    const rTampered = await sender.send(profile, makeOffer({ fingerprint: "fp-err-000005" }), {
      dryRun: false
    });
    expect(rTampered.sent).toBe(false);
    expect(rTampered.message).toContain("SHA-256");
    expect(transport.sentMessages).toHaveLength(0);
  });

  it("distingue errores 4xx con backoff (reintento/failed_retryable), 5xx (failed_permanent sin reintento) y corte incierto (needs_review)", async () => {
    const dir = createTempDir();
    const ledger = new ApplicationLedgerStore(dir);
    const profile = makeProfile(dir, {
      sendingPolicy: {
        mode: "autonomous",
        paused: false,
        maxPerDay: 10,
        maxPerHour: 10,
        cooldownDaysPerRecipient: 30
      }
    });

    // 1. Error 421 transitorio que se recupera en el 2.º intento con backoff
    const flaky4xxTransport = new InMemoryTransport(async (msg, attempt) => {
      if (attempt === 1) {
        const err = new Error("421 Try again later") as Error & { responseCode?: number };
        err.responseCode = 421;
        throw err;
      }
      return {
        messageId: "<recovered-after-4xx@mx.test>",
        response: "250 OK",
        accepted: [msg.to],
        rejected: []
      };
    });
    const flakySender = new ApplicationSenderService({
      ledger,
      transport: flaky4xxTransport,
      mxResolver: okMx,
      maxTransientRetries: 2,
      retryBaseDelayMs: 0
    });
    const recovered = await flakySender.send(
      profile,
      makeOffer({
        fingerprint: "fp-4xx-recover",
        application: { channel: "email_directo", email: "rrhh@flaky-ok.es" }
      }),
      { dryRun: false }
    );
    expect(recovered.status).toBe("sent");
    expect(flaky4xxTransport.sentMessages).toHaveLength(2);
    expect(recovered.record?.attemptCount).toBe(2);

    // 2. Error 451 persistente agota reintentos y queda failed_retryable
    const always451Transport = new InMemoryTransport(async () => {
      const err = new Error("451 Temporary local problem") as Error & { responseCode?: number };
      err.responseCode = 451;
      throw err;
    });
    const sender451 = new ApplicationSenderService({
      ledger,
      transport: always451Transport,
      mxResolver: okMx,
      maxTransientRetries: 1,
      retryBaseDelayMs: 0
    });
    const res451 = await sender451.send(
      profile,
      makeOffer({
        fingerprint: "fp-4xx-fail",
        application: { channel: "email_directo", email: "rrhh@always-451.es" }
      }),
      { dryRun: false }
    );
    expect(res451.status).toBe("failed_retryable");
    expect(always451Transport.sentMessages).toHaveLength(2);

    // 3. Error 550 permanente: 0 reintentos -> failed_permanent
    const smtp550Transport = new InMemoryTransport(async () => {
      const err = new Error("550 Mailbox unavailable") as Error & { responseCode?: number };
      err.responseCode = 550;
      throw err;
    });
    const sender550 = new ApplicationSenderService({
      ledger,
      transport: smtp550Transport,
      mxResolver: okMx,
      maxTransientRetries: 2,
      retryBaseDelayMs: 0
    });
    const res550 = await sender550.send(
      profile,
      makeOffer({
        fingerprint: "fp-5xx-fail",
        application: { channel: "email_directo", email: "noexiste@empresa-550.es" }
      }),
      { dryRun: false }
    );
    expect(res550.status).toBe("failed_permanent");
    expect(smtp550Transport.sentMessages).toHaveLength(1);

    // 4. Corte incierto de red durante el envío -> needs_review (0 reintentos, bloquea reenvío a ciegas)
    const dropTransport = new InMemoryTransport(async () => {
      const err = new Error("Connection reset") as Error & { code?: string };
      err.code = "ECONNRESET";
      throw err;
    });
    const dropSender = new ApplicationSenderService({
      ledger,
      transport: dropTransport,
      mxResolver: okMx,
      maxTransientRetries: 2,
      retryBaseDelayMs: 0
    });
    const dropOffer = makeOffer({
      fingerprint: "fp-drop-0001",
      application: { channel: "email_directo", email: "rrhh@corte-red.es" }
    });
    const dropRes = await dropSender.send(profile, dropOffer, { dryRun: false });
    expect(dropRes.status).toBe("needs_review");
    expect(dropTransport.sentMessages).toHaveLength(1);

    // Intentar reenviar a ciegas queda bloqueado
    const blindRetry = await flakySender.send(profile, dropOffer, { dryRun: false });
    expect(blindRetry.sent).toBe(false);
    expect(blindRetry.status).toBe("skipped");
  });

  it("expone preview_application_email, send_application (dryRun=true por defecto) y list_applications vía MCP", async () => {
    const privateDir = createTempDir();
    const offer = makeOffer();
    const index: JobIndex = {
      schemaVersion: 1,
      generatedAt: "2026-12-23T12:00:00Z",
      totalOffers: 1,
      sourcesSummary: [{ sourceId: "valencia", adapter: "generic-feed", status: "ok", offerCount: 1 }],
      offers: [offer]
    };

    const transport = new InMemoryTransport();
    const dryRunTransport = new DryRunTransport();
    expect(dryRunTransport.name).toBe("dry-run");

    const server = createEmpleoMcpServer({
      privateDir,
      loadIndex: () => index,
      mailTransport: transport,
      mxResolver: okMx
    });
    const client = new Client({ name: "mailer-mcp-client", version: "0.1.0" });
    const [clientTransport, serverTransport] = McpInMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      await client.callTool({
        name: "upsert_candidate_profile",
        arguments: {
          full_name: "Diego Martínez Soler",
          reply_to_email: "diego.martinez@candidato.es",
          municipality_or_postal_code: "Valencia",
          max_radius_km: 30,
          education: ["FP Cocina"],
          requirements: ["manipulador_alimentos"],
          sending_mode: "autonomous"
        }
      });

      const pdfPath = createValidPdf(privateDir);
      await client.callTool({
        name: "register_cv",
        arguments: { file_path: pdfPath }
      });

      // 1. preview_application_email
      const previewRes = parseToolPayload(
        await client.callTool({
          name: "preview_application_email",
          arguments: { offerId: offer.id }
        })
      );
      expect(previewRes.found).toBe(true);
      const preview = previewRes.preview as { readyToSend: boolean; email: { subject: string } };
      expect(preview.readyToSend).toBe(true);
      expect(preview.email.subject).toBe("Cocinero Valencia");

      // 2. send_application SIN dryRun explícito -> debe usar dryRun=true por defecto (0 envíos reales)
      const defaultDryRes = parseToolPayload(
        await client.callTool({
          name: "send_application",
          arguments: { offerId: offer.id }
        })
      );
      expect(defaultDryRes.dryRun).toBe(true);
      expect(defaultDryRes.status).toBe("dry_run_ok");
      expect(transport.sentMessages).toHaveLength(0);

      // 3. send_application con dryRun=false -> envía mediante InMemoryTransport
      const realSendRes = parseToolPayload(
        await client.callTool({
          name: "send_application",
          arguments: { offerId: offer.id, dryRun: false }
        })
      );
      expect(realSendRes.sent).toBe(true);
      expect(realSendRes.status).toBe("sent");
      expect(transport.sentMessages).toHaveLength(1);

      // 4. list_applications devuelve registro de auditoría completo
      const listRes = parseToolPayload(
        await client.callTool({
          name: "list_applications",
          arguments: { includeDryRun: false }
        })
      );
      expect(listRes.total).toBe(1);
      const apps = listRes.applications as Array<{
        status: string;
        messageId: string;
        attachmentName: string;
        bodyHash: string;
        cvSha256: string;
      }>;
      expect(apps[0]?.status).toBe("sent");
      expect(apps[0]?.messageId).toBeTruthy();
      expect(apps[0]?.attachmentName).toBe("CV_Diego_Martinez_Soler.pdf");
      expect(apps[0]?.bodyHash).toMatch(/^[a-f0-9]{64}$/);
      expect(apps[0]?.cvSha256).toMatch(/^[a-f0-9]{64}$/);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
