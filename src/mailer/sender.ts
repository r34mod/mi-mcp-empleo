import { createHash } from "node:crypto";
import type { JobIndex, JobOffer } from "../domain/job-offer.js";
import type { SpanishGeoResolver } from "../geo/resolver.js";
import { matchJobsForProfile } from "../matching/matcher.js";
import type { CandidateProfile } from "../profile/schema.js";
import { draftApplicationEmail, type DraftedEmail } from "./drafter.js";
import { runPreflightChecks, type MxResolver, type PreflightResult } from "./preflight.js";
import type { ApplicationRecord, ApplicationStatus } from "./schema.js";
import type { ApplicationLedgerStore } from "./store.js";
import {
  DryRunTransport,
  SmtpTransport,
  type MailMessage,
  type MailSendResult,
  type MailTransport
} from "./transports/index.js";

export interface PreviewEmailResult {
  readyToSend: boolean;
  offerId: string;
  offerTitle: string;
  company: string;
  channel: JobOffer["application"]["channel"];
  recipientEmail?: string;
  applyUrl?: string;
  email: DraftedEmail;
  attachment?: {
    filename: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
  };
  preflight: Omit<PreflightResult, "validatedCv">;
}

export interface SendApplicationOptions {
  dryRun?: boolean;
  confirmed?: boolean;
  subjectOverride?: string;
  bodyOverride?: string;
  now?: Date;
}

export interface SendApplicationResult {
  status: ApplicationStatus | "dry_run_ok";
  sent: boolean;
  dryRun: boolean;
  requiresConfirmation: boolean;
  record?: ApplicationRecord;
  preview: PreviewEmailResult;
  message: string;
}

export interface AutonomousCycleOptions {
  dryRun?: boolean;
  confirmed?: boolean;
  maxApplications?: number;
  minScore?: number;
  now?: Date;
}

export interface AutonomousCycleReport {
  profileId: string;
  policyMode: CandidateProfile["sendingPolicy"]["mode"];
  effectiveDryRun: boolean;
  totalMatched: number;
  emailDirectCandidates: number;
  assistedPortalCandidates: number;
  sentCount: number;
  queuedCount: number;
  simulatedCount: number;
  blockedOrFailedCount: number;
  emailActions: Array<{
    offerId: string;
    offerTitle: string;
    company: string;
    recipientEmail?: string;
    score: number;
    status: string;
    message: string;
    messageId?: string;
  }>;
  assistedPortals: Array<{
    offerId: string;
    offerTitle: string;
    company: string;
    channel: JobOffer["application"]["channel"];
    applyUrl?: string;
    score: number;
    reasons: string[];
  }>;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeApplicationId(
  profileId: string,
  offerFingerprint: string,
  dryRun: boolean,
  nowIso: string
): string {
  const seed = dryRun
    ? `dry:${profileId}:${offerFingerprint}:${nowIso}`
    : `app:${profileId}:${offerFingerprint}`;
  const hash = createHash("sha256").update(seed).digest("hex").slice(0, 16);
  return dryRun ? `dry_${hash}` : `app_${hash}`;
}

function classifySmtpError(err: unknown): {
  status: ApplicationStatus;
  retryable: boolean;
  message: string;
} {
  const errorObj = err as { responseCode?: number; code?: string; message?: string };
  const message = errorObj?.message ?? String(err);
  const responseCode = errorObj?.responseCode;
  const code = errorObj?.code ?? "";

  // Errores permanentes SMTP 5xx (buzón inexistente, rechazado por política): nunca reintentar
  if (typeof responseCode === "number" && responseCode >= 500) {
    return {
      status: "failed_permanent",
      retryable: false,
      message: `Error permanente SMTP ${responseCode}: ${message}`
    };
  }
  // Errores temporales SMTP 4xx (greylisting, cola saturada): reintentables con backoff
  if (typeof responseCode === "number" && responseCode >= 400 && responseCode < 500) {
    return {
      status: "failed_retryable",
      retryable: true,
      message: `Error temporal SMTP ${responseCode}: ${message}`
    };
  }
  // Corte de red incierto durante la entrega: marcar needs_review y NO reenviar a ciegas
  if (/ECONNRESET|ETIMEDOUT|ESOCKET|EPIPE/i.test(code) || /timeout|socket/i.test(message)) {
    return {
      status: "needs_review",
      retryable: false,
      message: `Corte de red o timeout durante la entrega (${code || "network"}): ${message}. Revisa tu buzón de enviados antes de reintentar.`
    };
  }
  return {
    status: "failed_retryable",
    retryable: true,
    message: `Error al enviar correo: ${message}`
  };
}

export interface ApplicationSenderDependencies {
  ledger: ApplicationLedgerStore;
  transport?: MailTransport;
  dryRunTransport?: DryRunTransport;
  defaultFrom?: string;
  mxResolver?: MxResolver;
  skipMxCheck?: boolean;
  geoResolver?: SpanishGeoResolver;
  maxTransientRetries?: number;
  retryBaseDelayMs?: number;
}

/**
 * Pipeline determinista y a prueba de fallos para previsualizar, validar,
 * enviar con adjunto CV verificado y auditar candidaturas por correo.
 */
export class ApplicationSenderService {
  private readonly ledger: ApplicationLedgerStore;
  private readonly injectedTransport?: MailTransport;
  private readonly dryRunTransport: DryRunTransport;
  private readonly defaultFrom?: string;
  private readonly mxResolver?: MxResolver;
  private readonly skipMxCheck?: boolean;
  private readonly geoResolver?: SpanishGeoResolver;
  private readonly maxTransientRetries: number;
  private readonly retryBaseDelayMs: number;

