import { describe, expect, it } from "vitest";
import { estimateSalaryFromConvention } from "../../src/salaries/estimator.js";
import { getDefaultConventionRepository } from "../../src/salaries/repository.js";

describe("Módulo de Convenios Colectivos (BOE)", () => {
  const repo = getDefaultConventionRepository();

  it("carga y valida los 4 convenios colectivos base desde JSON", () => {
    const all = repo.getAll();
    expect(all.length).toBeGreaterThanOrEqual(4);
    const ids = all.map((c) => c.id);
    expect(ids).toContain("convenio-comercio-grandes-almacenes");
    expect(ids).toContain("convenio-hosteleria-aleh");
    expect(ids).toContain("convenio-oficinas-despachos-ref");
    expect(ids).toContain("convenio-ensenanza-concertada-vii");
  });

  it("consulta categorías por sector y texto libre", () => {
    const matches = repo.lookup({ sector: "hosteleria_turismo", query: "cocinero" });
    expect(matches).toHaveLength(1);
    expect(matches[0]?.matchedCategories.some((c) => c.code === "HOST-COC")).toBe(true);
  });

  it("estima salario de convenio con confianza alta para títulos con lenguaje inclusivo", () => {
    const refCajera = estimateSalaryFromConvention({
      title: "Cajero/a de supermercado (jornada parcial)",
      sector: "comercio_retail"
    });
    expect(refCajera?.boeReference).toBe("BOE-A-2023-13704");
    expect(refCajera?.categoryCode).toBe("COM-BASE");
    expect(refCajera?.confidence).toBe("alta");

    const refProfe = estimateSalaryFromConvention({
      title: "Profesor/a de ESO y Bachillerato - Física y Química",
      sector: "educacion_formacion"
    });
    expect(refProfe?.boeReference).toBe("BOE-A-2021-15759");
    expect(refProfe?.categoryCode).toBe("EDU-ESO-BACH");
    expect(refProfe?.annualGrossMinEur).toBe(29120);
    expect(refProfe?.confidence).toBe("alta");
  });

  it("estima técnico ADE bajo Oficinas y Despachos", () => {
    const refAde = estimateSalaryFromConvention({
      title: "Técnico/a ADE - Contabilidad y Fiscalidad",
      sector: "administracion_finanzas"
    });
    expect(refAde?.conventionId).toBe("convenio-oficinas-despachos-ref");
    expect(refAde?.categoryCode).toBe("OFI-TEC");
    expect(refAde?.annualGrossMinEur).toBe(24500);
  });

  it("carga y valida convenios de logística y transporte", () => {
    const logisticaTransporte = repo.getById("convenio-logistica-transporte");
    expect(logisticaTransporte).toBeDefined();
    expect(logisticaTransporte?.name).toBe("Convenio Colectivo del Sector de Logística y Transporte");
  });

  it("carga y valida convenios de sanidad privada", () => {
    const sanidadPrivada = repo.getById("convenio-sanidad-privada");
    expect(sanidadPrivada).toBeDefined();
    expect(sanidadPrivada?.name).toBe("Convenio Colectivo del Sector de Sanidad Privada");
  });
});
