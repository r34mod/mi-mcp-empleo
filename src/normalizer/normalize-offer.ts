import type { JobSourceConfig, RawJobOffer } from "../adapters/types.js";
import { JobOfferSchema, type JobOffer } from "../domain/job-offer.js";
import { getDefaultGeoResolver, type SpanishGeoResolver } from "../geo/resolver.js";
import { estimateSalaryFromConvention } from "../salaries/estimator.js";
import { getDefaultConventionRepository, type ConventionRepository } from "../salaries/repository.js";
import {
  classifyContractType,
  classifySchedule,
  classifySector,
  classifyWorkplaceMode,
  extractPublishedSalary,
  extractRequirements
} from "./classifier.js";
import {
  extractFirstEmail,
  normalizeSpanishText,
  shortHash,
  stripHtml,
  truncateSnippet
} from "./text.js";

export interface NormalizeOfferDependencies {
  geoResolver?: SpanishGeoResolver;
  conventionRepository?: ConventionRepository;
  nowIso?: string;
  previousFirstSeenAt?: string;
}

function buildKeywords(
  title: string,
  company: string,
  sector: string,
  municipality: string,
  province: string,
  requirementTags: readonly string[],
  extraKeywords: readonly string[] = []
): string[] {
  const tokens = new Set<string>();
  const addTokens = (value: string) => {
    for (const part of normalizeSpanishText(value).split(" ")) {
      if (part.length >= 3) tokens.add(part);
    }
  };

  addTokens(title);
  addTokens(company);
  addTokens(municipality);
  addTokens(province);
  tokens.add(sector);

  for (const tag of requirementTags) {
    tokens.add(tag);
  }
  for (const kw of extraKeywords) {
    addTokens(kw);
  }

  return [...tokens].slice(0, 40);
}

/**
 * Transforma una oferta cruda (RawJobOffer) procedente de cualquier conector ATS
 * en una JobOffer validada, geolocalizada y enriquecida con Convenio Colectivo BOE.
 */
export function normalizeRawOffer(
  raw: RawJobOffer,
  source: JobSourceConfig,
  deps: NormalizeOfferDependencies = {}
): JobOffer | undefined {
  const geo = deps.geoResolver ?? getDefaultGeoResolver();
  const conventions = deps.conventionRepository ?? getDefaultConventionRepository();
  const nowIso = deps.nowIso ?? new Date().toISOString();

  const descriptionPlain = raw.descriptionText?.trim()
    ? raw.descriptionText.trim()
    : raw.descriptionHtml
      ? stripHtml(raw.descriptionHtml)
      : "";

  const fullText = [
    raw.title,
    raw.category ?? "",
    raw.scheduleRaw ?? "",
    raw.contractRaw ?? "",
    raw.workplaceRaw ?? "",
    raw.salaryRaw ?? "",
    descriptionPlain
  ].join("\n");

  const resolvedLocation = geo.resolve({
    postalCode: raw.postalCode,
    municipality: raw.municipality,
    province: raw.province ?? source.defaultProvince,
    rawText: [raw.locationsRaw.join(", "), raw.title].filter(Boolean).join(" ")
  });

  if (!resolvedLocation) {
    return undefined;
  }

  const sector = raw.sectorHint ?? classifySector(raw.title, descriptionPlain, source.defaultSector);
  const { schedule: detectedSchedule, weeklyHours: detectedHours } = classifySchedule(fullText);
  const schedule = raw.scheduleHint ?? detectedSchedule;
  const weeklyHours = raw.weeklyHoursHint ?? detectedHours;
  const contractType = raw.contractHint ?? classifyContractType(fullText);
  const workplaceMode = raw.workplaceHint ?? classifyWorkplaceMode(fullText);

  const extractedReq = extractRequirements(fullText);
  const mergedTags = new Set([...extractedReq.tags, ...(raw.requirementTagsHint ?? [])]);
  const requirements = {
    tags: [...mergedTags],
    languages:
      raw.languagesHint && raw.languagesHint.length > 0
        ? raw.languagesHint
        : extractedReq.languages,
    minExperienceYears: raw.minExperienceYearsHint ?? extractedReq.minExperienceYears,
    educationLevel: raw.educationLevelHint ?? extractedReq.educationLevel,
    summary: raw.requirementsSummaryHint ?? extractedReq.summary
  };

  const publishedSalary =
    raw.publishedSalary ?? extractPublishedSalary(`${raw.salaryRaw ?? ""}\n${descriptionPlain}`);

  // Siempre calculamos la referencia de convenio BOE cuando hay coincidencia de sector;
  // resulta clave cuando no hay salario publicado y útil como suelo legal incluso si lo hay.
  const conventionSalaryRef = estimateSalaryFromConvention(
    {
      title: raw.title,
      sector,
      category: raw.category,
      province: resolvedLocation.province,
      keywords: [...requirements.tags, ...(raw.extraKeywords ?? [])]
    },
    conventions
  );

  const detectedEmail = raw.applyEmail ?? extractFirstEmail(descriptionPlain);
  const explicitEmailApply =
    Boolean(detectedEmail) &&
    /\b(enviar?\s+(?:tu\s+)?cv|remitir\s+cv|env[ií]a\s+tu\s+curr[ií]culum|mandar?\s+cv|interesados?\s+enviar|correo\s+electr[oó]nico)\b/i.test(
      descriptionPlain
    );
  const channel =
    raw.applicationChannel === "email_directo"
      ? "email_directo"
      : detectedEmail && (!raw.applyUrl || explicitEmailApply)
        ? "email_directo"
        : raw.applicationChannel ?? "ats_web";

  const externalId = raw.externalId || shortHash(`${raw.title}|${raw.applyUrl ?? ""}`, 12);
  const id = `${source.adapter}:${source.id}:${externalId}`;
  const fingerprint = shortHash(
    [
      normalizeSpanishText(raw.company || source.company),
      normalizeSpanishText(raw.title),
      resolvedLocation.provinceCode ?? normalizeSpanishText(resolvedLocation.province),
      normalizeSpanishText(resolvedLocation.municipality)
    ].join("|"),
    16
  );

  const keywords = buildKeywords(
    raw.title,
    raw.company || source.company,
    sector,
    resolvedLocation.municipality,
    resolvedLocation.province,
    requirements.tags,
    raw.extraKeywords
  );

  return JobOfferSchema.parse({
    id,
    fingerprint,
    source: {
      adapter: source.adapter,
      boardId: source.id,
      externalId
    },
    title: raw.title.trim(),
    company: (raw.company || source.company).trim(),
    sector,
    category: raw.category?.trim() || undefined,
    location: resolvedLocation,
    workplaceMode,
    schedule,
    weeklyHours,
    contractType,
    requirements,
    publishedSalary,
    conventionSalaryRef,
    application: {
      channel,
      url: raw.applyUrl,
      email: detectedEmail,
      instructions: raw.applicationInstructions
    },
    descriptionSnippet: descriptionPlain ? truncateSnippet(descriptionPlain, 600) : undefined,
    keywords,
    publishedAt: raw.publishedAt,
    firstSeenAt: deps.previousFirstSeenAt ?? nowIso,
    lastSeenAt: nowIso
  });
}
