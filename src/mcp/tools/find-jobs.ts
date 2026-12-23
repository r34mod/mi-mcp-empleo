import { z } from "zod";
import type { JobIndex, JobOffer } from "../../domain/job-offer.js";
import {
  APPLICATION_CHANNELS,
  CONTRACT_TYPES,
  NON_TECH_REQUIREMENTS,
  SECTORS,
  WORK_SCHEDULES,
  WORKPLACE_MODES
} from "../../domain/taxonomy.js";
import { haversineDistanceKm } from "../../geo/distance.js";
import { getDefaultGeoResolver, type SpanishGeoResolver } from "../../geo/resolver.js";
import { normalizeSpanishText } from "../../normalizer/text.js";

export const FindJobsInputSchema = z.object({
  query: z
    .string()
    .optional()
    .describe("Texto libre a buscar en título, empresa, categoría, descripción o palabras clave (p. ej. 'cajero', 'profesor matemáticas', 'ADE')."),
  sector: z
    .enum(SECTORS)
    .optional()
    .describe("Sector laboral generalista (p. ej. comercio_retail, hosteleria_turismo, administracion_finanzas, educacion_formacion, logistica_transporte)."),
  province: z
    .string()
    .optional()
    .describe("Provincia o código INE de 2 dígitos (p. ej. 'Madrid', '28', 'Sevilla', 'Bizkaia')."),
  municipality_or_postal_code: z
    .string()
    .optional()
    .describe("Municipio o código postal español de 5 dígitos para centrar la búsqueda (p. ej. 'Getafe', '28901', 'Bilbao')."),
  radius_km: z
    .number()
    .min(1)
    .max(500)
    .optional()
    .describe("Radio máximo en km alrededor de municipality_or_postal_code (permite encontrar ofertas en provincias limítrofes, p. ej. 25 km desde Getafe incluye Illescas)."),
  workplace_mode: z
    .enum(WORKPLACE_MODES)
    .optional()
    .describe("Modalidad de trabajo: presencial, hibrido o remoto."),
  schedule: z
    .enum(WORK_SCHEDULES)
    .optional()
    .describe("Tipo de jornada: completa, parcial, intensiva, fines_de_semana o turnos."),
  contract_type: z
    .enum(CONTRACT_TYPES)
    .optional()
    .describe("Tipo de contrato: indefinido, temporal, fijo_discontinuo, sustitucion o practicas."),
  required_tags: z
    .array(z.enum(NON_TECH_REQUIREMENTS))
    .optional()
    .describe("Requisitos no-tech que debe tener la oferta (p. ej. ['carnet_b'], ['manipulador_alimentos'], ['master_profesorado'])."),
  exclude_tags: z
    .array(z.enum(NON_TECH_REQUIREMENTS))
    .optional()
    .describe("Requisitos que quieres excluir (p. ej. ['vehiculo_propio'] si el candidato no dispone de coche)."),
  min_salary_eur: z
    .number()
    .nonnegative()
    .optional()
    .describe("Salario mínimo bruto anual en EUR."),
  include_convention_estimates: z
    .boolean()
    .default(true)
    .describe("Si es true (por defecto), las ofertas sin sueldo publicado se evalúan usando el mínimo legal de su Convenio Colectivo BOE."),
  application_channel: z
    .enum(APPLICATION_CHANNELS)
    .optional()
    .describe("Canal de inscripción: ats_web, email_directo o portal_externo."),
  limit: z.number().int().min(1).max(50).default(20)
});

export type FindJobsInput = z.infer<typeof FindJobsInputSchema>;

interface EffectiveSalary {
  amountEur?: number;
  maxEur?: number;
  source: "publicado" | "convenio_boe" | "desconocido";
  label: string;
}

