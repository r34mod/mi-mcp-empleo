import { createHash } from "node:crypto";
import { load } from "cheerio";

/**
 * Convierte HTML de descripciones de ofertas en texto plano limpio.
 */
export function stripHtml(html: string): string {
  if (!html.includes("<")) {
    return html.replace(/\s+/g, " ").trim();
  }
  const $ = load(html);
  $("script, style, noscript, svg").remove();
  return $.root().text().replace(/\s+/g, " ").trim();
}

/**
 * Normaliza texto en español: elimina tildes, pasa a minúsculas y colapsa
 * formas de género inclusivo (p. ej. "Cajero/a", "Dependient@", "Profesor(a)").
 */
export function normalizeSpanishText(text: string): string {
  return text
    .replace(/([a-záéíóúüñ]+)\s*\/\s*(?:a|as|os|ra|ras)\b/gi, "$1")
    .replace(/([a-záéíóúüñ]+)\s*\((?:a|as|os)\)/gi, "$1")
    .replace(/([a-záéíóúüñ]+)@/gi, "$1o")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9€%+.#/\-\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function shortHash(input: string, length = 12): string {
  return createHash("sha256").update(input).digest("hex").slice(0, length);
}

const IGNORED_EMAIL_LOCAL_RE =
  /^(?:no[-_.]?reply|donotreply|do[-_.]?not[-_.]?reply|noreply|lopd|rgpd|gdpr|dpo|dpd|privacidad|privacy|protecciondedatos|legal|compliance|unsubscribe|bajas|webmaster|postmaster|abuse|mailer-daemon|newsletter|notificaciones)$/i;

const PREFERRED_EMAIL_LOCAL_RE =
  /(?:rrhh|recursos\.?humanos|seleccion|empleo|talento|talent|jobs|careers|hr|cv|curricul|candidat|personas|people|recruiting)/i;

/**
 * Extrae el mejor correo electrónico de candidatura presente en un texto,
 * ignorando direcciones no válidas para enviar CV (noreply, RGPD/DPO, legal)
 * y priorizando buzones de RRHH/selección.
 */
export function extractFirstEmail(text?: string): string | undefined {
  if (!text) return undefined;
  const matches = text.match(/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g);
  if (!matches || matches.length === 0) return undefined;

  const validCandidates: string[] = [];
  for (const raw of matches) {
    const email = raw.toLowerCase();
    const localPart = email.split("@")[0] ?? "";
    if (IGNORED_EMAIL_LOCAL_RE.test(localPart)) {
      continue;
    }
    if (!validCandidates.includes(email)) {
      validCandidates.push(email);
    }
  }

  if (validCandidates.length === 0) return undefined;
  return (
    validCandidates.find((email) => PREFERRED_EMAIL_LOCAL_RE.test(email.split("@")[0] ?? "")) ??
    validCandidates[0]
  );
}

export function truncateSnippet(text: string, maxLength = 600): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength - 1).trimEnd()}…`;
}
