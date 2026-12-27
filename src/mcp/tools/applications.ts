import { z } from "zod";
import type { JobIndex } from "../../domain/job-offer.js";
import type { SpanishGeoResolver } from "../../geo/resolver.js";
import { ApplicationStatusSchema } from "../../mailer/schema.js";
import type { ApplicationSenderService } from "../../mailer/sender.js";
import type { ApplicationLedgerStore } from "../../mailer/store.js";
import type { CandidateProfileRepository } from "../../profile/repository.js";
import { SendingModeSchema } from "../../profile/schema.js";
import type { ConventionRepository } from "../../salaries/repository.js";
import { runAutonomousJobCycle } from "../../scheduler/cycle.js";

export const PreviewApplicationEmailInputSchema = z.object({
  profileId: z.string().optional(),
  profile_id: z.string().optional(),
  offerId: z.string().min(3).optional().describe("ID exacto de la oferta."),
  offer_id: z.string().min(3).optional().describe("Alias snake_case de offerId."),
  dryRun: z.boolean().optional(),
  dry_run: z.boolean().optional(),
  subjectOverride: z.string().min(3).max(200).optional(),
  subject_override: z.string().min(3).max(200).optional(),
  bodyOverride: z.string().min(30).max(8000).optional(),
  body_override: z.string().min(30).max(8000).optional()
});

export const SendApplicationInputSchema = z.object({
  profileId: z.string().optional(),
  profile_id: z.string().optional(),
  offerId: z.string().min(3).optional().describe("ID exacto de la oferta a la que enviar el CV."),
  offer_id: z.string().min(3).optional().describe("Alias snake_case de offerId."),
  dryRun: z
    .boolean()
    .optional()
    .describe("Por defecto true: valida y simula el envío con DryRunTransport sin enviar correo real."),
  dry_run: z.boolean().optional(),
  confirmed: z
    .boolean()
    .default(false)
    .describe("Necesario como true cuando el perfil está en modo 'confirm_before_send'."),
  subjectOverride: z.string().min(3).max(200).optional(),
  subject_override: z.string().min(3).max(200).optional(),
  bodyOverride: z.string().min(30).max(8000).optional(),
  body_override: z.string().min(30).max(8000).optional()
});

export const ListApplicationsInputSchema = z.object({
  profileId: z.string().optional(),
  profile_id: z.string().optional(),
  status: ApplicationStatusSchema.optional(),
  includeDryRun: z.boolean().optional(),
  include_dry_run: z.boolean().optional(),
  limit: z.number().int().min(1).max(100).default(30)
});

export const RunAutonomousCycleInputSchema = z.object({
  profileId: z.string().optional(),
  profile_id: z.string().optional(),
  mode: SendingModeSchema.optional().describe(
    "Modo del ciclo: 'dry_run', 'confirm_before_send' o 'autonomous'. Si se omite, usa la política del perfil."
  ),
  crawl: z
    .enum(["always", "if_stale", "never"])
    .optional()
    .describe("Controla si refresca el índice antes de emparejar (por defecto 'never' usando el índice cargado)."),
  dryRun: z.boolean().optional(),
  dry_run: z
    .boolean()
    .optional()
    .describe("Si se omite, respeta mode / sendingPolicy.mode del perfil (por defecto dry_run)."),
  confirmed: z.boolean().default(false),
  maxApplications: z.number().int().min(1).max(25).optional(),
  max_applications: z.number().int().min(1).max(25).optional(),
  minScore: z.number().min(0).max(100).optional(),
  min_score: z.number().min(0).max(100).optional()
});

export async function executePreviewApplicationEmail(
  rawInput: z.infer<typeof PreviewApplicationEmailInputSchema>,
  index: JobIndex,
  profileRepo: CandidateProfileRepository,
  sender: ApplicationSenderService
) {
  const input = PreviewApplicationEmailInputSchema.parse(rawInput);
  const profileId = input.profileId ?? input.profile_id ?? "default";
  const offerId = input.offerId ?? input.offer_id;
  if (!offerId) {
    return { found: false, message: "Debes proporcionar offerId (u offer_id)." };
  }

  const profile = profileRepo.get(profileId);
  if (!profile) {
    return { found: false, message: `No existe el perfil "${profileId}".` };
  }
  const offer = index.offers.find((o) => o.id === offerId);
  if (!offer) {
    return { found: false, message: `No se encontró la oferta "${offerId}" en el índice.` };
  }

  const { preview } = await sender.preview(profile, offer, {
    dryRun: input.dryRun ?? input.dry_run ?? true,
    subjectOverride: input.subjectOverride ?? input.subject_override,
    bodyOverride: input.bodyOverride ?? input.body_override
  });

  return {
    found: true,
    preview
  };
}