function resolveEffectiveSalary(offer: JobOffer): EffectiveSalary {
  if (offer.publishedSalary?.minAnnualGrossEur || offer.publishedSalary?.maxAnnualGrossEur) {
    const min = offer.publishedSalary.minAnnualGrossEur ?? offer.publishedSalary.maxAnnualGrossEur!;
    const max = offer.publishedSalary.maxAnnualGrossEur;
    const label =
      max && max !== min
        ? `${min.toLocaleString("es-ES")} - ${max.toLocaleString("es-ES")} €/año (publicado)`
        : `${min.toLocaleString("es-ES")} €/año (publicado)`;
    return { amountEur: min, maxEur: max ?? min, source: "publicado", label };
  }

  if (offer.conventionSalaryRef) {
    const ref = offer.conventionSalaryRef;
    return {
      amountEur: ref.annualGrossMinEur,
      maxEur: ref.annualGrossMinEur,
      source: "convenio_boe",
      label: `Desde ${ref.annualGrossMinEur.toLocaleString("es-ES")} €/año mín. convenio (${ref.boeReference}, ${ref.categoryName})`
    };
  }

  return { source: "desconocido", label: "No publicado ni estimado" };
}

function matchesQuery(offer: JobOffer, normQueryTokens: string[]): { matched: boolean; score: number } {
  if (normQueryTokens.length === 0) return { matched: true, score: 0 };

  const normTitle = normalizeSpanishText(offer.title);
  const normCompany = normalizeSpanishText(offer.company);
  const normRest = normalizeSpanishText(
    [offer.category ?? "", offer.descriptionSnippet ?? "", ...offer.keywords].join(" ")
  );

  let score = 0;
  let hits = 0;

  for (const token of normQueryTokens) {
    if (normTitle.includes(token)) {
      hits++;
      score += 5;
    } else if (normCompany.includes(token)) {
      hits++;
      score += 3;
    } else if (normRest.includes(token)) {
      hits++;
      score += 1;
    }
  }

  return { matched: hits === normQueryTokens.length, score };
}

