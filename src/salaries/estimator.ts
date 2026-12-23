import type { ConventionSalaryRef } from "../domain/job-offer.js";
import type { Sector } from "../domain/taxonomy.js";
import { normalizeGeoText } from "../geo/resolver.js";
import { getDefaultConventionRepository, type ConventionRepository } from "./repository.js";
import type { AgreementCategory, CollectiveAgreement } from "./schema.js";

export interface SalaryEstimationInput {
  title: string;
  sector: Sector;
  category?: string;
  province?: string;
  keywords?: readonly string[];
}

function normalizeInclusiveSpanish(text: string): string {
  const cleaned = text
    .replace(/([a-záéíóúüñ]+)\s*\/\s*(?:a|as|os|ra|ras)\b/gi, "$1")
    .replace(/([a-záéíóúüñ]+)\s*\((?:a|as|os)\)/gi, "$1")
    .replace(/([a-záéíóúüñ]+)@/gi, "$1o");
  return normalizeGeoText(cleaned);
}

function scoreCategoryMatch(
  category: AgreementCategory,
  titleNorm: string,
  extraNorm: string
): number {
  let score = 0;

  for (const alias of category.aliases) {
    const aliasNorm = normalizeInclusiveSpanish(alias);
    if (aliasNorm && titleNorm.includes(aliasNorm)) {
      score += 10;
    } else if (aliasNorm && extraNorm.includes(aliasNorm)) {
      score += 5;
    }
  }

  for (const kw of category.keywords) {
    const kwNorm = normalizeInclusiveSpanish(kw);
    if (kwNorm && titleNorm.includes(kwNorm)) {
      score += 4;
    } else if (kwNorm && extraNorm.includes(kwNorm)) {
      score += 2;
    }
  }

  return score;
}

/**
 * Estima una referencia salarial mínima según Convenio Colectivo (BOE)
 * cuando la oferta no publica salario explícito.
 */
export function estimateSalaryFromConvention(
  input: SalaryEstimationInput,
  repo: ConventionRepository = getDefaultConventionRepository()
): ConventionSalaryRef | undefined {
  const candidates = repo.lookup({
    sector: input.sector,
    province: input.province
  });

  if (candidates.length === 0) {
    return undefined;
  }

  const titleNorm = normalizeInclusiveSpanish(input.title);
  const extraNorm = normalizeInclusiveSpanish(
    [input.category ?? "", ...(input.keywords ?? [])].join(" ")
  );

  let best:
    | { agreement: CollectiveAgreement; category: AgreementCategory; score: number }
    | undefined;

  for (const { agreement, matchedCategories } of candidates) {
    // Prioridad ligera a convenios provinciales/autonómicos específicos frente al estatal
    const scopeBonus = agreement.scope === "provincial" ? 3 : agreement.scope === "autonomico" ? 2 : 0;

    for (const category of matchedCategories) {
      const score = scoreCategoryMatch(category, titleNorm, extraNorm) + scopeBonus;
      if (!best || score > best.score) {
        best = { agreement, category, score };
      }
    }
  }

  if (!best) {
    return undefined;
  }

  // Si no hubo coincidencia léxica concreta, usamos la categoría base mínima del sector con confianza baja
  const selectedCategory =
    best.score <= 3
      ? [...best.agreement.categories].sort((a, b) => a.annualGrossMinEur - b.annualGrossMinEur)[0]!
      : best.category;

  const confidence: ConventionSalaryRef["confidence"] =
    best.score >= 10 ? "alta" : best.score >= 4 ? "media" : "baja";

  return {
    conventionId: best.agreement.id,
    conventionName: best.agreement.name,
    boeReference: best.agreement.boeReference,
    categoryCode: selectedCategory.code,
    categoryName: selectedCategory.name,
    annualGrossMinEur: selectedCategory.annualGrossMinEur,
    monthlyGrossMinEur: selectedCategory.monthlyGrossMinEur,
    paymentsPerYear: best.agreement.paymentsPerYear,
    scope: best.agreement.scope,
    year: best.agreement.year,
    confidence
  };
}
