import { describe, expect, it } from "vitest";
import { estimateSalaryFromConvention } from "../../src/salaries/estimator.js";
import { getDefaultConventionRepository } from "../../src/salaries/repository.js";

describe("Módulo de Convenios Colectivos (BOE)", () => {
  const repo = getDefaultConventionRepository();

  it("carga y valida los 13 convenios colectivos desde JSON con coherencia salarial y SMI 2025", () => {
    const all = repo.getAll();
    expect(all.length).toBeGreaterThanOrEqual(13);
    const ids = all.map((c) => c.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "convenio-comercio-grandes-almacenes",
        "convenio-hosteleria-aleh",
        "convenio-oficinas-despachos-ref",
        "convenio-ensenanza-concertada-vii",
        "convenio-logistica-transporte",
        "convenio-sanidad-privada",
        "convenio-industria-metal",
        "convenio-contact-center",
        "convenio-construccion-vii",
        "convenio-consultoria-tic-xix",
        "convenio-seguridad-servicios",
        "convenio-comercial-publicidad",
        "convenio-industrias-carnicas-agro"
      ])
    );

    // Todos los convenios deben tener referencias BOE distintas y tablas coherentes sobre el SMI 2025 (16.576 €)
    const boeRefs = new Set(all.map((c) => c.boeReference));
    expect(boeRefs.size).toBe(all.length);

    for (const agreement of all) {
      expect(agreement.boeUrl).toMatch(/^https:\/\/www\.boe\.es\//);
      for (const cat of agreement.categories) {
        expect(cat.annualGrossMinEur).toBeGreaterThanOrEqual(16576);
        expect(cat.annualGrossMinEur).toBe(cat.monthlyGrossMinEur * agreement.paymentsPerYear);
      }
    }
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

  it("estima salarios de logística y transporte diferenciando mozo, carretillero, reparto y C+E", () => {
    const agreement = repo.getById("convenio-logistica-transporte");
    expect(agreement).toBeDefined();
    expect(agreement?.sector).toBe("logistica_transporte");
    expect(agreement?.boeReference).toBe("BOE-A-2026-15644");
    expect(agreement?.paymentsPerYear).toBe(15);

    const lookupCarret = repo.lookup({ sector: "logistica_transporte", query: "carretillero" });
    expect(lookupCarret).toHaveLength(1);
    expect(lookupCarret[0]?.matchedCategories.some((c) => c.code === "LOG-CARRET")).toBe(true);

    const refMozo = estimateSalaryFromConvention({
      title: "Mozo/a de Almacén - Preparador/a de Pedidos (Picking)",
      sector: "logistica_transporte"
    });
    expect(refMozo).toMatchObject({
      conventionId: "convenio-logistica-transporte",
      boeReference: "BOE-A-2026-15644",
      categoryCode: "LOG-MOZO",
      annualGrossMinEur: 19200,
      monthlyGrossMinEur: 1280,
      paymentsPerYear: 15,
      confidence: "alta"
    });

    // Un puesto mixto con carnet de carretillero debe encuadrarse en la categoría especializada
    const refCarret = estimateSalaryFromConvention({
      title: "Mozo/a de Almacén y Carretillero/a",
      sector: "logistica_transporte",
      keywords: ["carnet_carretillero"]
    });
    expect(refCarret?.categoryCode).toBe("LOG-CARRET");
    expect(refCarret?.annualGrossMinEur).toBe(20400);
    expect(refCarret?.confidence).toBe("alta");

    const refRepart = estimateSalaryFromConvention({
      title: "Repartidor/a de Paquetería Última Milla",
      sector: "logistica_transporte"
    });
    expect(refRepart?.categoryCode).toBe("LOG-REPART");
    expect(refRepart?.annualGrossMinEur).toBe(21000);
    expect(refRepart?.confidence).toBe("alta");

    // Un conductor de furgoneta de reparto no debe clasificarse como tráiler C+E
    const refFurgoneta = estimateSalaryFromConvention({
      title: "Conductor/a de Furgoneta de Reparto",
      sector: "logistica_transporte"
    });
    expect(refFurgoneta?.categoryCode).toBe("LOG-REPART");

    const refTrailer = estimateSalaryFromConvention({
      title: "Conductor/a C+E - Rutas Nacionales Tráiler",
      sector: "logistica_transporte",
      keywords: ["carnet_c_ce"]
    });
    expect(refTrailer?.categoryCode).toBe("LOG-COND-CE");
    expect(refTrailer?.annualGrossMinEur).toBe(23400);
    expect(refTrailer?.confidence).toBe("alta");

    const refEncargado = estimateSalaryFromConvention({
      title: "Encargado/a de Almacén y Jefe/a de Tráfico",
      sector: "logistica_transporte"
    });
    expect(refEncargado?.categoryCode).toBe("LOG-ENCARG");
    expect(refEncargado?.annualGrossMinEur).toBe(25200);
    expect(refEncargado?.confidence).toBe("alta");
  });

  it("estima salarios de sanidad privada y cuidados respetando la jerarquía profesional real", () => {
    const agreement = repo.getById("convenio-sanidad-privada");
    expect(agreement).toBeDefined();
    expect(agreement?.sector).toBe("sanidad_cuidados");
    expect(agreement?.boeReference).toBe("BOE-A-2023-13742");
    expect(agreement?.paymentsPerYear).toBe(14);

    const lookupEnf = repo.lookup({ sector: "sanidad_cuidados", query: "enfermero" });
    expect(lookupEnf).toHaveLength(1);
    expect(lookupEnf[0]?.matchedCategories.some((c) => c.code === "SAN-ENF")).toBe(true);

    const refRecep = estimateSalaryFromConvention({
      title: "Recepcionista de Clínica Dental",
      sector: "sanidad_cuidados"
    });
    expect(refRecep).toMatchObject({
      conventionId: "convenio-sanidad-privada",
      boeReference: "BOE-A-2023-13742",
      categoryCode: "SAN-REC",
      annualGrossMinEur: 16576,
      monthlyGrossMinEur: 1184,
      paymentsPerYear: 14,
      confidence: "alta"
    });

    // Auxiliar de enfermería TCAE no debe confundirse con Enfermero/a titulado
    const refTcae = estimateSalaryFromConvention({
      title: "Auxiliar de Enfermería (TCAE) / Gerocultor/a",
      sector: "sanidad_cuidados"
    });
    expect(refTcae?.categoryCode).toBe("SAN-AUX");
    expect(refTcae?.annualGrossMinEur).toBe(17500);
    expect(refTcae?.confidence).toBe("alta");

    const refFisio = estimateSalaryFromConvention({
      title: "Fisioterapeuta - Clínica de Rehabilitación",
      sector: "sanidad_cuidados"
    });
    expect(refFisio?.categoryCode).toBe("SAN-FIS");
    expect(refFisio?.annualGrossMinEur).toBe(20384);
    expect(refFisio?.confidence).toBe("alta");

    const refEnf = estimateSalaryFromConvention({
      title: "Enfermero/a de Planta y Consultas Externas",
      sector: "sanidad_cuidados",
      keywords: ["colegiacion_sanitaria"]
    });
    expect(refEnf?.categoryCode).toBe("SAN-ENF");
    expect(refEnf?.annualGrossMinEur).toBe(21952);
    expect(refEnf?.confidence).toBe("alta");

    const refMed = estimateSalaryFromConvention({
      title: "Médico/a General para Clínica Privada",
      sector: "sanidad_cuidados"
    });
    expect(refMed?.categoryCode).toBe("SAN-MED");
    expect(refMed?.annualGrossMinEur).toBe(26040);
    expect(refMed?.confidence).toBe("alta");

    // Jerarquía salarial realista: Médico > Enfermero > Fisioterapeuta > TCAE > Recepcionista
    expect(refMed!.annualGrossMinEur).toBeGreaterThan(refEnf!.annualGrossMinEur);
    expect(refEnf!.annualGrossMinEur).toBeGreaterThan(refFisio!.annualGrossMinEur);
    expect(refFisio!.annualGrossMinEur).toBeGreaterThan(refTcae!.annualGrossMinEur);
    expect(refTcae!.annualGrossMinEur).toBeGreaterThan(refRecep!.annualGrossMinEur);

    // Título genérico sin categoría exacta cae al mínimo base con confianza baja
    const refFallback = estimateSalaryFromConvention({
      title: "Personal de apoyo en centro sanitario",
      sector: "sanidad_cuidados"
    });
    expect(refFallback?.categoryCode).toBe("SAN-REC");
    expect(refFallback?.confidence).toBe("baja");
  });

  it("estima salarios reales para industria, contact center, construcción, TIC, seguridad, comercial y agroalimentario", () => {
    const refMetal = estimateSalaryFromConvention({
      title: "Oficial 1ª Electromecánico/a y Soldador/a TIG",
      sector: "industria_mantenimiento"
    });
    expect(refMetal).toMatchObject({
      boeReference: "BOE-A-2022-479",
      categoryCode: "IND-OF1",
      annualGrossMinEur: 24500,
      confidence: "alta"
    });

    const refContact = estimateSalaryFromConvention({
      title: "Gestor/a Telefónico/a de Retención y Soporte",
      sector: "atencion_cliente"
    });
    expect(refContact).toMatchObject({
      boeReference: "BOE-A-2025-8781",
      categoryCode: "CC-GEST",
      annualGrossMinEur: 17458,
      confidence: "alta"
    });

    const refCons = estimateSalaryFromConvention({
      title: "Oficial de 1ª Electricista y Climatización",
      sector: "construccion_oficios",
      keywords: ["tpc_construccion"]
    });
    expect(refCons).toMatchObject({
      boeReference: "BOE-A-2025-25234",
      categoryCode: "CONS-OF1",
      annualGrossMinEur: 24360,
      confidence: "alta"
    });

    const refTic = estimateSalaryFromConvention({
      title: "Desarrollador/a Fullstack TypeScript / Node.js",
      sector: "tecnologia_digital"
    });
    expect(refTic).toMatchObject({
      boeReference: "BOE-A-2025-7766",
      categoryCode: "TIC-DEV",
      annualGrossMinEur: 25802,
      confidence: "alta"
    });

    const refSeg = estimateSalaryFromConvention({
      title: "Vigilante de Seguridad con TIP en vigor",
      sector: "limpieza_seguridad",
      keywords: ["tip_seguridad"]
    });
    expect(refSeg).toMatchObject({
      boeReference: "BOE-A-2022-21175",
      categoryCode: "SEG-VIG",
      annualGrossMinEur: 19500,
      paymentsPerYear: 15,
      confidence: "alta"
    });

    const refLimp = estimateSalaryFromConvention({
      title: "Limpiador/a de Oficinas y Comunidades",
      sector: "limpieza_seguridad"
    });
    expect(refLimp?.categoryCode).toBe("SEG-AUX");
    expect(refLimp?.annualGrossMinEur).toBe(16800);

    const refComercial = estimateSalaryFromConvention({
      title: "Comercial / Asesor/a Inmobiliario",
      sector: "comercial_ventas"
    });
    expect(refComercial).toMatchObject({
      boeReference: "BOE-A-2026-9501",
      categoryCode: "VNT-COM",
      annualGrossMinEur: 19600,
      confidence: "alta"
    });

    const refAgro = estimateSalaryFromConvention({
      title: "Tractorista y Operario/a Agrícola de Finca",
      sector: "agroalimentario",
      keywords: ["carnet_fitosanitarios"]
    });
    expect(refAgro).toMatchObject({
      boeReference: "BOE-A-2026-3593",
      categoryCode: "AGRO-OF2",
      annualGrossMinEur: 21084,
      confidence: "alta"
    });
  });
});
