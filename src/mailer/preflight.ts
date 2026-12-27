import { resolveMx as nodeResolveMx } from "node:dns/promises";
import type { JobOffer } from "../domain/job-offer.js";
import { normalizeSpanishText } from "../normalizer/text.js";
import { validateCvFile, type ValidatedCvFile } from "../profile/cv-validator.js";
import type { CandidateProfile } from "../profile/schema.js";
import { findUnresolvedPlaceholders, type DraftedEmail } from "./drafter.js";
import type { ApplicationLedgerStore } from "./store.js";

const EMAIL_RFC_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

const BLOCKED_RECIPIENT_LOCAL_RE =
  /^(?:no[-_.]?reply|donotreply|do[-_.]?not[-_.]?reply|noreply|lopd|rgpd|gdpr|dpo|dpd|privacidad|privacy|protecciondedatos|legal|compliance|unsubscribe|bajas|webmaster|postmaster|abuse|mailer-daemon)$/i;

const EXAMPLE_DOMAIN_RE = /(?:^|\.)example\.(?:com|org|net|es)$/i;

export type MxResolver = (domain: string) => Promise<Array<{ exchange: string; priority: number }>>;

export interface PreflightOptions {
  ledger: ApplicationLedgerStore;
  dryRun: boolean;
  now?: Date;
  mxResolver?: MxResolver;
  skipMxCheck?: boolean;
}

export interface PreflightResult {
  passed: boolean;
  errors: string[];
  warnings: string[];
  recipientEmail?: string;
  validatedCv?: ValidatedCvFile;
}

/**
 * Gate pre-envío obligatorio antes de cualquier entrega de CV.
 * Si devuelve `passed: false`, el correo NO debe enviarse bajo ninguna circunstancia.
 */