export async function executeSendApplication(
  rawInput: z.infer<typeof SendApplicationInputSchema>,
  index: JobIndex,
  profileRepo: CandidateProfileRepository,
  sender: ApplicationSenderService
) {
  const input = SendApplicationInputSchema.parse(rawInput);
  const profileId = input.profileId ?? input.profile_id ?? "default";
  const offerId = input.offerId ?? input.offer_id;
  if (!offerId) {
    return { found: false, sent: false, message: "Debes proporcionar offerId (u offer_id)." };
  }

  const profile = profileRepo.get(profileId);
  if (!profile) {
    return {
      found: false,
      sent: false,
      message: `No existe el perfil "${profileId}".`
    };
  }
  const offer = index.offers.find((o) => o.id === offerId);
  if (!offer) {
    return {
      found: false,
      sent: false,
      message: `No se encontró la oferta "${offerId}" en el índice.`
    };
  }

  // Por seguridad estricta, send_application usa dryRun=true por defecto salvo dryRun=false explícito
  const dryRun = input.dryRun ?? input.dry_run ?? true;

  const result = await sender.send(profile, offer, {
    dryRun,
    confirmed: input.confirmed,
    subjectOverride: input.subjectOverride ?? input.subject_override,
    bodyOverride: input.bodyOverride ?? input.body_override
  });

  return {
    found: true,
    ...result
  };
}

export function executeListApplications(
  rawInput: z.infer<typeof ListApplicationsInputSchema>,
  ledger: ApplicationLedgerStore
) {
  const input = ListApplicationsInputSchema.parse(rawInput);
  const profileId = input.profileId ?? input.profile_id;
  const includeDryRun = input.includeDryRun ?? input.include_dry_run ?? true;

  const records = ledger
    .list({
      profileId,
      status: input.status,
      includeDryRun
    })
    .slice(0, input.limit);

  return {
    total: records.length,
    applications: records.map((r) => ({
      id: r.id,
      profileId: r.profileId,
      offerId: r.offerId,
      offerTitle: r.offerTitle,
      company: r.company,
      recipientEmail: r.recipientEmail ?? null,
      subject: r.subject,
      bodyHash: r.bodyHash,
      attachmentName: r.attachmentName ?? null,
      attachmentSizeBytes: r.attachmentSizeBytes ?? null,
      cvSha256: r.cvSha256 ?? null,
      status: r.status,
      dryRun: r.dryRun,
      messageId: r.messageId ?? null,
      providerResponse: r.providerResponse ?? null,
      attemptCount: r.attemptCount,
      lastError: r.lastError ?? null,
      sentAt: r.sentAt ?? null,
      updatedAt: r.updatedAt
    }))
  };
}

export async function executeRunAutonomousCycle(
  rawInput: z.infer<typeof RunAutonomousCycleInputSchema>,
  index: JobIndex,
  profileRepo: CandidateProfileRepository,
  ledger: ApplicationLedgerStore,
  sender: ApplicationSenderService,
  geoResolver?: SpanishGeoResolver,
  conventionRepository?: ConventionRepository
) {
  const input = RunAutonomousCycleInputSchema.parse(rawInput);
  const profileId = input.profileId ?? input.profile_id ?? "default";
  const profile = profileRepo.get(profileId);
  if (!profile) {
    return {
      foundProfile: false,
      message: `No existe el perfil "${profileId}".`
    };
  }

  const report = await runAutonomousJobCycle({
    profile,
    index,
    crawl: input.crawl ?? "never",
    mode: input.mode,
    dryRun: input.dryRun ?? input.dry_run,
    confirmed: input.confirmed,
    maxApplications: input.maxApplications ?? input.max_applications ?? 5,
    minScore: input.minScore ?? input.min_score ?? 35,
    profileRepository: profileRepo,
    ledger,
    sender,
    geoResolver,
    conventionRepository
  });

  return {
    foundProfile: true,
    ...report
  };
}
