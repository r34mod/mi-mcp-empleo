import { z } from "zod";
import type { JobIndex } from "../../domain/job-offer.js";
import { getDefaultConventionRepository, type ConventionRepository } from "../../salaries/repository.js";

export const GetJobDetailsInputSchema = z.object({
  id: z.string().min(3).describe("ID exacto de la oferta devuelto por find_jobs.")
});

export type GetJobDetailsInput = z.infer<typeof GetJobDetailsInputSchema>;

export function executeGetJobDetails(
  index: JobIndex,
  rawInput: GetJobDetailsInput,
  conventionRepo: ConventionRepository = getDefaultConventionRepository()
) {
  const { id } = GetJobDetailsInputSchema.parse(rawInput);
  const offer = index.offers.find((item) => item.id === id);

  if (!offer) {
    return {
      found: false as const,
      id,
      message: `No se encontró ninguna oferta con ID "${id}" en el índice actual (generado el ${index.generatedAt}).`
    };
  }

  const fullConvention = offer.conventionSalaryRef
    ? conventionRepo.getById(offer.conventionSalaryRef.conventionId)
    : undefined;

  return {
    found: true as const,
    indexGeneratedAt: index.generatedAt,
    offer,
    conventionContext: fullConvention
      ? {
          boeReference: fullConvention.boeReference,
          boeUrl: fullConvention.boeUrl ?? null,
          annualHours: fullConvention.annualHours ?? null,
          paymentsPerYear: fullConvention.paymentsPerYear,
          notes: fullConvention.notes
        }
      : null
  };
}
