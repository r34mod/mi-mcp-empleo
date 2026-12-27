import { AdapterError } from "../domain/errors.js";
import { normalizeGeoText } from "../geo/resolver.js";
import type { AdapterContext, JobSourceAdapter, JobSourceConfig, RawJobOffer } from "./types.js";

interface GreenhouseJob {
  id?: number | string;
  title?: string;
  absolute_url?: string;
  updated_at?: string;
  content?: string;
  location?: { name?: string };
  offices?: Array<{ name?: string; location?: string }>;
  departments?: Array<{ name?: string }>;
}

interface GreenhouseResponse {
  jobs?: GreenhouseJob[];
}

const BOARD_TOKEN_RE = /^[a-z0-9][a-z0-9_-]{1,80}$/i;

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function matchesLocationFilter(locations: string[], query?: string): boolean {
  if (!query || query.trim() === "*") return true;
  const tokens = normalizeGeoText(query)
    .split(" ")
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return true;
  const haystack = normalizeGeoText(locations.join(" "));
  return tokens.some((token) => haystack.includes(token));
}

export function parseGreenhouseBoard(board: string): string {
  const cleaned = board
    .trim()
    .replace(/^https?:\/\/(?:boards\.greenhouse\.io|job-boards\.greenhouse\.io)\//i, "")
    .replace(/^\/+|\/+$/g, "");
  if (!BOARD_TOKEN_RE.test(cleaned)) {
    throw new AdapterError(
      "invalid_source",
      `El board de Greenhouse debe ser un token válido (p. ej. "empresa"), recibido: "${board}"`
    );
  }
  return cleaned;
}

/**
 * Conector para la API pública de Greenhouse Boards
 * (muy utilizado en empresas multinacionales y tecnológicas con oficinas o remoto en España:
 * ventas, soporte, operaciones, logística, finanzas, RRHH y tecnología).
 */
export const greenhouseAdapter: JobSourceAdapter = {
  name: "greenhouse",

  validateConfig(source: JobSourceConfig): void {
    parseGreenhouseBoard(source.board);
  },

  async fetchOffers(source: JobSourceConfig, ctx: AdapterContext): Promise<RawJobOffer[]> {
    const token = parseGreenhouseBoard(source.board);
    const maxPostings = source.maxPostings ?? ctx.maxPostings ?? 200;
    const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs?content=true`;

    const data = await ctx.http.fetchJson<GreenhouseResponse>(url, { signal: ctx.signal });
    const jobs = data.jobs ?? [];

    const offers: RawJobOffer[] = [];
    for (const job of jobs) {
      if (offers.length >= maxPostings) break;
      if (!job.title || !job.id) continue;

      const locations = [
        job.location?.name,
        ...(job.offices ?? []).flatMap((o) => [o.name, o.location])
      ].filter((v): v is string => Boolean(v && v.trim()));

      if (!matchesLocationFilter(locations, source.query)) {
        continue;
      }

      const publishedAt =
        job.updated_at && !Number.isNaN(Date.parse(job.updated_at))
          ? new Date(job.updated_at).toISOString()
          : undefined;

      offers.push({
        externalId: String(job.id),
        title: job.title.trim(),
        company: source.company,
        category: job.departments?.[0]?.name,
        locationsRaw: locations,
        descriptionHtml: job.content ? decodeHtmlEntities(job.content) : undefined,
        applicationChannel: "ats_web",
        applyUrl: job.absolute_url || `https://boards.greenhouse.io/${token}/jobs/${job.id}`,
        publishedAt
      });
    }

    return offers;
  }
};
