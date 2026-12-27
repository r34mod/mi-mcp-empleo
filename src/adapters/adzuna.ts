import { AdapterError } from "../domain/errors.js";
import type { AdapterContext, JobSourceAdapter, JobSourceConfig, RawJobOffer } from "./types.js";

interface AdzunaJobItem {
  id?: string | number;
  title?: string;
  description?: string;
  created?: string;
  redirect_url?: string;
  contract_time?: string;
  contract_type?: string;
  salary_min?: number;
  salary_max?: number;
  company?: { display_name?: string };
  category?: { label?: string; tag?: string };
  location?: {
    display_name?: string;
    area?: string[];
  };
}

interface AdzunaSearchResponse {
  count?: number;
  results?: AdzunaJobItem[];
}

export function parseAdzunaBoard(board: string): { country: string; where?: string } {
  const parts = board
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean);
  const country = (parts[0] ?? "").toLowerCase();
  if (!/^[a-z]{2}$/.test(country)) {
    throw new AdapterError(
      "invalid_source",
      `El board de Adzuna debe tener formato "es" o "es/<provincia/ciudad>", recibido: "${board}"`
    );
  }
  const where = parts.slice(1).join(" ").trim() || undefined;
  return { country, where };
}

function mapAdzunaSchedule(raw?: string): "completa" | "parcial" | undefined {
  if (raw === "full_time") return "completa";
  if (raw === "part_time") return "parcial";
  return undefined;
}

function mapAdzunaContract(raw?: string): "indefinido" | "temporal" | undefined {
  if (raw === "permanent") return "indefinido";
  if (raw === "contract") return "temporal";
  return undefined;
}

/**
 * Conector para la API oficial de Adzuna España (`api.adzuna.com/v1/api/jobs/es/search/`),
 * que agrega miles de ofertas reales de TODAS las ramas profesionales y provincias de España.
 * Requiere las variables de entorno `ADZUNA_APP_ID` y `ADZUNA_APP_KEY`.
 */
export const adzunaAdapter: JobSourceAdapter = {
  name: "adzuna",

  validateConfig(source: JobSourceConfig): void {
    parseAdzunaBoard(source.board);
  },

  async fetchOffers(source: JobSourceConfig, ctx: AdapterContext): Promise<RawJobOffer[]> {
    const { country, where } = parseAdzunaBoard(source.board);
    const appId = process.env.ADZUNA_APP_ID?.trim();
    const appKey = process.env.ADZUNA_APP_KEY?.trim();

    if (!appId || !appKey) {
      throw new AdapterError(
        "invalid_source",
        "El conector adzuna requiere las variables de entorno ADZUNA_APP_ID y ADZUNA_APP_KEY."
      );
    }

    const maxPostings = source.maxPostings ?? ctx.maxPostings ?? 150;
    const perPage = Math.min(50, maxPostings);
    const maxPages = Math.ceil(maxPostings / perPage);

    const offers: RawJobOffer[] = [];
    for (let page = 1; page <= maxPages && offers.length < maxPostings; page++) {
      const params = new URLSearchParams({
        app_id: appId,
        app_key: appKey,
        results_per_page: String(perPage),
        sort_by: "date"
      });
      if (source.query?.trim()) {
        params.set("what", source.query.trim());
      }
      if (where) {
        params.set("where", where);
      }

      const url = `https://api.adzuna.com/v1/api/jobs/${country}/search/${page}?${params.toString()}`;
      const data = await ctx.http.fetchJson<AdzunaSearchResponse>(url, { signal: ctx.signal });
      const results = data.results ?? [];
      if (results.length === 0) break;

      for (const item of results) {
        if (offers.length >= maxPostings) break;
        if (!item.id || !item.title || !item.redirect_url) continue;

        const area = item.location?.area ?? [];
        const municipality = area.length >= 3 ? area[area.length - 1] : undefined;
        const province = area.length >= 2 ? area[area.length - 2] : undefined;
        const locationsRaw = [item.location?.display_name, ...area].filter(
          (v): v is string => Boolean(v && v.trim())
        );

        const minSal =
          typeof item.salary_min === "number" && item.salary_min >= 10000
            ? Math.round(item.salary_min)
            : undefined;
        const maxSal =
          typeof item.salary_max === "number" && item.salary_max >= 10000
            ? Math.round(item.salary_max)
            : undefined;

        const publishedSalary =
          minSal || maxSal
            ? {
                minAnnualGrossEur: minSal ?? maxSal,
                maxAnnualGrossEur: maxSal ?? minSal,
                currency: "EUR" as const,
                period: "anual" as const
              }
            : undefined;

        const publishedAt =
          item.created && !Number.isNaN(Date.parse(item.created))
            ? new Date(item.created).toISOString()
            : undefined;

        offers.push({
          externalId: String(item.id),
          title: item.title.trim(),
          company: item.company?.display_name?.trim() || source.company,
          category: item.category?.label,
          municipality,
          province,
          locationsRaw,
          descriptionText: item.description,
          scheduleHint: mapAdzunaSchedule(item.contract_time),
          contractHint: mapAdzunaContract(item.contract_type),
          publishedSalary,
          applicationChannel: "portal_externo",
          applyUrl: item.redirect_url,
          publishedAt
        });
      }

      if (results.length < perPage) break;
    }

    return offers;
  }
};
