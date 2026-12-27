import type { JobIndex, JobOffer, LanguageRequirement } from "../domain/job-offer.js";
import type { NonTechRequirement } from "../domain/taxonomy.js";
import { haversineDistanceKm, isWithinRadiusKm } from "../geo/distance.js";
import { getDefaultGeoResolver, type SpanishGeoResolver } from "../geo/resolver.js";
import { normalizeSpanishText } from "../normalizer/text.js";
import type { CandidateProfile } from "../profile/schema.js";
import { estimateSalaryFromConvention } from "../salaries/estimator.js";
import type { ConventionRepository } from "../salaries/repository.js";

const CEFR_RANK: Record<NonNullable<LanguageRequirement["level"]>, number> = {
  valorado: 0,
  A1: 1,
  A2: 2,
  B1: 3,
  B2: 4,
  C1: 5,
  C2: 6,
  nativo: 7
};

export type DiscardReasonCode =
  | "already_applied"
  | "blocked_company_or_domain"
  | "no_own_vehicle"
  | "excluded_requirement"
  | "non_direct_email"
  | "out_of_radius"
  | "missing_coordinates"
  | "below_min_salary"
  | "sector_mismatch"
  | "below_min_score";

export interface DiscardedOfferResult {
  offerId: string;
  fingerprint: string;
  title: string;
  company: string;
  reasonCode: DiscardReasonCode;
  reason: string;
}

export interface MatchSalaryContext {
  source: "publicado" | "convenio_boe" | "desconocido";
  annualGrossMinEur?: number;
  annualGrossMaxEur?: number;
  meetsExpectation: boolean | null;
  boeReference?: string;
  categoryName?: string;
  summary: string;
}

export interface JobMatchResult {
  offer: JobOffer;
  score: number;
  distanceKm?: number;
  salaryContext: MatchSalaryContext;
  effectiveAnnualSalaryEur?: number;
  salarySource: "publicado" | "convenio_boe" | "desconocido";
  canAutoEmail: boolean;
  matchedRequirements: string[];
  missingRequirements: string[];
  reasons: string[];
}

export interface MatchEvaluationReport {
  matches: JobMatchResult[];
  discarded: DiscardedOfferResult[];
}

export interface MatchJobsOptions {
  geoResolver?: SpanishGeoResolver;
  conventionRepository?: ConventionRepository;
  onlyDirectEmail?: boolean;
  /** Alias retrocompatible de onlyDirectEmail */
  onlyEmailDirect?: boolean;
  excludeFingerprints?: Iterable<string>;
  minScore?: number;
  limit?: number;
}

function resolveSalaryContext(
  offer: JobOffer,
  minAnnualGrossEur?: number,
  conventionRepo?: ConventionRepository
): MatchSalaryContext {
  if (offer.publishedSalary?.minAnnualGrossEur || offer.publishedSalary?.maxAnnualGrossEur) {
    const min = offer.publishedSalary.minAnnualGrossEur ?? offer.publishedSalary.maxAnnualGrossEur!;
    const max = offer.publishedSalary.maxAnnualGrossEur ?? min;
    const meetsExpectation =
      minAnnualGrossEur !== undefined ? max >= minAnnualGrossEur : null;
    const summary =
      max !== min
        ? `${min.toLocaleString("es-ES")} - ${max.toLocaleString("es-ES")} €/año (salario publicado)`
        : `${min.toLocaleString("es-ES")} €/año (salario publicado)`;

    return {
      source: "publicado",
      annualGrossMinEur: min,
      annualGrossMaxEur: max,
      meetsExpectation,
      summary
    };
  }

  const conventionRef =
    offer.conventionSalaryRef ??
    estimateSalaryFromConvention(
      {
        title: offer.title,
        sector: offer.sector,
        category: offer.category,
        province: offer.location.province,
        keywords: offer.keywords
      },
      conventionRepo
    );

  if (conventionRef) {
    const min = conventionRef.annualGrossMinEur;
    const meetsExpectation =
      minAnnualGrossEur !== undefined ? min >= minAnnualGrossEur : null;

    return {
      source: "convenio_boe",
      annualGrossMinEur: min,
      annualGrossMaxEur: min,
      meetsExpectation,
      boeReference: conventionRef.boeReference,
      categoryName: conventionRef.categoryName,
      summary: `Desde ${min.toLocaleString("es-ES")} €/año mín. convenio BOE (${conventionRef.boeReference}, ${conventionRef.categoryName})`
    };
  }

  return {
    source: "desconocido",
    meetsExpectation: null,
    summary: "Salario no publicado ni estimado por convenio"
  };
}