  constructor(deps: ApplicationSenderDependencies) {
    this.ledger = deps.ledger;
    this.injectedTransport = deps.transport;
    this.dryRunTransport = deps.dryRunTransport ?? new DryRunTransport();
    this.defaultFrom = deps.defaultFrom;
    this.mxResolver = deps.mxResolver;
    this.skipMxCheck = deps.skipMxCheck;
    this.geoResolver = deps.geoResolver;
    this.maxTransientRetries = Math.max(0, deps.maxTransientRetries ?? 2);
    this.retryBaseDelayMs = Math.max(0, deps.retryBaseDelayMs ?? 150);
  }

  private resolveTransport(
    profile: CandidateProfile,
    dryRun: boolean
  ): { transport: MailTransport; from: string } {
    if (dryRun) {
      return {
        transport: this.dryRunTransport,
        from: this.defaultFrom ?? `${profile.fullName} <${profile.replyToEmail}>`
      };
    }
    if (this.injectedTransport) {
      return {
        transport: this.injectedTransport,
        from: this.defaultFrom ?? `${profile.fullName} <${profile.replyToEmail}>`
      };
    }
    const smtp = SmtpTransport.fromEnv();
    return {
      transport: smtp,
      from: smtp.defaultFrom.includes("<")
        ? smtp.defaultFrom
        : `${profile.fullName} <${smtp.defaultFrom}>`
    };
  }

  async preview(
    profile: CandidateProfile,
    offer: JobOffer,
    options: { dryRun?: boolean; subjectOverride?: string; bodyOverride?: string; now?: Date } = {}
  ): Promise<{ preview: PreviewEmailResult; validatedCv?: PreflightResult["validatedCv"] }> {
    const dryRun = options.dryRun ?? true;
    const email = draftApplicationEmail(profile, offer, {
      subject: options.subjectOverride,
      bodyText: options.bodyOverride
    });

    const preflight = await runPreflightChecks(profile, offer, email, {
      ledger: this.ledger,
      dryRun,
      now: options.now,
      mxResolver: this.mxResolver,
      skipMxCheck: this.skipMxCheck
    });

    const attachment =
      preflight.validatedCv && profile.cv
        ? {
            filename: profile.cv.attachmentName,
            mimeType: preflight.validatedCv.mimeType,
            sizeBytes: preflight.validatedCv.sizeBytes,
            sha256: preflight.validatedCv.sha256
          }
        : undefined;

    return {
      validatedCv: preflight.validatedCv,
      preview: {
        readyToSend: preflight.passed,
        offerId: offer.id,
        offerTitle: offer.title,
        company: offer.company,
        channel: offer.application.channel,
        recipientEmail: preflight.recipientEmail,
        applyUrl: offer.application.url,
        email,
        attachment,
        preflight: {
          passed: preflight.passed,
          errors: preflight.errors,
          warnings: preflight.warnings,
          recipientEmail: preflight.recipientEmail
        }
      }
    };
  }

