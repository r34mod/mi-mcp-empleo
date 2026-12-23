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
});
