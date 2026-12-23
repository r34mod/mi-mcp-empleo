import { describe, expect, it } from "vitest";
import { JobOfferSchema } from "../../src/domain/job-offer.js";

describe("JobOfferSchema", () => {
  it("valida una oferta generalista completa con requisitos no-tech y convenio", () => {
    const parsed = JobOfferSchema.parse({
      id: "talentclue:supermercado-ejemplo:98765",
      fingerprint: "a1b2c3d4e5f6",
      source: {
        adapter: "talentclue",
        boardId: "supermercado-ejemplo",
        externalId: "98765"
      },
      title: "Cajero/a - Reponedor/a de Supermercado",
      company: "Supermercados Ejemplo S.A.",
      sector: "comercio_retail",
      location: {
        postalCode: "28901",
        municipality: "Getafe",
        province: "Madrid",
        provinceCode: "28",
        autonomousCommunity: "Comunidad de Madrid",
        coordinates: { lat: 40.3083, lon: -3.7327 }
      },
      workplaceMode: "presencial",
      schedule: "turnos",
      weeklyHours: 40,
      contractType: "indefinido",
      requirements: {
        tags: ["manipulador_alimentos", "tpv_caja", "disponibilidad_turnos"],
        languages: [{ language: "español", level: "nativo" }],
        minExperienceYears: 1,
        educationLevel: "ESO",
        summary: ["Experiencia previa en caja y reposición"]
      },
      conventionSalaryRef: {
        conventionId: "convenio-comercio-grandes-almacenes",
        conventionName: "Convenio Colectivo del Sector de Grandes Almacenes",
        boeReference: "BOE-A-2023-13704",
        categoryCode: "COM-BASE",
        categoryName: "Personal Base",
        annualGrossMinEur: 17120,
        monthlyGrossMinEur: 1070,
        paymentsPerYear: 16,
        scope: "estatal",
        year: 2025,
        confidence: "alta"
      },
      application: {
        channel: "ats_web",
        url: "https://ejemplo.talentclue.com/es/job/98765"
      },
      firstSeenAt: "2026-12-23T10:00:00Z",
      lastSeenAt: "2026-12-23T10:00:00Z"
    });

    expect(parsed.schedule).toBe("turnos");
    expect(parsed.contractType).toBe("indefinido");
    expect(parsed.requirements.tags).toContain("manipulador_alimentos");
  });

  it("permite canal email_directo sin URL si proporciona correo válido", () => {
    const parsed = JobOfferSchema.parse({
      id: "generic-feed:colegio-san-jose:42",
      fingerprint: "f0e1d2c3b4a5",
      source: {
        adapter: "generic-feed",
        boardId: "colegio-san-jose",
        externalId: "42"
      },
      title: "Profesor/a de Matemáticas ESO y Bachillerato",
      company: "Colegio Concertado San José",
      sector: "educacion_formacion",
      location: {
        postalCode: "41001",
        municipality: "Sevilla",
        province: "Sevilla"
      },
      contractType: "sustitucion",
      schedule: "intensiva",
      requirements: {
        tags: ["master_profesorado", "certificado_delitos_sexuales"],
        languages: [{ language: "inglés", level: "B2" }],
        summary: ["Máster de Formación del Profesorado obligatorio"]
      },
      application: {
        channel: "email_directo",
        email: "rrhh@colegiosanjose.example.es"
      },
      firstSeenAt: "2026-12-23T10:00:00Z",
      lastSeenAt: "2026-12-23T10:00:00Z"
    });

    expect(parsed.application.channel).toBe("email_directo");
    expect(parsed.application.email).toBe("rrhh@colegiosanjose.example.es");
  });

  it("rechaza códigos postales inválidos o ats_web sin URL", () => {
    const result = JobOfferSchema.safeParse({
      id: "workday:empresa:1",
      fingerprint: "12345678",
      source: { adapter: "workday", boardId: "empresa", externalId: "1" },
      title: "Administrativo",
      company: "Empresa",
      sector: "administracion_finanzas",
      location: { postalCode: "2801", municipality: "Madrid", province: "Madrid" },
      application: { channel: "ats_web" },
      firstSeenAt: "2026-12-23T10:00:00Z",
      lastSeenAt: "2026-12-23T10:00:00Z"
    });

    expect(result.success).toBe(false);
  });
});