export function executeFindJobs(
  index: JobIndex,
  rawInput: FindJobsInput,
  geoResolver: SpanishGeoResolver = getDefaultGeoResolver()
) {
  const input = FindJobsInputSchema.parse(rawInput);

  const originLocation = input.municipality_or_postal_code
    ? geoResolver.resolve({
        rawText: input.municipality_or_postal_code,
        postalCode: /^\d{5}$/.test(input.municipality_or_postal_code.trim())
          ? input.municipality_or_postal_code.trim()
          : undefined,
        municipality: input.municipality_or_postal_code
      })
    : undefined;

  const targetProvinceCode = input.province
    ? geoResolver.resolveProvinceCode(input.province)
    : undefined;

  const normQueryTokens = input.query
    ? normalizeSpanishText(input.query)
        .split(" ")
        .filter((t) => t.length >= 2)
    : [];

  const filterDrops: Record<string, number> = {};
  const recordDrop = (name: string) => {
    filterDrops[name] = (filterDrops[name] ?? 0) + 1;
  };

  const matched: Array<{ offer: JobOffer; distanceKm?: number; score: number; salary: EffectiveSalary }> =
    [];

  for (const offer of index.offers) {
    if (input.sector && offer.sector !== input.sector) {
      recordDrop("sector");
      continue;
    }

    if (input.workplace_mode && offer.workplaceMode !== input.workplace_mode) {
      recordDrop("workplace_mode");
      continue;
    }

    if (input.schedule && offer.schedule !== input.schedule) {
      recordDrop("schedule");
      continue;
    }

    if (input.contract_type && offer.contractType !== input.contract_type) {
      recordDrop("contract_type");
      continue;
    }

    if (input.application_channel && offer.application.channel !== input.application_channel) {
      recordDrop("application_channel");
      continue;
    }

    if (input.required_tags?.length) {
      const hasAll = input.required_tags.every((tag) => offer.requirements.tags.includes(tag));
      if (!hasAll) {
        recordDrop("required_tags");
        continue;
      }
    }

    if (input.exclude_tags?.length) {
      const hasExcluded = input.exclude_tags.some((tag) => offer.requirements.tags.includes(tag));
      if (hasExcluded) {
        recordDrop("exclude_tags");
        continue;
      }
    }

    // Filtro geográfico: si hay centro + radio en km, aplicamos Haversine (incluye provincias limítrofes)
    let distanceKm: number | undefined;
    if (originLocation?.coordinates && input.radius_km !== undefined) {
      if (!offer.location.coordinates) {
        recordDrop("radius_km");
        continue;
      }
      distanceKm = haversineDistanceKm(originLocation.coordinates, offer.location.coordinates);
      if (distanceKm > input.radius_km) {
        recordDrop("radius_km");
        continue;
      }
    } else if (originLocation) {
      const sameMunicipality =
        normalizeSpanishText(offer.location.municipality) ===
        normalizeSpanishText(originLocation.municipality);
      const samePostal =
        originLocation.postalCode && offer.location.postalCode === originLocation.postalCode;
      if (!sameMunicipality && !samePostal) {
        recordDrop("municipality_or_postal_code");
        continue;
      }
    }

    if (input.province) {
      const sameProvCode =
        targetProvinceCode && offer.location.provinceCode === targetProvinceCode;
      const sameProvName =
        normalizeSpanishText(offer.location.province) === normalizeSpanishText(input.province);
      if (!sameProvCode && !sameProvName) {
        recordDrop("province");
        continue;
      }
    }

    const salary = resolveEffectiveSalary(offer);
    if (input.min_salary_eur !== undefined) {
      const eligible =
        salary.source === "publicado"
          ? (salary.maxEur ?? 0) >= input.min_salary_eur
          : input.include_convention_estimates &&
            salary.source === "convenio_boe" &&
            (salary.amountEur ?? 0) >= input.min_salary_eur;
      if (!eligible) {
        recordDrop("min_salary_eur");
        continue;
      }
    }

    const qMatch = matchesQuery(offer, normQueryTokens);
    if (!qMatch.matched) {
      recordDrop("query");
      continue;
    }

    matched.push({ offer, distanceKm, score: qMatch.score, salary });
  }

  matched.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.distanceKm !== undefined && b.distanceKm !== undefined && a.distanceKm !== b.distanceKm) {
      return a.distanceKm - b.distanceKm;
    }
    return (b.offer.publishedAt ?? b.offer.lastSeenAt).localeCompare(
      a.offer.publishedAt ?? a.offer.lastSeenAt
    );
  });

  const limited = matched.slice(0, input.limit);

  return {
    indexGeneratedAt: index.generatedAt,
    totalIndexedOffers: index.totalOffers,
    totalMatches: matched.length,
    returned: limited.length,
    geoOrigin: originLocation
      ? {
          municipality: originLocation.municipality,
          province: originLocation.province,
          postalCode: originLocation.postalCode,
          radiusKm: input.radius_km ?? null
        }
      : null,
    results: limited.map(({ offer, distanceKm, salary }) => ({
      id: offer.id,
      title: offer.title,
      company: offer.company,
      sector: offer.sector,
      location: {
        municipality: offer.location.municipality,
        province: offer.location.province,
        postalCode: offer.location.postalCode ?? null,
        distanceKm: distanceKm ?? null
      },
      workplaceMode: offer.workplaceMode,
      schedule: offer.schedule ?? null,
      weeklyHours: offer.weeklyHours ?? null,
      contractType: offer.contractType ?? null,
      requirements: offer.requirements.tags,
      languages: offer.requirements.languages,
      salary: {
        source: salary.source,
        annualGrossEur: salary.amountEur ?? null,
        maxAnnualGrossEur: salary.maxEur ?? null,
        label: salary.label
      },
      applicationChannel: offer.application.channel,
      applyUrl: offer.application.url ?? null,
      applyEmail: offer.application.email ?? null,
      publishedAt: offer.publishedAt ?? null
    })),
    ...(matched.length === 0
      ? {
          noMatchDiagnosis: {
            message:
              "Ninguna oferta cumple todos los filtros simultáneamente. Revisa los filtros que más ofertas descartaron.",
            filteredOutBy: filterDrops
          }
        }
      : {})
  };
}
