import { z } from "zod";
import { SECTORS } from "../../domain/taxonomy.js";
import { getDefaultConventionRepository, type ConventionRepository } from "../../salaries/repository.js";

export const SalaryConventionLookupInputSchema = z.object({
  sector: z
    .enum(SECTORS)
    .optional()
    .describe(
      "Sector del convenio: comercio_retail, hosteleria_turismo, administracion_finanzas, educacion_formacion, logistica_transporte, sanidad_cuidados, industria_mantenimiento, atencion_cliente, construccion_oficios, tecnologia_digital, limpieza_seguridad, comercial_ventas o agroalimentario."
    ),
  query: z
    .string()
    .optional()
    .describe(
      "Puesto o término a consultar (p. ej. 'cajero', 'cocinero', 'profesor ESO', 'carretillero', 'enfermero', 'electricista', 'vigilante', 'teleoperador', 'tractorista', 'desarrollador')."
    ),
  category: z
    .string()
    .optional()
    .describe("Código o nombre de categoría profesional (p. ej. 'COM-BASE', 'EDU-ESO-BACH')."),
  province: z
    .string()
    .optional()
    .describe("Provincia de referencia para filtrar convenios provinciales cuando existan.")
});

export type SalaryConventionLookupInput = z.infer<typeof SalaryConventionLookupInputSchema>;

export function executeSalaryConventionLookup(
  rawInput: SalaryConventionLookupInput,
  repo: ConventionRepository = getDefaultConventionRepository()
) {
  const input = SalaryConventionLookupInputSchema.parse(rawInput);
  const matches = repo.lookup({
    sector: input.sector,
    query: input.query,
    category: input.category,
    province: input.province
  });

  return {
    totalAgreementsMatched: matches.length,
    disclaimer:
      "Cifras orientativas de salario mínimo base según tablas de Convenio Colectivo (BOE) para jornada completa. No incluyen pluses provinciales, antigüedad, nocturnidad, festivos ni mejoras voluntarias.",
    agreements: matches.map(({ agreement, matchedCategories }) => ({
      id: agreement.id,
      name: agreement.name,
      sector: agreement.sector,
      scope: agreement.scope,
      boeReference: agreement.boeReference,
      boeUrl: agreement.boeUrl ?? null,
      year: agreement.year,
      annualHours: agreement.annualHours ?? null,
      paymentsPerYear: agreement.paymentsPerYear,
      notes: agreement.notes,
      categories: matchedCategories.map((cat) => ({
        code: cat.code,
        name: cat.name,
        group: cat.group,
        annualGrossMinEur: cat.annualGrossMinEur,
        monthlyGrossMinEur: cat.monthlyGrossMinEur
      }))
    }))
  };
}
