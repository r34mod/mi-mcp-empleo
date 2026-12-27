import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { JobSourceConfig } from "../adapters/types.js";
import type { JobIndex, JobOffer } from "../domain/job-offer.js";
import { getDefaultGeoResolver, type SpanishGeoResolver } from "../geo/resolver.js";
import { loadSourcesConfig, runIndexingPipeline } from "../indexer/pipeline.js";
import { readJobIndex, writeJobIndexAtomic } from "../indexer/store.js";
import type { MxResolver } from "../mailer/preflight.js";
import { ApplicationSenderService } from "../mailer/sender.js";
import { ApplicationLedgerStore } from "../mailer/store.js";
import type { DryRunTransport, MailTransport } from "../mailer/transports/index.js";
import { evaluateMatchesForProfile, type MatchSalaryContext } from "../matching/matcher.js";
import { CandidateProfileRepository } from "../profile/repository.js";
import type { CandidateProfile, SendingMode } from "../profile/schema.js";
import { getDefaultConventionRepository, type ConventionRepository } from "../salaries/repository.js";

export type CrawlPolicy = "always" | "if_stale" | "never";

export interface RunAutonomousJobCycleOptions {
  profileId?: string;
  profile?: CandidateProfile;
  index?: JobIndex;
  indexPath?: string;
  sourcesPath?: string;
  sources?: JobSourceConfig[];
  baseDir?: string;
  privateDir?: string;
  offlineOnly?: boolean;
  crawl?: CrawlPolicy;
  maxIndexAgeMinutes?: number;
  persistIndex?: boolean;
  mode?: SendingMode;
  dryRun?: boolean;
  confirmed?: boolean;
  maxApplications?: number;
  minScore?: number;
  now?: Date;
  profileRepository?: CandidateProfileRepository;
  ledger?: ApplicationLedgerStore;
  sender?: ApplicationSenderService;
  transport?: MailTransport;
  dryRunTransport?: DryRunTransport;
  mxResolver?: MxResolver;
  skipMxCheck?: boolean;
  geoResolver?: SpanishGeoResolver;
  conventionRepository?: ConventionRepository;
}

export interface AssistedPortalEntry {
  offerId: string;
  offerTitle: string;
  company: string;
  channel: JobOffer["application"]["channel"];
  applyUrl?: string;
  location: string;
  distanceKm: number | null;
  salaryContext: MatchSalaryContext;
  score: number;
  reasons: string[];
  missingRequirements: string[];
  candidateSummary: {
    fullName: string;
    replyToEmail: string;
    phone: string | null;
    cvAttachmentName: string | null;
  };
}

export interface CycleEmailAction {
  offerId: string;
  offerTitle: string;
  company: string;
  recipientEmail?: string;
  score: number;
  status: string;
  message: string;
  messageId?: string;
}

export interface AutonomousJobCycleReport {
  profileId: string;
  profileActive: boolean;
  stoppedByKillSwitch: boolean;
  effectiveMode: SendingMode;
  effectiveDryRun: boolean;
  crawlPerformed: boolean;
  indexGeneratedAt: string;
  totalIndexedOffers: number;
  totalMatched: number;
  totalDiscarded: number;
  emailDirectCandidates: number;
  assistedPortalCandidates: number;
  sentCount: number;
  queuedCount: number;
  simulatedCount: number;
  blockedOrFailedCount: number;
  emailActions: CycleEmailAction[];
  assistedPortals: AssistedPortalEntry[];
  message: string;
}

function defaultProjectRoot(): string {
  return fileURLToPath(new URL("../..", import.meta.url));
}

function isIndexStale(index: JobIndex | undefined, maxAgeMinutes: number, now: Date): boolean {
  if (!index) return true;
  const generatedMs = Date.parse(index.generatedAt);
  if (!Number.isFinite(generatedMs)) return true;
  return now.getTime() - generatedMs > maxAgeMinutes * 60_000;
}

function resolveEffectiveMode(
  profile: CandidateProfile,
  options: { mode?: SendingMode; dryRun?: boolean }
): SendingMode {
  if (options.mode) return options.mode;
  if (options.dryRun === true) return "dry_run";
  if (options.dryRun === false && profile.sendingPolicy.mode === "dry_run") {
    return "autonomous";
  }
  return profile.sendingPolicy.mode;
}

