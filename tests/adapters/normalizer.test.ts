import { describe, expect, it } from "vitest";
import type { JobSourceConfig } from "../../src/adapters/types.js";
import {
  classifyContractType,
  classifySchedule,
  classifySector,
  extractPublishedSalary,
  extractRequirements
} from "../../src/normalizer/classifier.js";
import { normalizeRawOffer } from "../../src/normalizer/normalize-offer.js";
import { extractFirstEmail } from "../../src/normalizer/text.js";

describe("Normalizador y clasificador de empleo generalista español", () => {
  it("clasifica correctamente sectores, jornadas, contratos y requisitos no-tech", () => {
    expect(classifySector("Cajero/a Reponedor/a Supermercado")).toBe("comercio_retail");
    expect(classifySector("Profesor/a de Lengua ESO")).toBe("educacion_formacion");
    expect(classifySector("Técnico/a ADE Contabilidad")).toBe("administracion_finanzas");
    expect(classifySector("Mozo/a de Almacén Carretillero/a")).toBe("logistica_transporte");

    expect(classifySchedule("Jornada de fines de semana (20 horas semanales)")).toEqual({
      schedule: "fines_de_semana",
      weeklyHours: 20
    });
    expect(classifySchedule("Contrato a turnos rotativos 40h")).toEqual({
      schedule: "turnos",
      weeklyHours: 40
    });

    expect(classifyContractType("Contrato fijo discontinuo de temporada")).toBe("fijo_discontinuo");
    expect(classifyContractType("Sustitución por baja maternal")).toBe("sustitucion");

    const reqs = extractRequirements(
      "Imprescindible carnet B, vehículo propio, carnet de manipulador de alimentos, inglés B2 y 2 años de experiencia."
    );
    expect(reqs.tags).toEqual(
      expect.arrayContaining(["carnet_b", "vehiculo_propio", "manipulador_alimentos", "idiomas"])
    );
    expect(reqs.languages).toEqual([{ language: "inglés", level: "B2" }]);
    expect(reqs.minExperienceYears).toBe(2);
  });

  it("extrae rangos salariales anuales y mensuales en formato español", () => {
    const annual = extractPublishedSalary("Ofrecemos 26.000 € - 30.000 € bruto/año según valía.");
    expect(annual?.minAnnualGrossEur).toBe(26000);
    expect(annual?.maxAnnualGrossEur).toBe(30000);

    const monthly = extractPublishedSalary("Remuneración fija de 1.500 €/mes brutos.");
    expect(monthly?.minAnnualGrossEur).toBe(18000);
    expect(monthly?.period).toBe("mensual");
  });

  it("enriquece automáticamente una oferta sin sueldo con su Convenio Colectivo BOE y coordenadas", () => {
    const source: JobSourceConfig = {
      id: "colegio-test",
      company: "Colegio San Marcos",
      adapter: "generic-feed",
      enabled: true,
      board: "local"
    };

    const offer = normalizeRawOffer(
      {
        externalId: "prof-1",
        title: "Profesor/a de Matemáticas ESO y Bachillerato",
        locationsRaw: ["Bilbao, 48001"],
        descriptionText:
          "Sustitución jornada intensiva. Requisito obligatorio: Máster de Profesorado y certificado de delitos sexuales. Enviar CV a rrhh@colegiosanmarcos.example.es"
      },
      source,
      { nowIso: "2026-12-23T12:00:00Z" }
    );

    expect(offer).toBeDefined();
    expect(offer?.sector).toBe("educacion_formacion");
    expect(offer?.contractType).toBe("sustitucion");
    expect(offer?.schedule).toBe("intensiva");
    expect(offer?.location.municipality).toBe("Bilbao");
    expect(offer?.location.coordinates).toBeDefined();
    expect(offer?.requirements.tags).toEqual(
      expect.arrayContaining(["master_profesorado", "certificado_delitos_sexuales"])
    );
    expect(offer?.application.channel).toBe("email_directo");
    expect(offer?.application.email).toBe("rrhh@colegiosanmarcos.example.es");
    expect(offer?.publishedSalary).toBeUndefined();
    expect(offer?.conventionSalaryRef?.boeReference).toBe("BOE-A-2021-15759");
    expect(offer?.conventionSalaryRef?.annualGrossMinEur).toBe(29120);
  });

  it("enriquece ofertas de logística y sanidad sin sueldo publicado con sus convenios BOE", () => {
    const source: JobSourceConfig = {
      id: "bolsa-general",
      company: "Empresa Demo",
      adapter: "generic-feed",
      enabled: true,
      board: "local"
    };

    const logOffer = normalizeRawOffer(
      {
        externalId: "log-ce-1",
        title: "Conductor/a C+E para Tráiler Nacional",
        locationsRaw: ["Illescas, 45200"],
        descriptionText:
          "Buscamos conductor/a con carnet C+E, CAP en vigor y tacógrafo digital. Contrato indefinido a jornada completa en turnos rotativos.",
        applyUrl: "https://transportesdemo.example.es/ofertas/log-ce-1"
      },
      source,
      { nowIso: "2026-12-23T12:00:00Z" }
    );

    expect(logOffer?.sector).toBe("logistica_transporte");
    expect(logOffer?.requirements.tags).toContain("carnet_c_ce");
    expect(logOffer?.publishedSalary).toBeUndefined();
    expect(logOffer?.conventionSalaryRef).toMatchObject({
      conventionId: "convenio-logistica-transporte",
      boeReference: "BOE-A-2026-15644",
      categoryCode: "LOG-COND-CE",
      annualGrossMinEur: 23400,
      confidence: "alta"
    });

    const sanOffer = normalizeRawOffer(
      {
        externalId: "san-enf-1",
        title: "Enfermero/a de Planta y Consultas Externas",
        locationsRaw: ["Alicante, 03001"],
        descriptionText:
          "Clínica privada precisa Grado en Enfermería con colegiación sanitaria en vigor. Contrato indefinido a turnos rotativos.",
        applyUrl: "https://clinicademo.example.es/ofertas/san-enf-1"
      },
      source,
      { nowIso: "2026-12-23T12:00:00Z" }
    );

    expect(sanOffer?.sector).toBe("sanidad_cuidados");
    expect(sanOffer?.requirements.tags).toContain("colegiacion_sanitaria");
    expect(sanOffer?.publishedSalary).toBeUndefined();
    expect(sanOffer?.conventionSalaryRef).toMatchObject({
      conventionId: "convenio-sanidad-privada",
      boeReference: "BOE-A-2023-13742",
      categoryCode: "SAN-ENF",
      annualGrossMinEur: 21952,
      confidence: "alta"
    });
  });

  it("clasifica todos los sectores nuevos, detecta certificaciones y filtra correos noreply/RGPD al extraer email de candidatura", () => {
    expect(classifySector("Vigilante de Seguridad Centro Comercial")).toBe("limpieza_seguridad");
    expect(classifySector("Limpiador/a de Edificios y Oficinas")).toBe("limpieza_seguridad");
    expect(classifySector("Tractorista con experiencia en viñedo")).toBe("agroalimentario");
    expect(classifySector("Asesor/a Inmobiliario y Comercial B2B")).toBe("comercial_ventas");
    expect(classifySector("Oficial de 1ª Electricista y Climatización")).toBe("construccion_oficios");

    const reqs = extractRequirements(
      "Necesario TIP en vigor, TPC, carnet de fitosanitarios, carnet ADR cisternas y carnet D con CAP viajeros."
    );
    expect(reqs.tags).toEqual(
      expect.arrayContaining([
        "tip_seguridad",
        "tpc_construccion",
        "carnet_fitosanitarios",
        "carnet_adr",
        "carnet_autobus_d"
      ])
    );

    // Debe ignorar noreply/dpo/lopd y elegir el correo real de selección
    const extracted = extractFirstEmail(
      "Aviso legal: consulta RGPD en dpo@empresa.es o noreply@portal.es. Para inscribirte envía tu CV a seleccion@empresa.es."
    );
    expect(extracted).toBe("seleccion@empresa.es");
    expect(extractFirstEmail("No responder a noreply@empresa.es ni a privacidad@empresa.es")).toBeUndefined();

    // Una oferta de portal con instrucción explícita de enviar CV a un email real se marca como email_directo
    const source: JobSourceConfig = {
      id: "bolsa-local",
      company: "Reformas Sur",
      adapter: "generic-feed",
      enabled: true,
      board: "local"
    };
    const emailOffer = normalizeRawOffer(
      {
        externalId: "elec-1",
        title: "Electricista Oficial de 1ª",
        locationsRaw: ["Córdoba, 14001"],
        descriptionText:
          "Protección de datos: lopd@reformassur.example.es. Interesados enviar CV a rrhh@reformassur.example.es indicando experiencia.",
        applicationChannel: "portal_externo",
        applyUrl: "https://bolsa.example.es/oferta/elec-1"
      },
      source,
      { nowIso: "2026-12-23T12:00:00Z" }
    );

    expect(emailOffer?.application.channel).toBe("email_directo");
    expect(emailOffer?.application.email).toBe("rrhh@reformassur.example.es");
    expect(emailOffer?.conventionSalaryRef?.categoryCode).toBe("CONS-OF1");
  });
});