function hasSufficientLanguage(
  candidateLanguages: readonly LanguageRequirement[],
  required: LanguageRequirement
): boolean {
  const targetLang = normalizeSpanishText(required.language);
  const candidate = candidateLanguages.find(
    (l) => normalizeSpanishText(l.language) === targetLang
  );
  if (!candidate) return false;
  if (!required.level || required.level === "valorado") return true;
  const reqRank = CEFR_RANK[required.level] ?? 0;
  const candRank = candidate.level ? (CEFR_RANK[candidate.level] ?? 0) : 1;
  return candRank >= reqRank;
}

function isExcludedCompanyOrDomain(
  offer: JobOffer,
  exclusions: CandidateProfile["exclusions"]
): { blocked: boolean; detail?: string } {
  const normCompany = normalizeSpanishText(offer.company);
  const normEmail = (offer.application.email ?? "").toLowerCase();
  const domain = normEmail.includes("@") ? (normEmail.split("@")[1] ?? "") : "";

  for (const blocked of exclusions.blockedCompanies) {
    const normBlocked = normalizeSpanishText(blocked);
    if (normBlocked.length >= 2 && normCompany.includes(normBlocked)) {
      return { blocked: true, detail: `empresa bloqueada ("${blocked}")` };
    }
  }

  if (domain) {
    for (const blockedDomain of exclusions.blockedDomains) {
      const clean = blockedDomain.trim().toLowerCase().replace(/^@/, "");
      if (clean.length >= 2 && (domain === clean || domain.endsWith(`.${clean}`))) {
        return { blocked: true, detail: `dominio bloqueado ("${clean}")` };
      }
    }
  }

  return { blocked: false };
}

function toOfferList(offersOrIndex: readonly JobOffer[] | JobIndex): readonly JobOffer[] {
  return Array.isArray(offersOrIndex) ? offersOrIndex : (offersOrIndex as JobIndex).offers;
}

/**
 * Evalúa una lista de ofertas (o un JobIndex) frente a un CandidateProfile,
 * devolviendo tanto las ofertas compatibles puntuadas (0-100) como las descartadas
 * con el motivo explícito de cada descarte.
 */