export async function runPreflightChecks(
  profile: CandidateProfile,
  offer: JobOffer,
  email: DraftedEmail,
  options: PreflightOptions
): Promise<PreflightResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const now = options.now ?? new Date();

  // 1. Kill switch del usuario (active=false o sendingPolicy.paused=true)
  const isPaused = !profile.active || profile.sendingPolicy.paused;
  if (isPaused && !options.dryRun) {
    errors.push(
      "El envío autónomo está en pausa o el perfil está inactivo (active = false / paused = true)."
    );
  } else if (isPaused) {
    warnings.push("El perfil está inactivo o en pausa (active = false / paused = true).");
  }

  // 2. Canal y dirección destino
  if (offer.application.channel !== "email_directo") {
    errors.push(
      `La oferta "${offer.title}" usa canal "${offer.application.channel}" (no admite envío automático por correo).`
    );
  }

  const recipient = offer.application.email?.trim().toLowerCase();
  if (!recipient) {
    errors.push("La oferta no dispone de dirección de correo electrónico destino.");
  } else if (!EMAIL_RFC_RE.test(recipient)) {
    errors.push(`La dirección de correo destino "${recipient}" tiene un formato inválido.`);
  } else {
    const [localPart = "", domain = ""] = recipient.split("@");
    if (BLOCKED_RECIPIENT_LOCAL_RE.test(localPart)) {
      errors.push(
        `La dirección "${recipient}" parece un buzón automático o legal no apto para recibir CV.`
      );
    }

    // Lista negra del usuario (empresas y dominios)
    const normCompany = normalizeSpanishText(offer.company);
    const blockedByCompany = profile.exclusions.blockedCompanies.some((entry) => {
      const clean = entry.trim().toLowerCase();
      return (
        (clean.length >= 2 && recipient.includes(clean)) ||
        (clean.length >= 2 && normCompany.includes(normalizeSpanishText(clean)))
      );
    });
    const blockedByDomain = profile.exclusions.blockedDomains.some((entry) => {
      const clean = entry.trim().toLowerCase().replace(/^@/, "");
      return clean.length >= 2 && (domain === clean || domain.endsWith(`.${clean}`));
    });
    if (blockedByCompany || blockedByDomain) {
      errors.push(
        `La empresa o dominio "${offer.company}" (${recipient}) está en tu lista de exclusión.`
      );
    }

    // Dominios de ejemplo (permitidos en dry_run con aviso, bloqueados en envío real)
    if (EXAMPLE_DOMAIN_RE.test(domain)) {
      if (options.dryRun) {
        warnings.push(
          `El dominio "${domain}" es un dominio de muestra; en envío real sería bloqueado automáticamente.`
        );
      } else {
        errors.push(
          `El dominio "${domain}" es un dominio de prueba/ejemplo y no puede recibir correos reales.`
        );
      }
    } else if (!options.skipMxCheck) {
      const mxResolver = options.mxResolver ?? nodeResolveMx;
      try {
        const records = await mxResolver(domain);
        if (!records || records.length === 0) {
          errors.push(
            `El dominio destino "${domain}" no tiene registros MX activos para recibir correo.`
          );
        }
      } catch (err) {
        if (options.dryRun) {
          warnings.push(
            `No se pudo verificar el registro MX de "${domain}" en modo simulación: ${err instanceof Error ? err.message : String(err)}`
          );
        } else {
          errors.push(
            `Fallo al verificar registros MX de "${domain}": ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
    }
  }

  // 3. Idempotencia y ventana de enfriamiento + límites horarios/diarios
  if (options.ledger.hasSentOrInFlightForOffer(profile.id, offer.fingerprint)) {
    errors.push(
      `Ya existe un envío registrado o en curso para la oferta "${offer.title}" (${offer.company}). Se bloquea para evitar duplicados.`
    );
  }

  if (
    recipient &&
    options.ledger.hasRecentSendToRecipient(
      profile.id,
      recipient,
      profile.sendingPolicy.cooldownDaysPerRecipient,
      now,
      offer.title
    )
  ) {
    errors.push(
      `Ya enviaste un correo recientemente a "${recipient}" dentro de la ventana de enfriamiento de ${profile.sendingPolicy.cooldownDaysPerRecipient} días.`
    );
  }

  const sentLastHour = options.ledger.countSentSince(profile.id, now.getTime() - 3_600_000);
  if (sentLastHour >= profile.sendingPolicy.maxPerHour) {
    errors.push(
      `Se ha alcanzado el límite horario de envíos (${sentLastHour}/${profile.sendingPolicy.maxPerHour}).`
    );
  }

  const sentLastDay = options.ledger.countSentSince(profile.id, now.getTime() - 86_400_000);
  if (sentLastDay >= profile.sendingPolicy.maxPerDay) {
    errors.push(
      `Se ha alcanzado el límite diario de envíos (${sentLastDay}/${profile.sendingPolicy.maxPerDay}).`
    );
  }

  // 4. Revalidación estricta del CV adjunto en disco (<= 5 MB, magic bytes, SHA-256 exacto)
  let validatedCv: ValidatedCvFile | undefined;
  if (!profile.cv) {
    errors.push(
      "El perfil no tiene ningún CV registrado. Registra un archivo PDF o DOCX válido antes de enviar."
    );
  } else {
    const cvCheck = validateCvFile(profile.cv.filePath, {
      expectedSha256: profile.cv.sha256
    });
    if (!cvCheck.valid || !cvCheck.file) {
      errors.push(...cvCheck.errors);
    } else {
      validatedCv = cvCheck.file;
    }
  }

  // 5. Verificación de asunto y cuerpo (sin placeholders ni textos vacíos)
  const subject = email.subject.trim();
  const body = email.bodyText.trim();
  if (subject.length < 3 || subject.length > 200) {
    errors.push("El asunto del correo debe tener entre 3 y 200 caracteres.");
  }
  if (body.length < 30 || body.length > 8000) {
    errors.push("El cuerpo del correo debe tener entre 30 y 8000 caracteres.");
  }

  const placeholders = [
    ...findUnresolvedPlaceholders(subject),
    ...findUnresolvedPlaceholders(body)
  ];
  if (placeholders.length > 0) {
    errors.push(
      `El correo contiene marcadores sin rellenar (${placeholders.join(", ")}). Corrige el borrador antes de enviar.`
    );
  }

  return {
    passed: errors.length === 0,
    errors,
    warnings,
    recipientEmail: recipient,
    validatedCv
  };
}
