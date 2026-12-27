import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { JobIndex, JobOffer } from "../../src/domain/job-offer.js";
import { composeApplicationEmail } from "../../src/mailer/composer.js";
import { ApplicationSenderService } from "../../src/mailer/sender.js";
import { ApplicationLedgerStore } from "../../src/mailer/store.js";
import { InMemoryMailTransport } from "../../src/mailer/transport.js";
import { matchJobsForProfile } from "../../src/matching/matcher.js";
import { registerValidatedCv, validateCvFile } from "../../src/profile/cv-validator.js";
import type { CandidateProfile } from "../../src/profile/schema.js";
import { CandidateProfileStore } from "../../src/profile/store.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mi-mcp-empleo-test-"));
  tempDirs.push(dir);
  return dir;
}

function createSamplePdf(dir: string, filename = "cv-maria.pdf"): string {
  const filePath = join(dir, filename);
  const content = Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n", "utf8");
  writeFileSync(filePath, content);
  return filePath;
}

function createSampleDocx(dir: string, filename = "cv-carlos.docx"): string {
  const filePath = join(dir, filename);
  const content = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("fake-docx-body")]);
  writeFileSync(filePath, content);
  return filePath;
}

function makeOffer(overrides: Partial<JobOffer> = {}): JobOffer {
  const base: JobOffer = {
    id: "generic-feed:bolsa:elec-cordoba-01",
    fingerprint: "abcdef1234567890",
    source: { adapter: "generic-feed", boardId: "bolsa", externalId: "elec-cordoba-01" },
    title: "Oficial de 1ª Electricista y Climatización",
    company: "Instalaciones Guadalquivir S.L.",
    sector: "construccion_oficios",
    location: {
      postalCode: "14001",
      municipality: "Córdoba",
      province: "Córdoba",
      provinceCode: "14",
      autonomousCommunity: "Andalucía",
      coordinates: { lat: 37.8882, lon: -4.7794 }
    },
    workplaceMode: "presencial",
    schedule: "completa",
    contractType: "indefinido",
    requirements: {
      tags: ["tpc_construccion", "carnet_b"],
      languages: [],
      summary: []
    },
    conventionSalaryRef: {
      conventionId: "convenio-construccion-vii",
      conventionName: "VII Convenio Construcción",
      boeReference: "BOE-A-2025-25234",
      categoryCode: "CONS-OF1",
      categoryName: "Oficial de 1ª",
      annualGrossMinEur: 24360,
      monthlyGrossMinEur: 1740,
      paymentsPerYear: 14,
      scope: "estatal",
      year: 2025,
      confidence: "alta"
    },
    application: {
      channel: "email_directo",
      email: "seleccion@instalacionesguadalquivir.es",
      instructions: "Indicar en el asunto 'Oficial Electricista Córdoba'."
    },
    descriptionSnippet: "Buscamos electricista oficial de 1ª con TPC y carnet B en Córdoba.",
    keywords: ["electricista", "climatizacion", "cordoba", "tpc_construccion"],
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
  const pdfPath = createSamplePdf(privateDir);
  const cv = registerValidatedCv({
    sourceFilePath: pdfPath,
    fullName: overrides.fullName ?? "María García López",
    profileId: overrides.id ?? "maria",
    privateDir,
    nowIso: "2026-12-23T10:00:00Z"
  });

  return {
    id: "maria",
    active: true,
    fullName: "María García López",
    replyToEmail: "maria.garcia@correo-candidato.es",
    phone: "+34 600 111 222",
    location: {
      municipalityOrPostalCode: "Córdoba",
      maxRadiusKm: 35
    },
    targetSectors: ["construccion_oficios", "industria_mantenimiento"],
    targetRoles: ["Electricista", "Técnico de climatización"],
    education: ["FP Grado Medio Instalaciones Eléctricas y Automáticas"],
    experienceSummary: "5 años realizando instalaciones eléctricas y mantenimiento de climatización.",
    experienceYears: 5,
    requirements: ["carnet_b", "tpc_construccion", "prl_basico"],
    languages: [{ language: "inglés", level: "B1" }],
    workSchedules: ["completa"],
    contractTypes: ["indefinido"],
    workplaceModes: ["presencial"],
    minAnnualGrossEur: 22000,
    exclusions: {
      blockedCompanies: [],
      blockedDomains: [],
      noOwnVehicle: false,
      excludedTags: []
    },
    cv,
    sendingPolicy: {
      mode: "autonomous",
      paused: false,
      maxPerDay: 10,
      maxPerHour: 5,
      cooldownDaysPerRecipient: 30
    },
    updatedAt: "2026-12-23T10:00:00Z",
    ...overrides
  };
}

const okMxResolver = async () => [{ exchange: "mail.empresa-real.es", priority: 10 }];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Perfil de candidato, validación de CV, matching y envío fiable de candidaturas", () => {
  it("valida integridad real de CV (PDF y DOCX) y rechaza archivos vacíos, corruptos o alterados", () => {
    const dir = createTempDir();

    const pdfPath = createSamplePdf(dir);
    const okPdf = validateCvFile(pdfPath);
    expect(okPdf.valid).toBe(true);
    expect(okPdf.file?.mimeType).toBe("application/pdf");

    const docxPath = createSampleDocx(dir);
    const okDocx = validateCvFile(docxPath);
    expect(okDocx.valid).toBe(true);
    expect(okDocx.file?.mimeType).toContain("wordprocessingml.document");

    // Archivo vacío
    const emptyPdf = join(dir, "vacio.pdf");
    writeFileSync(emptyPdf, "");
    expect(validateCvFile(emptyPdf).valid).toBe(false);

    // Archivo con extensión .pdf pero contenido corrupto (no empieza por %PDF-)
    const fakePdf = join(dir, "falso.pdf");
    writeFileSync(fakePdf, "Hola esto no es un PDF real");
    const fakeRes = validateCvFile(fakePdf);
    expect(fakeRes.valid).toBe(false);
    expect(fakeRes.errors.join(" ")).toContain("%PDF-");

    // Archivo alterado tras el registro (SHA-256 diferente)
    const registered = registerValidatedCv({
      sourceFilePath: pdfPath,
      fullName: "María García López",
      profileId: "maria",
      privateDir: dir
    });
    expect(registered.attachmentName).toBe("CV_Maria_Garcia_Lopez.pdf");
    writeFileSync(registered.filePath, "%PDF-1.7\nMODIFICADO\n");
    const tampered = validateCvFile(registered.filePath, { expectedSha256: registered.sha256 });
    expect(tampered.valid).toBe(false);
    expect(tampered.errors.join(" ")).toContain("SHA-256");
  });

  it("empareja ofertas respetando radio, modalidad remota, exclusiones y requisitos pendientes", () => {
    const dir = createTempDir();
    const profile = makeProfile(dir, {
      exclusions: {
        blockedCompanies: ["Empresa Bloqueada"],
        blockedDomains: [],
        noOwnVehicle: true,
        excludedTags: []
      }
    });

    const goodOffer = makeOffer();
    const excludedVehicleOffer = makeOffer({
      id: "generic-feed:bolsa:veh-02",
      fingerprint: "2222222222222222",
      requirements: { tags: ["carnet_b", "vehiculo_propio"], languages: [], summary: [] }
    });
    const blockedCompanyOffer = makeOffer({
      id: "generic-feed:bolsa:blk-03",
      fingerprint: "3333333333333333",
      company: "Empresa Bloqueada S.A."
    });
    const farOffer = makeOffer({
      id: "generic-feed:bolsa:far-04",
      fingerprint: "4444444444444444",
      location: {
        postalCode: "08001",
        municipality: "Barcelona",
        province: "Barcelona",
        provinceCode: "08",
        coordinates: { lat: 41.3874, lon: 2.1686 }
      }
    });

    const index: JobIndex = {
      schemaVersion: 1,
      generatedAt: "2026-12-23T12:00:00Z",
      totalOffers: 4,
      sourcesSummary: [{ sourceId: "bolsa", adapter: "generic-feed", status: "ok", offerCount: 4 }],
      offers: [goodOffer, excludedVehicleOffer, blockedCompanyOffer, farOffer]
    };

    const matches = matchJobsForProfile(profile, index);
    expect(matches).toHaveLength(1);
    expect(matches[0]?.offer.id).toBe(goodOffer.id);
    expect(matches[0]?.score).toBeGreaterThanOrEqual(80);
    expect(matches[0]?.canAutoEmail).toBe(true);
    expect(matches[0]?.missingRequirements).toEqual([]);
  });

  it("respeta el asunto literal exigido por la oferta, valida el adjunto y evita duplicados e incumplimientos de límites", async () => {
    const dir = createTempDir();
    const profileStore = new CandidateProfileStore(dir);
    const ledger = new ApplicationLedgerStore(dir);
    const transport = new InMemoryMailTransport();
    const sender = new ApplicationSenderService({
      ledger,
      transport,
      mxResolver: okMxResolver
    });

    const profile = profileStore.save(makeProfile(dir));
    const offer = makeOffer();

    // 1. Comprueba redacción respetando el asunto exacto pedido en instructions
    const composed = composeApplicationEmail(profile, offer);
    expect(composed.subject).toBe("Oficial Electricista Córdoba");
    expect(composed.usedOfferSubjectInstruction).toBe(true);

    // 2. Rechaza borradores con placeholders sin rellenar
    const badPlaceholder = await sender.send(profile, offer, {
      bodyOverride: "Hola {{empresa}}, soy [TU NOMBRE] y adjunto mi CV para el puesto."
    });
    expect(badPlaceholder.sent).toBe(false);
    expect(badPlaceholder.preview.preflight.errors.join(" ")).toContain("marcadores sin rellenar");
    expect(transport.sentMessages).toHaveLength(0);

    // 3. Envío real exitoso con adjunto PDF verificado
    const firstSend = await sender.send(profile, offer, { now: new Date("2026-12-23T11:00:00Z") });
    expect(firstSend.sent).toBe(true);
    expect(firstSend.status).toBe("sent");
    expect(firstSend.record?.messageId).toBeDefined();
    expect(transport.sentMessages).toHaveLength(1);
    expect(transport.sentMessages[0]?.to).toBe("seleccion@instalacionesguadalquivir.es");
    expect(transport.sentMessages[0]?.subject).toBe("Oficial Electricista Córdoba");
    expect(transport.sentMessages[0]?.attachments).toHaveLength(1);
    expect(transport.sentMessages[0]?.attachments[0]?.filename).toBe("CV_Maria_Garcia_Lopez.pdf");
    expect(transport.sentMessages[0]?.attachments[0]?.contentType).toBe("application/pdf");
    expect(transport.sentMessages[0]?.attachments[0]?.content.toString("utf8")).toContain("%PDF-1.7");

    // 4. Idempotencia estricta: un segundo intento sobre la misma oferta queda bloqueado
    const duplicate = await sender.send(profile, offer, { now: new Date("2026-12-23T11:05:00Z") });
    expect(duplicate.sent).toBe(false);
    expect(duplicate.status).toBe("skipped");
    expect(duplicate.message).toContain("evitar duplicados");
    expect(transport.sentMessages).toHaveLength(1);

    // 5. Enfriamiento por destinatario: otra oferta distinta con el mismo correo queda bloqueada dentro del cooldown
    const sameRecipientOffer = makeOffer({
      id: "generic-feed:bolsa:elec-cordoba-02",
      fingerprint: "9999999999999999",
      title: "Oficial de 2ª Electricista"
    });
    const cooldownBlocked = await sender.send(profile, sameRecipientOffer, {
      now: new Date("2026-12-24T11:00:00Z")
    });
    expect(cooldownBlocked.sent).toBe(false);
    expect(cooldownBlocked.message).toContain("enfriamiento");
  });

  it("gestiona dry_run, confirm_before_send, kill switch, rechazo MX/noreply y clasificación de errores SMTP 5xx/4xx/timeout", async () => {
    const dir = createTempDir();
    const ledger = new ApplicationLedgerStore(dir);
    const transport = new InMemoryMailTransport();
    const sender = new ApplicationSenderService({
      ledger,
      transport,
      mxResolver: okMxResolver
    });

    // Kill switch (paused=true)
    const pausedProfile = makeProfile(dir, {
      sendingPolicy: {
        mode: "autonomous",
        paused: true,
        maxPerDay: 10,
        maxPerHour: 5,
        cooldownDaysPerRecipient: 30
      }
    });
    const pausedRes = await sender.send(pausedProfile, makeOffer());
    expect(pausedRes.sent).toBe(false);
    expect(pausedRes.message).toContain("pausa");

    // Modo confirm_before_send encola y solo envía al recibir confirmed=true
    const confirmProfile = makeProfile(dir, {
      id: "confirm-user",
      sendingPolicy: {
        mode: "confirm_before_send",
        paused: false,
        maxPerDay: 10,
        maxPerHour: 5,
        cooldownDaysPerRecipient: 30
      }
    });
    const offer1 = makeOffer();
    const queued = await sender.send(confirmProfile, offer1);
    expect(queued.status).toBe("queued");
    expect(queued.requiresConfirmation).toBe(true);
    expect(transport.sentMessages).toHaveLength(0);

    const confirmedSend = await sender.send(confirmProfile, offer1, { confirmed: true });
    expect(confirmedSend.status).toBe("sent");
    expect(confirmedSend.sent).toBe(true);
    expect(transport.sentMessages).toHaveLength(1);

    // Rechazo de correo noreply y dominio sin MX
    const autoProfile = makeProfile(dir, { id: "auto-user" });
    const noReplyRes = await sender.send(
      autoProfile,
      makeOffer({
        fingerprint: "aaaa1111bbbb2222",
        application: { channel: "email_directo", email: "noreply@empresa-real.es" }
      })
    );
    expect(noReplyRes.sent).toBe(false);
    expect(noReplyRes.message).toContain("buzón automático");

    const noMxSender = new ApplicationSenderService({
      ledger,
      transport,
      mxResolver: async () => []
    });
    const noMxRes = await noMxSender.send(
      autoProfile,
      makeOffer({
        fingerprint: "cccc3333dddd4444",
        application: { channel: "email_directo", email: "rrhh@sin-mx-valido.es" }
      })
    );
    expect(noMxRes.sent).toBe(false);
    expect(noMxRes.message).toContain("registros MX");

    // Error SMTP permanente 550 vs timeout de red (needs_review -> bloquea reenvío a ciegas)
    const smtp550Sender = new ApplicationSenderService({
      ledger,
      mxResolver: okMxResolver,
      transport: new InMemoryMailTransport(async () => {
        const err = new Error("550 User unknown") as Error & { responseCode?: number };
        err.responseCode = 550;
        throw err;
      })
    });
    const permRes = await smtp550Sender.send(
      autoProfile,
      makeOffer({
        fingerprint: "eeee5555ffff6666",
        application: { channel: "email_directo", email: "inexistente@empresa-real.es" }
      })
    );
    expect(permRes.status).toBe("failed_permanent");

    const timeoutSender = new ApplicationSenderService({
      ledger,
      mxResolver: okMxResolver,
      transport: new InMemoryMailTransport(async () => {
        const err = new Error("Socket timeout") as Error & { code?: string };
        err.code = "ETIMEDOUT";
        throw err;
      })
    });
    const timeoutOffer = makeOffer({
      fingerprint: "1234567890abcdef",
      application: { channel: "email_directo", email: "rrhh@otra-empresa.es" }
    });
    const timeoutRes = await timeoutSender.send(autoProfile, timeoutOffer);
    expect(timeoutRes.status).toBe("needs_review");

    // Un estado needs_review debe impedir el reenvío a ciegas automático
    const retryAfterTimeout = await sender.send(autoProfile, timeoutOffer);
    expect(retryAfterTimeout.sent).toBe(false);
    expect(retryAfterTimeout.status).toBe("skipped");
  });

  it("ejecuta runAutonomousCycle separando envíos por email directo y enlaces asistidos de portales ATS", async () => {
    const dir = createTempDir();
    const ledger = new ApplicationLedgerStore(dir);
    const transport = new InMemoryMailTransport();
    const sender = new ApplicationSenderService({
      ledger,
      transport,
      mxResolver: okMxResolver
    });
    const profile = makeProfile(dir);

    const emailOffer = makeOffer();
    const atsOffer = makeOffer({
      id: "workday:demo:elec-02",
      fingerprint: "fedcba0987654321",
      title: "Técnico/a de Climatización y Electricidad",
      company: "Clima Sur S.A.",
      application: {
        channel: "ats_web",
        url: "https://climasur.example.es/jobs/elec-02"
      }
    });

    const index: JobIndex = {
      schemaVersion: 1,
      generatedAt: "2026-12-23T12:00:00Z",
      totalOffers: 2,
      sourcesSummary: [{ sourceId: "bolsa", adapter: "generic-feed", status: "ok", offerCount: 2 }],
      offers: [emailOffer, atsOffer]
    };

    const report = await sender.runAutonomousCycle(profile, index, {
      now: new Date("2026-12-23T12:00:00Z")
    });
    expect(report.sentCount).toBe(1);
    expect(report.assistedPortals).toHaveLength(1);
    expect(report.assistedPortals[0]?.applyUrl).toBe("https://climasur.example.es/jobs/elec-02");
    expect(transport.sentMessages).toHaveLength(1);

    // En la siguiente ejecución del ciclo autónomo no vuelve a enviar la oferta ya enviada
    const secondReport = await sender.runAutonomousCycle(profile, index, {
      now: new Date("2026-12-23T13:00:00Z")
    });
    expect(secondReport.sentCount).toBe(0);
    expect(transport.sentMessages).toHaveLength(1);
  });
});
