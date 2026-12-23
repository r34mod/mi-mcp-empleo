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

export function extractFirstEmail(text?: string): string | undefined {
  if (!text) return undefined;
  const match = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/.exec(text);
  return match?.[0]?.toLowerCase();
}

export function truncateSnippet(text: string, maxLength = 600): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength - 1).trimEnd()}…`;
}