  async send(
    profile: CandidateProfile,
    offer: JobOffer,
    options: SendApplicationOptions = {}
  ): Promise<SendApplicationResult> {
    const now = options.now ?? new Date();
    const nowIso = now.toISOString();
    const effectiveDryRun = options.dryRun ?? profile.sendingPolicy.mode === "dry_run";

    const { preview, validatedCv } = await this.preview(profile, offer, {
      dryRun: effectiveDryRun,
      subjectOverride: options.subjectOverride,
      bodyOverride: options.bodyOverride,
      now
    });

    if (!preview.readyToSend || !preview.recipientEmail || !validatedCv || !profile.cv) {
      return {
        status: "skipped",
        sent: false,
        dryRun: effectiveDryRun,
        requiresConfirmation: false,
        preview,
        message: `Envío bloqueado por validación pre-envío: ${preview.preflight.errors.join(" ")}`
      };
    }

    // Modo simulación: usa DryRunTransport y registra evidencia sin envío real
    if (effectiveDryRun) {
      const { transport, from } = this.resolveTransport(profile, true);
      const dryResult = await transport.send({
        from,
        replyTo: profile.replyToEmail,
        to: preview.recipientEmail,
        subject: preview.email.subject,
        text: preview.email.bodyText,
        attachments: [
          {
            filename: profile.cv.attachmentName,
            content: validatedCv.buffer,
            contentType: validatedCv.mimeType
          }
        ]
      });

      const dryRecord: ApplicationRecord = {
        id: makeApplicationId(profile.id, offer.fingerprint, true, nowIso),
        profileId: profile.id,
        offerId: offer.id,
        offerFingerprint: offer.fingerprint,
        offerTitle: offer.title,
        company: offer.company,
        channel: offer.application.channel,
        recipientEmail: preview.recipientEmail,
        applyUrl: offer.application.url,
        subject: preview.email.subject,
        bodyText: preview.email.bodyText,
        bodyHash: preview.email.bodyHash,
        cvSha256: validatedCv.sha256,
        attachmentName: profile.cv.attachmentName,
        attachmentSizeBytes: validatedCv.sizeBytes,
        status: "drafted",
        dryRun: true,
        messageId: dryResult.messageId,
        providerResponse: dryResult.response,
        attemptCount: 0,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      this.ledger.upsert(dryRecord);

      return {
        status: "dry_run_ok",
        sent: false,
        dryRun: true,
        requiresConfirmation: false,
        record: dryRecord,
        preview,
        message: `Simulación (dry_run) superada con éxito. El CV "${profile.cv.attachmentName}" (${validatedCv.sizeBytes} bytes) y el correo a ${preview.recipientEmail} están validados y listos.`
      };
    }

    // Modo confirmación humana: encola sin enviar hasta recibir confirmed=true
    if (profile.sendingPolicy.mode === "confirm_before_send" && !options.confirmed) {
      const queuedRecord: ApplicationRecord = {
        id: makeApplicationId(profile.id, offer.fingerprint, false, nowIso),
        profileId: profile.id,
        offerId: offer.id,
        offerFingerprint: offer.fingerprint,
        offerTitle: offer.title,
        company: offer.company,
        channel: offer.application.channel,
        recipientEmail: preview.recipientEmail,
        applyUrl: offer.application.url,
        subject: preview.email.subject,
        bodyText: preview.email.bodyText,
        bodyHash: preview.email.bodyHash,
        cvSha256: validatedCv.sha256,
        attachmentName: profile.cv.attachmentName,
        attachmentSizeBytes: validatedCv.sizeBytes,
        status: "queued",
        dryRun: false,
        attemptCount: 0,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      this.ledger.upsert(queuedRecord);

      return {
        status: "queued",
        sent: false,
        dryRun: false,
        requiresConfirmation: true,
        record: queuedRecord,
        preview,
        message: `Candidatura en cola pendiente de confirmación. Vuelve a llamar con confirmed=true para enviar el CV a ${preview.recipientEmail}.`
      };
    }

    // Doble comprobación de integridad en memoria justo antes de la llamada de red
    const runtimeSha256 = createHash("sha256").update(validatedCv.buffer).digest("hex");
    if (validatedCv.buffer.byteLength === 0 || runtimeSha256 !== profile.cv.sha256) {
      return {
        status: "failed_permanent",
        sent: false,
        dryRun: false,
        requiresConfirmation: false,
        preview,
        message:
          "Abortado antes de enviar: el buffer del CV en memoria no coincide con la huella SHA-256 verificada."
      };
    }

    const { transport, from } = this.resolveTransport(profile, false);
    const existing = this.ledger.findByOffer(profile.id, offer.fingerprint);
    const appId = existing?.id ?? makeApplicationId(profile.id, offer.fingerprint, false, nowIso);
    const baseAttempts = existing?.attemptCount ?? 0;

    // Persistimos `sending` ANTES de invocar el transporte para garantizar idempotencia ante caídas
    let activeRecord: ApplicationRecord = {
      id: appId,
      profileId: profile.id,
      offerId: offer.id,
      offerFingerprint: offer.fingerprint,
      offerTitle: offer.title,
      company: offer.company,
      channel: offer.application.channel,
      recipientEmail: preview.recipientEmail,
      applyUrl: offer.application.url,
      subject: preview.email.subject,
      bodyText: preview.email.bodyText,
      bodyHash: preview.email.bodyHash,
      cvSha256: runtimeSha256,
      attachmentName: profile.cv.attachmentName,
      attachmentSizeBytes: validatedCv.buffer.byteLength,
      status: "sending",
      dryRun: false,
      attemptCount: baseAttempts + 1,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso
    };
    this.ledger.upsert(activeRecord);

    const mailMessage: MailMessage = {
      from,
      replyTo: profile.replyToEmail,
      to: preview.recipientEmail,
      subject: preview.email.subject,
      text: preview.email.bodyText,
      attachments: [
        {
          filename: profile.cv.attachmentName,
          content: validatedCv.buffer,
          contentType: validatedCv.mimeType
        }
      ]
    };

    const getTimestampIso = () => (options.now ? nowIso : new Date().toISOString());

    let sendResult: MailSendResult | undefined;
    for (let retry = 0; retry <= this.maxTransientRetries; retry++) {
      if (retry > 0) {
        await sleep(this.retryBaseDelayMs * 2 ** (retry - 1));
        activeRecord = {
          ...activeRecord,
          attemptCount: baseAttempts + retry + 1,
          updatedAt: getTimestampIso()
        };
        this.ledger.upsert(activeRecord);
      }

      try {
        sendResult = await transport.send(mailMessage);
        break;
      } catch (err) {
        const classified = classifySmtpError(err);
        if (classified.retryable && retry < this.maxTransientRetries) {
          continue;
        }

        const errRecord: ApplicationRecord = {
          ...activeRecord,
          status: classified.status,
          lastError: classified.message,
          updatedAt: getTimestampIso()
        };
        this.ledger.upsert(errRecord);

        return {
          status: classified.status,
          sent: false,
          dryRun: false,
          requiresConfirmation: false,
          record: errRecord,
          preview,
          message: classified.message
        };
      }
    }

    if (!sendResult) {
      const errRecord: ApplicationRecord = {
        ...activeRecord,
        status: "failed_retryable",
        lastError: "El transporte no devolvió confirmación de entrega.",
        updatedAt: getTimestampIso()
      };
      this.ledger.upsert(errRecord);
      return {
        status: "failed_retryable",
        sent: false,
        dryRun: false,
        requiresConfirmation: false,
        record: errRecord,
        preview,
        message: errRecord.lastError!
      };
    }

    const recipientAccepted = sendResult.accepted.some((addr) =>
      addr.toLowerCase().includes(preview.recipientEmail!)
    );
    const recipientRejected = sendResult.rejected.some((addr) =>
      addr.toLowerCase().includes(preview.recipientEmail!)
    );

    if (!recipientAccepted || recipientRejected || !sendResult.messageId) {
      const failedRecord: ApplicationRecord = {
        ...activeRecord,
        status: "failed_permanent",
        messageId: sendResult.messageId || undefined,
        providerResponse: sendResult.response || undefined,
        lastError: `El servidor de correo no confirmó la aceptación del destinatario ${preview.recipientEmail}.`,
        updatedAt: getTimestampIso()
      };
      this.ledger.upsert(failedRecord);
      return {
        status: "failed_permanent",
        sent: false,
        dryRun: false,
        requiresConfirmation: false,
        record: failedRecord,
        preview,
        message: failedRecord.lastError!
      };
    }

    const doneIso = getTimestampIso();
    const sentRecord: ApplicationRecord = {
      ...activeRecord,
      status: "sent",
      messageId: sendResult.messageId,
      providerResponse: sendResult.response,
      sentAt: doneIso,
      updatedAt: doneIso
    };
    this.ledger.upsert(sentRecord);

    return {
      status: "sent",
      sent: true,
      dryRun: false,
      requiresConfirmation: false,
      record: sentRecord,
      preview,
      message: `CV "${profile.cv.attachmentName}" enviado correctamente a ${preview.recipientEmail} (messageId: ${sendResult.messageId}).`
    };
  }

  async runAutonomousCycle(
    profile: CandidateProfile,
    index: JobIndex,
    options: AutonomousCycleOptions = {}
  ): Promise<AutonomousCycleReport> {
    const now = options.now ?? new Date();
    const effectiveDryRun = options.dryRun ?? profile.sendingPolicy.mode === "dry_run";
    const appliedFingerprints = this.ledger.getAppliedFingerprints(profile.id);

    const matched = matchJobsForProfile(profile, index, {
      geoResolver: this.geoResolver,
      excludeFingerprints: appliedFingerprints,
      minScore: options.minScore ?? 30,
      limit: 50
    });

    const emailMatches = matched.filter((m) => m.canAutoEmail);
    const assistedMatches = matched.filter((m) => !m.canAutoEmail);

    const remainingDailyQuota = Math.max(
      0,
      profile.sendingPolicy.maxPerDay -
        this.ledger.countSentSince(profile.id, now.getTime() - 86_400_000)
    );
    const cap = Math.min(
      options.maxApplications ?? profile.sendingPolicy.maxPerHour,
      effectiveDryRun ? emailMatches.length : remainingDailyQuota
    );

    const emailActions: AutonomousCycleReport["emailActions"] = [];
    let sentCount = 0;
    let queuedCount = 0;
    let simulatedCount = 0;
    let blockedOrFailedCount = 0;

    for (const item of emailMatches.slice(0, cap)) {
      const res = await this.send(profile, item.offer, {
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

    return {
      profileId: profile.id,
      policyMode: profile.sendingPolicy.mode,
      effectiveDryRun,
      totalMatched: matched.length,
      emailDirectCandidates: emailMatches.length,
      assistedPortalCandidates: assistedMatches.length,
      sentCount,
      queuedCount,
      simulatedCount,
      blockedOrFailedCount,
      emailActions,
      assistedPortals: assistedMatches.slice(0, 15).map((item) => ({
        offerId: item.offer.id,
        offerTitle: item.offer.title,
        company: item.offer.company,
        channel: item.offer.application.channel,
        applyUrl: item.offer.application.url,
        score: item.score,
        reasons: item.reasons
      }))
    };
  }
}
