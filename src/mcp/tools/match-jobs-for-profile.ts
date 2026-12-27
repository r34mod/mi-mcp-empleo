import { z } from "zod";
import type { JobIndex } from "../../domain/job-offer.js";
import type { SpanishGeoResolver } from "../../geo/resolver.js";
import type { ApplicationLedgerStore } from "../../mailer/store.js";
import { evaluateMatchesForProfile } from "../../matching/matcher.js";
import type { CandidateProfileRepository } from "../../profile/repository.js";
import type { ConventionRepository } from "../../salaries/repository.js";

export const MatchJobsForProfileInputSchema = z.object({
  profileId: z
    .string()
    .optional()
    .describe("ID del perfil de candidato (por defecto 'default')."),
  profile_id: z
    .string()
    .optional()
    .describe("Alias snake_case de profileId."),
  minScore: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe("Puntuación mínima (0-100) para incluir una oferta (por defecto 25)."),
  min_score: z.number().min(0).max(100).optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(20)
    .describe("Máximo de ofertas compatibles a devolver."),
  onlyDirectEmail: z
    .boolean()
    .optional()
    .describe("Si es true, filtra únicamente ofertas con email_directo aptas para envío automático."),
  only_email_direct: z.boolean().optional(),
  includeAlreadyApplied: z
    .boolean()
    .optional()
    .describe("Si es true, incluye ofertas cuyo fingerprint ya fue enviado."),
  include_already_applied: z.boolean().optional(),
  includeDiscarded: z
    .boolean()
    .default(false)
    .describe("Si es true, devuelve también las ofertas descartadas junto con el motivo del descarte.")
});

export type MatchJobsForProfileInput = z.infer<typeof MatchJobsForProfileInputSchema>;

export function executeMatchJobsForProfile(
  rawInput: MatchJobsForProfileInput,
  index: JobIndex,
  profileRepo: CandidateProfileRepository,
  ledger: ApplicationLedgerStore,
  geoResolver: SpanishGeoResolver,
  conventionRepository?: ConventionRepository
) {
  const input = MatchJobsForProfileInputSchema.parse(rawInput);
  const profileId = input.profileId ?? input.profile_id ?? "default";
  const minScore = input.minScore ?? input.min_score ?? 25;
  const onlyDirectEmail = input.onlyDirectEmail ?? input.only_email_direct ?? false;
  const includeAlreadyApplied =
    input.includeAlreadyApplied ?? input.include_already_applied ?? false;

  const profile = profileRepo.get(profileId);
  if (!profile) {
    return {
      foundProfile: false,
      profileId,
      message: `No existe el perfil "${profileId}". Créalo primero con upsert_candidate_profile.`
    };
  }

  const appliedFingerprints = includeAlreadyApplied
    ? undefined
    : ledger.getAppliedFingerprints(profile.id);

  const report = evaluateMatchesForProfile(profile, index.offers, {
    geoResolver,
    conventionRepository,
    onlyDirectEmail,
    excludeFingerprints: appliedFingerprints,
    minScore,
    limit: input.limit
  });

  return {
    foundProfile: true,
    profileId: profile.id,
    hasCvRegistered: Boolean(profile.cv),
    totalMatches: report.matches.length,
    totalDiscarded: report.discarded.length,
    matches: report.matches.map((m) => ({
      offerId: m.offer.id,
      title: m.offer.title,
      company: m.offer.company,
      sector: m.offer.sector,
      score: m.score,
      distanceKm: m.distanceKm ?? null,
      location: `${m.offer.location.municipality}, ${m.offer.location.province}`,
      workplaceMode: m.offer.workplaceMode,
      salaryContext: m.salaryContext,
      effectiveAnnualSalaryEur: m.effectiveAnnualSalaryEur ?? null,
      salarySource: m.salarySource,
      channel: m.offer.application.channel,
      canAutoEmail: m.canAutoEmail,
      applyEmail: m.offer.application.email ?? null,
      applyUrl: m.offer.application.url ?? null,
      matchedRequirements: m.matchedRequirements,
      missingRequirements: m.missingRequirements,
      reasons: m.reasons
    })),
    ...(input.includeDiscarded ? { discarded: report.discarded } : {})
  };
}