/**
 * Orquestador completo del ciclo autónomo de búsqueda y envío de candidaturas:
 * 1. `crawl` (si el índice no existe o está obsoleto según `maxIndexAgeMinutes`)
 * 2. Comprobación inmediata del `kill switch` (`active: false` o `sendingPolicy.paused: true`)
 * 3. `match` contra el perfil activo excluyendo ofertas ya enviadas
 * 4. `draft` + `preflight` + acción según modo (`dry_run`, `confirm_before_send` o `autonomous`)
 *    respetando límites `maxPerDay` y `maxPerHour`
 * 5. Recopilación de ofertas `ats_web` / `portal_externo` como inscripción asistida con URL oficial
 */
export async function runAutonomousJobCycle(
  options: RunAutonomousJobCycleOptions = {}
): Promise<AutonomousJobCycleReport> {
  const now = options.now ?? new Date();
  const projectRoot = options.baseDir ?? defaultProjectRoot();
  const profileId = options.profileId ?? options.profile?.id ?? "default";
  const profileRepo = options.profileRepository ?? new CandidateProfileRepository(options.privateDir);
  const ledger = options.ledger ?? new ApplicationLedgerStore(options.privateDir);
  const geoResolver = options.geoResolver ?? getDefaultGeoResolver();
  const conventionRepository = options.conventionRepository ?? getDefaultConventionRepository();

  const profile = options.profile ?? profileRepo.get(profileId);
  if (!profile) {
    throw new Error(
      `No existe el perfil "${profileId}". Créalo primero con upsert_candidate_profile.`
    );
  }

  // 1. Obtener o refrescar índice de ofertas (crawl opcional si es reciente)
  const indexPath = options.indexPath ?? resolve(projectRoot, "data/index/jobs.json");
  const crawlPolicy: CrawlPolicy = options.crawl ?? (options.index ? "never" : "if_stale");
  const maxIndexAgeMinutes = options.maxIndexAgeMinutes ?? 360;

  let index: JobIndex | undefined = options.index ?? readJobIndex(indexPath);
  let crawlPerformed = false;

  const shouldCrawl =
    crawlPolicy === "always" ||
    (crawlPolicy === "if_stale" && isIndexStale(index, maxIndexAgeMinutes, now));

  if (shouldCrawl) {
    const sourcesPath = options.sourcesPath ?? resolve(projectRoot, "data/sources.json");
    let sources = options.sources ?? loadSourcesConfig(sourcesPath);
    if (options.offlineOnly) {
      sources = sources.filter(
        (s) => s.adapter === "generic-feed" && !/^https?:\/\//i.test(s.board)
      );
    }

    index = await runIndexingPipeline({
      sources,
      previousIndex: index,
      geoResolver,
      conventionRepository,
      now,
      baseDir: projectRoot
    });
    crawlPerformed = true;

    if (options.persistIndex !== false && !options.index) {
      writeJobIndexAtomic(indexPath, index);
    }
  }

  if (!index) {
    throw new Error(
      `No se encontró índice de ofertas en "${indexPath}" y el crawl está deshabilitado.`
    );
  }

  const effectiveMode = resolveEffectiveMode(profile, {
    mode: options.mode,
    dryRun: options.dryRun
  });
  const effectiveDryRun = effectiveMode === "dry_run";

  // 2. Matching contra el perfil excluyendo fingerprints ya enviados/en curso
  const appliedFingerprints = ledger.getAppliedFingerprints(profile.id);
  const evaluation = evaluateMatchesForProfile(profile, index.offers, {
    geoResolver,
    conventionRepository,
    excludeFingerprints: appliedFingerprints,
    minScore: options.minScore ?? 30,
    limit: 50
  });

  const emailMatches = evaluation.matches.filter((m) => m.canAutoEmail);
  const assistedMatches = evaluation.matches.filter((m) => !m.canAutoEmail);

  const assistedPortals: AssistedPortalEntry[] = assistedMatches.slice(0, 20).map((item) => ({
    offerId: item.offer.id,
    offerTitle: item.offer.title,
    company: item.offer.company,
    channel: item.offer.application.channel,
    applyUrl: item.offer.application.url,
    location: `${item.offer.location.municipality}, ${item.offer.location.province}`,
    distanceKm: item.distanceKm ?? null,
    salaryContext: item.salaryContext,
    score: item.score,
    reasons: item.reasons,
    missingRequirements: item.missingRequirements,
    candidateSummary: {
      fullName: profile.fullName,
      replyToEmail: profile.replyToEmail,
      phone: profile.phone ?? null,
      cvAttachmentName: profile.cv?.attachmentName ?? null
    }
  }));

  // 3. Kill switch: si el perfil está inactivo o pausado, detenemos inmediatamente cualquier envío
  if (!profile.active || profile.sendingPolicy.paused) {
    return {
      profileId: profile.id,
      profileActive: profile.active,
      stoppedByKillSwitch: true,
      effectiveMode,
      effectiveDryRun,
      crawlPerformed,
      indexGeneratedAt: index.generatedAt,
      totalIndexedOffers: index.totalOffers,
      totalMatched: evaluation.matches.length,
      totalDiscarded: evaluation.discarded.length,
      emailDirectCandidates: emailMatches.length,
      assistedPortalCandidates: assistedMatches.length,
      sentCount: 0,
      queuedCount: 0,
      simulatedCount: 0,
      blockedOrFailedCount: 0,
      emailActions: [],
      assistedPortals,
      message:
        "Ciclo detenido por kill switch: el perfil está inactivo (active: false) o pausado (sendingPolicy.paused: true). No se ha enviado ni encolado ningún correo."
    };
  }

  // 4. Preparar sender con política efectiva (dry_run | confirm_before_send | autonomous)
  const sender =
    options.sender ??
    new ApplicationSenderService({
      ledger,
      transport: options.transport,
      dryRunTransport: options.dryRunTransport,
      mxResolver: options.mxResolver,
      skipMxCheck: options.skipMxCheck,
      geoResolver
    });

  const effectiveProfile: CandidateProfile = {
    ...profile,
    sendingPolicy: {
      ...profile.sendingPolicy,
      mode: effectiveMode
    }
  };

  const sentLastHour = ledger.countSentSince(profile.id, now.getTime() - 3_600_000);
  const sentLastDay = ledger.countSentSince(profile.id, now.getTime() - 86_400_000);
  const remainingHour = Math.max(0, profile.sendingPolicy.maxPerHour - sentLastHour);
  const remainingDay = Math.max(0, profile.sendingPolicy.maxPerDay - sentLastDay);
  const maxQuota = Math.min(remainingHour, remainingDay);

  const requestedCap = options.maxApplications ?? profile.sendingPolicy.maxPerHour;
  const cap = effectiveDryRun
    ? Math.min(requestedCap, emailMatches.length)
    : Math.min(requestedCap, maxQuota, emailMatches.length);

  const emailActions: CycleEmailAction[] = [];
  let sentCount = 0;
  let queuedCount = 0;
  let simulatedCount = 0;
  let blockedOrFailedCount = 0;

  for (const item of emailMatches.slice(0, cap)) {
    const res = await sender.send(effectiveProfile, item.offer, {
      dryRun: effectiveDryRun,
      confirmed: options.confirmed,
      now
    });

    if (res.status === "sent") sentCount++;
    else if (res.status === "queued") queuedCount++;
    else if (res.status === "dry_run_ok") simulatedCount++;
    else blockedOrFailedCount++;

    emailActions.push({
      offerId: item.offer.id,
      offerTitle: item.offer.title,
      company: item.offer.company,
      recipientEmail: item.offer.application.email,
      score: item.score,
      status: res.status,
      message: res.message,
      messageId: res.record?.messageId
    });
  }

  const summaryParts = [
    `Modo: ${effectiveMode}`,
    `ofertas compatibles: ${evaluation.matches.length}`,
    `enviados: ${sentCount}`,
    `en cola: ${queuedCount}`,
    `simulados: ${simulatedCount}`,
    `bloqueados/fallidos: ${blockedOrFailedCount}`,
    `portales asistidos: ${assistedPortals.length}`
  ];

  return {
    profileId: profile.id,
    profileActive: profile.active,
    stoppedByKillSwitch: false,
    effectiveMode,
    effectiveDryRun,
    crawlPerformed,
    indexGeneratedAt: index.generatedAt,
    totalIndexedOffers: index.totalOffers,
    totalMatched: evaluation.matches.length,
    totalDiscarded: evaluation.discarded.length,
    emailDirectCandidates: emailMatches.length,
    assistedPortalCandidates: assistedMatches.length,
    sentCount,
    queuedCount,
    simulatedCount,
    blockedOrFailedCount,
    emailActions,
    assistedPortals,
    message: `Ciclo completado (${summaryParts.join(" · ")}).`
  };
}
