import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { JobSourceConfig } from "../src/adapters/types.js";
import type { JobIndex } from "../src/domain/job-offer.js";
import { InMemoryTransport } from "../src/mailer/transports/index.js";
import { classifySector, extractRequirements } from "../src/normalizer/classifier.js";
import { normalizeRawOffer } from "../src/normalizer/normalize-offer.js";
import { registerValidatedCv } from "../src/profile/cv-validator.js";
import type { CandidateProfile } from "../src/profile/schema.js";
import { runAutonomousJobCycle } from "../src/scheduler/cycle.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mi-mcp-empleo-norm-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Clasificación de los 7 sectores prioritarios y filtro de calidad email_directo", () => {
  it("clasifica correctamente los 7 sectores objetivo y sus etiquetas/certificaciones en español", () => {
    // 1. Educación privada / concertada
    expect(
      classifySector(
        "Profesor/a de Primaria - Colegio Concertado (Oposiciones / Concertado)",
        "Centro concertado busca docente con Máster de Profesorado y certificado de delitos sexuales."
      )
    ).toBe("educacion_formacion");

    // 2. Farmacias (farmacéutico/a colegiado/a y técnico/a de farmacia)
    expect(
      classifySector("Farmacéutico/a Adjunto/a en Oficina de Farmacia")
    ).toBe("sanidad_cuidados");
    expect(
      classifySector("Técnico/a de Farmacia y Parafarmacia")
    ).toBe("sanidad_cuidados");

    const farmReqs = extractRequirements(
      "Imprescindible Grado en Farmacia y estar colegiado/a en el Colegio de Farmacéuticos."
    );
    expect(farmReqs.tags).toContain("colegiacion_sanitaria");
    expect(farmReqs.tags).not.toContain("colegiacion_abogacia");
    expect(farmReqs.educationLevel).toBe("Grado en Farmacia");

    const tecFarmReqs = extractRequirements(
      "Titulación requerida: Técnico/a de Farmacia y Parafarmacia."
    );
    expect(tecFarmReqs.educationLevel).toBe("FP Grado Medio Farmacia y Parafarmacia");

    // 3. Tecnología
    expect(
      classifySector("Desarrollador/a Fullstack TypeScript / Cloud Engineer")
    ).toBe("tecnologia_digital");

    // 4. ADE / Administración (controller, auditor/a)
    expect(
      classifySector("Controller Financiero y Auditor/a Interno (ADE)")
    ).toBe("administracion_finanzas");

    // 5. Abogados (abogado/a colegiado/a -> juridico_legal + colegiacion_abogacia)
    expect(
      classifySector("Abogado/a Laboralista y Mercantil en Despacho")
    ).toBe("juridico_legal");

    const lawyerReqs = extractRequirements(
      "Buscamos abogado/a colegiado/a ejerciente con Grado en Derecho y Máster de Acceso a la Abogacía."
    );
    expect(lawyerReqs.tags).toContain("colegiacion_abogacia");
    expect(lawyerReqs.tags).not.toContain("colegiacion_sanitaria");
    expect(lawyerReqs.educationLevel).toBe("Grado en Derecho / Abogacía");

    // 6. Supermercados (cajero/a, reponedor/a)
    expect(
      classifySector("Cajero/a y Reponedor/a de Supermercado")
    ).toBe("comercio_retail");

    // 7. Tiendas de ropa (dependiente/a)
    expect(
      classifySector("Dependiente/a de Tienda de Ropa y Moda (Visual Merchandiser)")
    ).toBe("comercio_retail");

    // 8. Clasificación bilingüe para ofertas en España publicadas en inglés
    expect(classifySector("Visual Merchandiser - Store Team Manager")).toBe("comercio_retail");
    expect(classifySector("Accounts Payable Analyst")).toBe("administracion_finanzas");
    expect(classifySector("Legal Counsel & GDPR Compliance")).toBe("juridico_legal");
    expect(classifySector("Analista Microbiología - Medical Devices Testing")).toBe("sanidad_cuidados");
    expect(classifySector("Backend Software Engineer - Cloud Infrastructure")).toBe("tecnologia_digital");
  });

  it("impide que ofertas sin correo explícito o con enlaces a portales/PDFs entren como email_directo o en la cola automática", async () => {
    const source: JobSourceConfig = {
      id: "bolsa-gratuita",
      company: "Bolsa Gratuita España",
      adapter: "generic-feed",
      enabled: true,
      board: "local"
    };

    // Caso A: sin email explícito aunque la fuente marque equivocadamente email_directo -> portal_externo
    const noEmailOffer = normalizeRawOffer(
      {
        externalId: "sin-email-1",
        title: "Dependiente/a de Tienda de Ropa",
        locationsRaw: ["Madrid, 28001"],
        descriptionText: "Inscripción a través de nuestra web de empleo. Manejo de TPV.",
        applicationChannel: "email_directo",
        applyUrl: "https://bolsa-ropa.es/ofertas/1"
      },
      source,
      { nowIso: "2026-12-27T12:00:00Z" }
    );
    expect(noEmailOffer).toBeDefined();
    expect(noEmailOffer?.application.channel).toBe("portal_externo");
    expect(noEmailOffer?.application.email).toBeUndefined();

    // Caso B: enlace a PDF de bases/convocatoria -> siempre portal_externo, nunca email_directo
    const pdfOffer = normalizeRawOffer(
      {
        externalId: "convocatoria-pdf-2",
        title: "Profesor/a de ESO - Colegio Concertado",
        locationsRaw: ["Madrid, 28001"],
        descriptionText:
          "Consultar bases completas en el PDF adjunto. Dudas administrativas: info@colegio-real.es.",
        applicationChannel: "email_directo",
        applyUrl: "https://colegio-real.es/convocatorias/plaza-eso-2026.pdf"
      },
      source,
      { nowIso: "2026-12-27T12:00:00Z" }
    );
    expect(pdfOffer).toBeDefined();
    expect(pdfOffer?.application.channel).toBe("portal_externo");
    expect(pdfOffer?.application.email).toBeUndefined();

    // Caso C: enlace a portal ATS con email pasivo en la descripción (sin pedir enviar CV por correo) -> ats_web
    const portalWithPassiveEmail = normalizeRawOffer(
      {
        externalId: "portal-ats-3",
        title: "Controller Financiero (ADE)",
        locationsRaw: ["Madrid, 28001"],
        descriptionText:
          "Inscribirse a través del portal de empleo. Contacto general de oficina: recepcion@consultora-real.es.",
        applicationChannel: "ats_web",
        applyUrl: "https://consultora-real.es/careers/controller-3"
      },
      source,
      { nowIso: "2026-12-27T12:00:00Z" }
    );
    expect(portalWithPassiveEmail).toBeDefined();
    expect(portalWithPassiveEmail?.application.channel).toBe("ats_web");
    expect(portalWithPassiveEmail?.application.email).toBeUndefined();

    // Caso D: oferta con instrucción explícita de enviar CV a correo real -> sí es email_directo
    const explicitEmailOffer = normalizeRawOffer(
      {
        externalId: "farmacia-email-4",
        title: "Farmacéutico/a Adjunto/a Colegiado/a",
        locationsRaw: ["Madrid, 28001"],
        descriptionText:
          "Oficina de farmacia en Madrid busca farmacéutico/a colegiado/a. Interesados enviar CV a seleccion@farmacia-centro.es.",
        applicationChannel: "portal_externo",
        applyUrl: "https://cof-bolsa.es/oferta/4"
      },
      source,
      { nowIso: "2026-12-27T12:00:00Z" }
    );
    expect(explicitEmailOffer).toBeDefined();
    expect(explicitEmailOffer?.application.channel).toBe("email_directo");
    expect(explicitEmailOffer?.application.email).toBe("seleccion@farmacia-centro.es");

    // Verificación E2E con el planificador autónomo: solo las ofertas sin PDF/portal entran en envío automático
    const dir = createTempDir();
    const pdfCv = join(dir, "cv-test.pdf");
    writeFileSync(pdfCv, "%PDF-1.7\n% CV\n%%EOF\n");
    const cv = registerValidatedCv({
      sourceFilePath: pdfCv,
      fullName: "Marta Vidal",
      profileId: "default",
      privateDir: dir
    });

    const profile: CandidateProfile = {
      id: "default",
      active: true,
      fullName: "Marta Vidal",
      replyToEmail: "marta.vidal@candidata.es",
      location: { municipalityOrPostalCode: "Madrid", maxRadiusKm: 30 },
      education: ["Grado en Farmacia"],
      experienceSummary: "3 años en oficina de farmacia.",
      experienceYears: 3,
      requirements: ["colegiacion_sanitaria"],
      languages: [],
      targetSectors: [],
      targetRoles: [],
      workSchedules: [],
      contractTypes: [],
      workplaceModes: [],
      exclusions: { blockedCompanies: [], blockedDomains: [], noOwnVehicle: false, excludedTags: [] },
      cv,
      sendingPolicy: {
        mode: "autonomous",
        paused: false,
        maxPerDay: 10,
        maxPerHour: 10,
        cooldownDaysPerRecipient: 30
      },
      updatedAt: "2026-12-27T12:00:00Z"
    };

    const index: JobIndex = {
      schemaVersion: 1,
      generatedAt: "2026-12-27T12:00:00Z",
      totalOffers: 4,
      sourcesSummary: [{ sourceId: "bolsa-gratuita", adapter: "generic-feed", status: "ok", offerCount: 4 }],
      offers: [noEmailOffer!, pdfOffer!, portalWithPassiveEmail!, explicitEmailOffer!]
    };

    const transport = new InMemoryTransport();
    const report = await runAutonomousJobCycle({
      profile,
      index,
      privateDir: dir,
      transport,
      mxResolver: async () => [{ exchange: "mx.farmacia-centro.es", priority: 10 }]
    });

    // Solo debe haberse enviado la oferta de farmacia con email explícito; las otras 3 quedan en assistedPortals
    expect(report.sentCount).toBe(1);
    expect(transport.sentMessages).toHaveLength(1);
    expect(transport.sentMessages[0]?.to).toBe("seleccion@farmacia-centro.es");
    expect(report.assistedPortals).toHaveLength(3);
  });
});