export function evaluateMatchesForProfile(
  profile: CandidateProfile,
  offersOrIndex: readonly JobOffer[] | JobIndex,
  options: MatchJobsOptions = {}
): MatchEvaluationReport {
  const geo = options.geoResolver ?? getDefaultGeoResolver();
  const minScore = options.minScore ?? 25;
  const limit = options.limit ?? 25;
  const onlyDirectEmail = options.onlyDirectEmail ?? options.onlyEmailDirect ?? false;
  const excludeFingerprints = new Set<string>(options.excludeFingerprints ?? []);

  const origin = geo.resolve({
    rawText: profile.location.municipalityOrPostalCode,
    postalCode: /^\d{5}$/.test(profile.location.municipalityOrPostalCode.trim())
      ? profile.location.municipalityOrPostalCode.trim()
      : undefined,
    municipality: profile.location.municipalityOrPostalCode
  });

  const candidateTags = new Set<NonTechRequirement>(profile.requirements);
  const excludedTags = new Set<NonTechRequirement>(profile.exclusions.excludedTags);
  const targetSectors = new Set(profile.targetSectors);
  const normRoles = profile.targetRoles.map(normalizeSpanishText).filter(Boolean);
  const normEducation = profile.education.map(normalizeSpanishText).filter(Boolean);

  const matches: JobMatchResult[] = [];
  const discarded: DiscardedOfferResult[] = [];

  const discard = (offer: JobOffer, reasonCode: DiscardReasonCode, reason: string) => {
    discarded.push({
      offerId: offer.id,
      fingerprint: offer.fingerprint,
      title: offer.title,
      company: offer.company,
      reasonCode,
      reason
    });
  };

  for (const offer of toOfferList(offersOrIndex)) {
    // 1. Fingerprint ya enviado o descartado
    if (excludeFingerprints.has(offer.fingerprint)) {
      discard(offer, "already_applied", "Oferta ya enviada o descartada previamente.");
      continue;
    }

    // 2. Lista negra de empresas y dominios
    const blacklistCheck = isExcludedCompanyOrDomain(offer, profile.exclusions);
    if (blacklistCheck.blocked) {
      discard(
        offer,
        "blocked_company_or_domain",
        `Descartada por lista negra del perfil: ${blacklistCheck.detail}.`
      );
      continue;
    }

    // 3. Filtro solo email directo
    const canAutoEmail =
      offer.application.channel === "email_directo" && Boolean(offer.application.email);
    if (onlyDirectEmail && !canAutoEmail) {
      discard(
        offer,
        "non_direct_email",
        `La oferta usa canal "${offer.application.channel}" (se solicitó solo email directo).`
      );
      continue;
    }

    // 4. Exclusiones del perfil (vehículo propio y etiquetas excluidas)
    if (profile.exclusions.noOwnVehicle && offer.requirements.tags.includes("vehiculo_propio")) {
      discard(
        offer,
        "no_own_vehicle",
        "La oferta exige vehículo propio y el candidato marcó noOwnVehicle."
      );
      continue;
    }

    const forbiddenTag = offer.requirements.tags.find((tag) => excludedTags.has(tag));
    if (forbiddenTag) {
      discard(
        offer,
        "excluded_requirement",
        `La oferta exige el requisito excluido "${forbiddenTag}".`
      );
      continue;
    }

    // 5. Filtro geográfico por radio en km (ofertas 100% remotas válidas en toda España)
    let distanceKm: number | undefined;
    if (offer.workplaceMode !== "remoto" && origin?.coordinates) {
      if (!offer.location.coordinates) {
        discard(
          offer,
          "missing_coordinates",
          "La oferta presencial no dispone de coordenadas válidas para comprobar el radio."
        );
        continue;
      }
      distanceKm = haversineDistanceKm(origin.coordinates, offer.location.coordinates);
      if (!isWithinRadiusKm(origin.coordinates, offer.location.coordinates, profile.location.maxRadiusKm)) {
        discard(
          offer,
          "out_of_radius",
          `Distancia (${distanceKm} km) superior al radio máximo configurado (${profile.location.maxRadiusKm} km).`
        );
        continue;
      }
    }

    // 6. Contexto salarial (publicado vs convenio BOE) y filtro por mínimo esperado
    const salaryContext = resolveSalaryContext(
      offer,
      profile.minAnnualGrossEur,
      options.conventionRepository
    );
    const effectiveSalary = salaryContext.annualGrossMaxEur ?? salaryContext.annualGrossMinEur;
    if (
      profile.minAnnualGrossEur !== undefined &&
      effectiveSalary !== undefined &&
      effectiveSalary < profile.minAnnualGrossEur
    ) {
      discard(
        offer,
        "below_min_salary",
        `Salario efectivo (${effectiveSalary.toLocaleString("es-ES")} €/año, ${salaryContext.source}) inferior al mínimo deseado (${profile.minAnnualGrossEur.toLocaleString("es-ES")} €/año).`
      );
      continue;
    }

    // --- Scoring ponderado transparente (0 a 100) ---
    let score = 0;
    const reasons: string[] = [];
    const matchedRequirements: string[] = [];
    const missingRequirements: string[] = [];

    // A. Sector (25 pts)
    if (targetSectors.size === 0) {
      score += 15;
    } else if (targetSectors.has(offer.sector)) {
      score += 25;
      reasons.push(`Encaja con tu sector objetivo (${offer.sector})`);
    }

    // B. Puesto / rol y estudios (20 pts)
    const offerText = normalizeSpanishText(
      [offer.title, offer.category ?? "", offer.descriptionSnippet ?? "", ...offer.keywords].join(" ")
    );
    const offerTitleNorm = normalizeSpanishText(offer.title);

    let rolePoints = 0;
    for (const role of normRoles) {
      if (offerTitleNorm.includes(role)) {
        rolePoints = Math.max(rolePoints, 20);
        reasons.push(`El título coincide directamente con tu puesto buscado ("${role}")`);
      } else {
        const tokens = role.split(" ").filter((t) => t.length >= 3);
        const hits = tokens.filter((t) => offerText.includes(t)).length;
        if (tokens.length > 0 && hits === tokens.length) {
          rolePoints = Math.max(rolePoints, 15);
          reasons.push(`Descripción afín al puesto "${role}"`);
        } else if (hits > 0) {
          rolePoints = Math.max(rolePoints, 8);
        }
      }
    }

    if (normRoles.length === 0) {
      rolePoints = 12;
    }

    if (offer.requirements.educationLevel && normEducation.length > 0) {
      const reqEdu = normalizeSpanishText(offer.requirements.educationLevel);
      const eduTokens = reqEdu.split(" ").filter((t) => t.length >= 4);
      const hasEdu = normEducation.some((ed) => eduTokens.some((t) => ed.includes(t)));
      if (hasEdu) {
        rolePoints = Math.min(20, rolePoints + 6);
        reasons.push(`Tus estudios encajan con "${offer.requirements.educationLevel}"`);
      }
    }
    score += rolePoints;

    // Si especificó sectores objetivo y ni el sector ni el rol encajan, descartamos con motivo claro
    if (targetSectors.size > 0 && !targetSectors.has(offer.sector) && rolePoints < 15) {
      discard(
        offer,
        "sector_mismatch",
        `El sector "${offer.sector}" no figura en tus sectores objetivo ni coincide con tus roles buscados.`
      );
      continue;
    }

    // C. Distancia / remoto (15 pts)
    if (offer.workplaceMode === "remoto") {
      score += 15;
      reasons.push("Modalidad 100% remota compatible desde cualquier ubicación");
    } else if (distanceKm !== undefined) {
      const proximityRatio = Math.max(0, 1 - distanceKm / Math.max(1, profile.location.maxRadiusKm));
      score += Math.round(5 + proximityRatio * 10);
      reasons.push(`Ubicada a ${distanceKm} km (${offer.location.municipality}, ${offer.location.province})`);
    } else {
      score += 8;
    }

    // D. Salario vs expectativa (15 pts)
    if (salaryContext.source === "publicado") {
      if (profile.minAnnualGrossEur === undefined || salaryContext.meetsExpectation) {
        score += 15;
        reasons.push(`Salario publicado acorde a tu perfil: ${salaryContext.summary}`);
      } else {
        score += 5;
      }
    } else if (salaryContext.source === "convenio_boe") {
      if (profile.minAnnualGrossEur === undefined || salaryContext.meetsExpectation) {
        score += 12;
        reasons.push(`Referencia mínima por convenio BOE: ${salaryContext.summary}`);
      } else {
        score += 4;
      }
    } else {
      score += 6;
    }

    // E. Jornada, contrato y modalidad (10 pts)
    let prefScore = 0;
    if (
      profile.workSchedules.length === 0 ||
      (offer.schedule && profile.workSchedules.includes(offer.schedule))
    ) {
      prefScore += 4;
      if (offer.schedule && profile.workSchedules.includes(offer.schedule)) {
        reasons.push(`Jornada compatible (${offer.schedule})`);
      }
    }
    if (
      profile.contractTypes.length === 0 ||
      (offer.contractType && profile.contractTypes.includes(offer.contractType))
    ) {
      prefScore += 3;
      if (offer.contractType && profile.contractTypes.includes(offer.contractType)) {
        reasons.push(`Tipo de contrato buscado (${offer.contractType})`);
      }
    }
    if (
      profile.workplaceModes.length === 0 ||
      profile.workplaceModes.includes(offer.workplaceMode)
    ) {
      prefScore += 3;
    }
    score += prefScore;

    // F. Requisitos no-tech, idiomas y experiencia (15 pts)
    let reqScore = 15;
    const requiredHardTags = offer.requirements.tags.filter((t) => t !== "idiomas");
    for (const tag of requiredHardTags) {
      if (candidateTags.has(tag)) {
        matchedRequirements.push(tag);
      } else {
        missingRequirements.push(tag);
        reqScore -= 4;
      }
    }
    if (matchedRequirements.length > 0) {
      reasons.push(
        `Cumples ${matchedRequirements.length}/${requiredHardTags.length} requisitos clave (${matchedRequirements.join(", ")})`
      );
    }

    for (const lang of offer.requirements.languages) {
      if (lang.level && lang.level !== "valorado") {
        const label = `idioma:${lang.language}(${lang.level})`;
        if (hasSufficientLanguage(profile.languages, lang)) {
          matchedRequirements.push(label);
          reasons.push(`Idioma cubierto: ${lang.language} (${lang.level})`);
        } else {
          missingRequirements.push(label);
          reqScore -= 5;
        }
      }
    }

    if (offer.requirements.minExperienceYears !== undefined) {
      if (profile.experienceYears >= offer.requirements.minExperienceYears) {
        matchedRequirements.push(`experiencia>=${offer.requirements.minExperienceYears}a`);
      } else {
        missingRequirements.push(`experiencia_minima:${offer.requirements.minExperienceYears}a`);
        reqScore -= 5;
      }
    }

    score += Math.max(0, reqScore);

    const boundedScore = Math.max(0, Math.min(100, Math.round(score)));
    if (boundedScore < minScore) {
      discard(
        offer,
        "below_min_score",
        `Puntuación (${boundedScore}) inferior al umbral mínimo solicitado (${minScore}).`
      );
      continue;
    }

    matches.push({
      offer,
      score: boundedScore,
      distanceKm,
      salaryContext,
      effectiveAnnualSalaryEur: effectiveSalary,
      salarySource: salaryContext.source,
      canAutoEmail,
      matchedRequirements,
      missingRequirements,
      reasons
    });
  }

  matches.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.missingRequirements.length !== b.missingRequirements.length) {
      return a.missingRequirements.length - b.missingRequirements.length;
    }
    return (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999);
  });

  return {
    matches: matches.slice(0, limit),
    discarded
  };
}

/**
 * Empareja un perfil de candidato contra una lista de ofertas o un JobIndex,
 * devolviendo las ofertas compatibles ordenadas por puntuación descendente.
 */
export function matchJobsForProfile(
  profile: CandidateProfile,
  offersOrIndex: readonly JobOffer[] | JobIndex,
  options: MatchJobsOptions = {}
): JobMatchResult[] {
  return evaluateMatchesForProfile(profile, offersOrIndex, options).matches;
}
