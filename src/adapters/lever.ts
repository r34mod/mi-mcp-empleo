import { AdapterError } from "../domain/errors.js";
import { normalizeGeoText } from "../geo/resolver.js";
import type { AdapterContext, JobSourceAdapter, JobSourceConfig, RawJobOffer } from "./types.js";

interface LeverPosting {
  id?: string;
  text?: string;
  hostedUrl?: string;
  applyUrl?: string;
  createdAt?: number;
  workplaceType?: string;
  description?: string;
  descriptionPlain?: string;
  additional?: string;
  lists?: Array<{ text?: string; content?: string }>;
  categories?: {
    commitment?: string;
    department?: string;
    location?: string;
    team?: string;
    allLocations?: string[];
  };
}

const LEVER_SITE_RE = /^[a-z0-9][a-z0-9._-]{1,80}$/i;

export function parseLeverBoard(board: string): string {
  const cleaned = board
    .trim()
    .replace(/^https?:\/\/jobs\.(?:eu\.)?lever\.co\//i, "")
    .replace(/^\/+|\/+$/g, "");
  if (!LEVER_SITE_RE.test(cleaned)) {
    throw new AdapterError(
      "invalid_source",
      `El board de Lever debe ser un identificador de empresa válido (p. ej. "empresa"), recibido: "${board}"`
    );
  }
  return cleaned;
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

function mapLeverWorkplace(raw?: string): "presencial" | "hibrido" | "remoto" | undefined {
  const norm = raw?.trim().toLowerCase();
  if (norm === "remote") return "remoto";
  if (norm === "hybrid") return "hibrido";
  if (norm === "on-site" || norm === "onsite") return "presencial";
  return undefined;
}

/**
 * Conector para la API pública JSON de Lever (`api.lever.co/v0/postings/<site>`).
 * Cubre vacantes de todo tipo de departamentos (operaciones, ventas, atención al cliente,
 * administración, producto y tecnología) en empresas que contratan en España.
 */
export const leverAdapter: JobSourceAdapter = {
  name: "lever",

  validateConfig(source: JobSourceConfig): void {
    parseLeverBoard(source.board);
  },

  async fetchOffers(source: JobSourceConfig, ctx: AdapterContext): Promise<RawJobOffer[]> {
    const site = parseLeverBoard(source.board);
    const maxPostings = source.maxPostings ?? ctx.maxPostings ?? 200;
    const isEu = /^https?:\/\/jobs\.eu\.lever\.co\//i.test(source.board.trim());
    const apiHost = isEu ? "api.eu.lever.co" : "api.lever.co";
    const url = `https://${apiHost}/v0/postings/${encodeURIComponent(site)}?mode=json`;

    const postings = await ctx.http.fetchJson<LeverPosting[]>(url, { signal: ctx.signal });
    if (!Array.isArray(postings)) {
      throw new AdapterError("adapter_error", `Respuesta inesperada de Lever para "${site}"`);
    }

    const offers: RawJobOffer[] = [];
    for (const post of postings) {
      if (offers.length >= maxPostings) break;
      if (!post.id || !post.text) continue;

      const locations = [
        post.categories?.location,
        ...(post.categories?.allLocations ?? [])
      ].filter((v): v is string => Boolean(v && v.trim()));

      if (!matchesLocationFilter(locations, source.query)) {
        continue;
      }

      const htmlParts = [
        post.description,
        ...(post.lists ?? []).map((item) => `<h3>${item.text ?? ""}</h3>${item.content ?? ""}`),
        post.additional
      ].filter((v): v is string => Boolean(v && v.trim()));

      const publishedAt =
        typeof post.createdAt === "number" && Number.isFinite(post.createdAt)
          ? new Date(post.createdAt).toISOString()
          : undefined;

      offers.push({
        externalId: post.id,
        title: post.text.trim(),
        company: source.company,
        category: post.categories?.department ?? post.categories?.team,
        locationsRaw: locations,
        descriptionHtml: htmlParts.length > 0 ? htmlParts.join("\n") : undefined,
        descriptionText: htmlParts.length === 0 ? post.descriptionPlain : undefined,
        scheduleRaw: post.categories?.commitment,
        contractRaw: post.categories?.commitment,
        workplaceHint: mapLeverWorkplace(post.workplaceType),
        applicationChannel: "ats_web",
        applyUrl: post.hostedUrl || post.applyUrl || `https://jobs.lever.co/${site}/${post.id}`,
        publishedAt
      });
    }

    return offers;
  }
};
