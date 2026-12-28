import { AdapterError } from "../domain/errors.js";
import type { AdapterContext, JobSourceAdapter, JobSourceConfig, RawJobOffer } from "./types.js";

interface JoobleJobItem {
  id?: string | number;
  title?: string;
  location?: string;
  snippet?: string;
  salary?: string;
  source?: string;
  type?: string;
  link?: string;
  company?: string;
  updated?: string;
}

interface JoobleSearchResponse {
  totalCount?: number;
  jobs?: JoobleJobItem[];
}

export function parseJoobleBoard(board: string): { country: string; location: string } {
  const parts = board
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean);
  const country = (parts[0] ?? "es").toLowerCase();
  if (!/^[a-z]{2}$/.test(country)) {
    throw new AdapterError(
      "invalid_source",
      `El board de Jooble debe tener formato "es" o "es/<ciudad/provincia>", recibido: "${board}"`
    );
  }
  const location = parts.slice(1).join(" ").trim() || "España";
  return { country, location };
}

/**
 * Conector para la API oficial de Jooble España (`POST https://es.jooble.org/api/<JOOBLE_API_KEY>`).
 * Agrega miles de ofertas de pymes, tiendas, farmacias, despachos y grandes empresas en toda España.
 * Lee `JOOBLE_API_KEY` desde variables de entorno; si falta, avisa limpiamente y devuelve `[]`
 * sin interrumpir el resto del pipeline de indexación.
 */
export const joobleAdapter: JobSourceAdapter = {
  name: "jooble",

  validateConfig(source: JobSourceConfig): void {
    parseJoobleBoard(source.board);
  },

  async fetchOffers(source: JobSourceConfig, ctx: AdapterContext): Promise<RawJobOffer[]> {
    const { country, location: boardLocation } = parseJoobleBoard(source.board);
    const apiKey = process.env.JOOBLE_API_KEY?.trim();

    if (!apiKey || apiKey === "pega_aqui_tu_clave_de_jooble") {
      console.warn(
        `[jooble] Fuente "${source.id}" omitida: falta la variable de entorno JOOBLE_API_KEY.`
      );
      return [];
    }

    const keywords = source.keywords?.trim() || source.query?.trim() || "";
    const location = source.location?.trim() || boardLocation;
    const maxPostings = source.maxPostings ?? ctx.maxPostings ?? 100;
    const url = `https://${country}.jooble.org/api/${encodeURIComponent(apiKey)}`;
    const maxPages = Math.min(5, Math.ceil(maxPostings / 20));
    const offers: RawJobOffer[] = [];
    const seenIds = new Set<string>();

    for (let page = 1; page <= maxPages && offers.length < maxPostings; page++) {
      const payload = {
        keywords,
        location,
        page: String(page)
      };

      const data = await ctx.http.fetchJson<JoobleSearchResponse>(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: ctx.signal
      });

      const batch = data.jobs ?? [];
      if (batch.length === 0) break;

      for (const item of batch) {
        if (offers.length >= maxPostings) break;
        const title = item.title?.trim();
        const link = item.link?.trim();
        if (!title || !link) continue;

        const externalId = String(item.id ?? link);
        if (seenIds.has(externalId)) continue;
        seenIds.add(externalId);

        const rawLocation = item.location?.trim();
        const locationsRaw = rawLocation ? [rawLocation] : [];
        const publishedAt =
          item.updated && !Number.isNaN(Date.parse(item.updated))
            ? new Date(item.updated).toISOString()
            : undefined;

        offers.push({
          externalId,
          title,
          company: item.company?.trim() || item.source?.trim() || source.company,
          locationsRaw,
          descriptionHtml: item.snippet?.trim() || undefined,
          scheduleRaw: item.type?.trim() || undefined,
          salaryRaw: item.salary?.trim() || undefined,
          applicationChannel: "portal_externo",
          applyUrl: link,
          publishedAt
        });
      }

      if (batch.length < 15) break;
    }

    return offers;
  }
};
