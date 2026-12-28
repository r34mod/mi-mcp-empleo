import { AdapterError } from "../domain/errors.js";
import { normalizeSpanishText } from "../normalizer/text.js";
import type { AdapterContext, JobSourceAdapter, JobSourceConfig, RawJobOffer } from "./types.js";

export interface ArbeitnowJobItem {
  slug?: string;
  company_name?: string;
  title?: string;
  description?: string;
  remote?: boolean;
  url?: string;
  tags?: string[];
  job_types?: string[];
  location?: string;
  created_at?: number | string;
}

export interface ArbeitnowApiResponse {
  data?: ArbeitnowJobItem[];
  links?: {
    next?: string | null;
  };
  meta?: {
    current_page?: number;
  };
}

const ARBEITNOW_API_URL = "https://www.arbeitnow.com/api/job-board-api";

const SPAIN_LOCATION_RE =
  /\b(spain|espana|madrid|barcelona|valencia|sevilla|seville|malaga|bilbao|zaragoza|alicante|murcia|granada|cordoba|palma|coruna|vigo|oviedo|gijon|santander|pamplona|valladolid|tenerife|las palmas|cadiz|toledo|salamanca|burgos|leon|tarragona|girona|san sebastian|donostia|vitoria)\b/;

const REMOTE_EU_OR_GLOBAL_RE =
  /\b(remote|remoto|europe|europa|eu|emea|worldwide|anywhere|global|spain|espana|iberia)\b/;

const NON_SPAIN_EXCLUSIVE_RE =
  /\b(us only|usa only|united states only|uk only|germany only|deutschland only|dach only|switzerland only|austria only|canada only|on-site only)\b/;

export function isArbeitnowRelevantForSpain(item: ArbeitnowJobItem, query?: string): boolean {
  const locationNorm = normalizeSpanishText(item.location ?? "");
  const tagsNorm = normalizeSpanishText((item.tags ?? []).join(" "));
  const titleNorm = normalizeSpanishText(item.title ?? "");
  const combined = `${locationNorm} ${tagsNorm} ${titleNorm}`;

  if (query?.trim()) {
    const queryTokens = normalizeSpanishText(query)
      .split(" ")
      .filter((t) => t.length >= 2);
    if (queryTokens.length > 0 && !queryTokens.some((tok) => combined.includes(tok))) {
      return false;
    }
  }

  // 1. Coincidencia directa con España o una ciudad española
  if (SPAIN_LOCATION_RE.test(combined)) {
    return true;
  }

  // 2. Oferta remota accesible desde España / UE (descartando restricciones exclusivas de otros países)
  const isRemote = Boolean(item.remote) || /\bremote\b/.test(tagsNorm);
  if (!isRemote) {
    return false;
  }

  const descHead = normalizeSpanishText((item.description ?? "").slice(0, 600));
  if (NON_SPAIN_EXCLUSIVE_RE.test(`${locationNorm} ${descHead}`)) {
    return false;
  }

  // Si es remota y menciona Europa/EMEA/Global/Remote o no restringe a un país concreto fuera de España
  return (
    REMOTE_EU_OR_GLOBAL_RE.test(combined) ||
    locationNorm.length === 0 ||
    /\bremote\b/.test(locationNorm)
  );
}

function parseArbeitnowDate(raw?: number | string): string | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const ms = raw < 1e12 ? raw * 1000 : raw;
    return new Date(ms).toISOString();
  }
  if (typeof raw === "string" && raw.trim() && !Number.isNaN(Date.parse(raw))) {
    return new Date(raw).toISOString();
  }
  return undefined;
}

/**
 * Conector gratuito sin API key para Arbeitnow (`https://www.arbeitnow.com/api/job-board-api`).
 * Filtra vacantes ubicadas en España o remotas accesibles desde España/UE.
 */
export const arbeitnowAdapter: JobSourceAdapter = {
  name: "arbeitnow",

  validateConfig(source: JobSourceConfig): void {
    if (!source.board.trim()) {
      throw new AdapterError(
        "invalid_source",
        'El board de Arbeitnow no puede estar vacío (usa p. ej. "es" o "europe-remote").'
      );
    }
  },

  async fetchOffers(source: JobSourceConfig, ctx: AdapterContext): Promise<RawJobOffer[]> {
    const maxPostings = source.maxPostings ?? ctx.maxPostings ?? 100;
    const maxPages = 4;
    const offers: RawJobOffer[] = [];
    const seenSlugs = new Set<string>();

    let nextUrl: string | null = ARBEITNOW_API_URL;
    let page = 0;

    while (nextUrl && page < maxPages && offers.length < maxPostings) {
      page += 1;
      const data: ArbeitnowApiResponse = await ctx.http.fetchJson<ArbeitnowApiResponse>(nextUrl, {
        signal: ctx.signal
      });
      const items = data.data ?? [];
      if (items.length === 0) break;

      for (const item of items) {
        if (offers.length >= maxPostings) break;
        const slug = item.slug?.trim();
        const title = item.title?.trim();
        const url = item.url?.trim();
        if (!slug || !title || !url || seenSlugs.has(slug)) continue;

        if (!isArbeitnowRelevantForSpain(item, source.query)) {
          continue;
        }
        seenSlugs.add(slug);

        const rawLocation = item.location?.trim();
        const locationsRaw = [rawLocation].filter((v): v is string => Boolean(v));
        const hasSpanishCity = SPAIN_LOCATION_RE.test(normalizeSpanishText(rawLocation ?? ""));
        const jobTypesRaw = (item.job_types ?? []).join(" ").trim() || undefined;

        offers.push({
          externalId: slug,
          title,
          company: item.company_name?.trim() || source.company,
          locationsRaw,
          province: hasSpanishCity ? undefined : source.defaultProvince ?? "Madrid",
          descriptionHtml: item.description?.trim() || undefined,
          scheduleRaw: jobTypesRaw,
          contractRaw: jobTypesRaw,
          workplaceHint: item.remote ? "remoto" : undefined,
          extraKeywords: (item.tags ?? []).filter((t) => typeof t === "string" && t.trim().length > 0),
          applicationChannel: "portal_externo",
          applyUrl: url,
          publishedAt: parseArbeitnowDate(item.created_at)
        });
      }

      nextUrl =
        typeof data.links?.next === "string" && /^https?:\/\//i.test(data.links.next)
          ? data.links.next
          : null;
    }

    return offers;
  }
};
