import { AdapterError } from "../domain/errors.js";
import type { AdapterContext, JobSourceAdapter, JobSourceConfig, RawJobOffer } from "./types.js";

interface WorkdayBoardSpec {
  tenant: string;
  datacenter: string;
  site: string;
}

interface WorkdayListResponse {
  total?: number;
  jobPostings?: Array<{
    title?: string;
    externalPath?: string;
    locationsText?: string;
    postedOn?: string;
    bulletFields?: string[];
  }>;
}

interface WorkdayDetailResponse {
  jobPostingInfo?: {
    id?: string;
    jobReqId?: string;
    title?: string;
    jobDescription?: string;
    location?: string;
    additionalLocations?: string[];
    timeType?: string;
    startDate?: string;
    externalUrl?: string;
    remoteType?: string;
    country?: { descriptor?: string };
  };
}

const PAGE_SIZE = 20;

export function parseWorkdayBoard(board: string): WorkdayBoardSpec {
  const parts = board
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length !== 3) {
    throw new AdapterError(
      "invalid_source",
      `El board de Workday debe tener formato "tenant/wdX/SiteName", recibido: "${board}"`
    );
  }
  const [tenant, datacenter, site] = parts as [string, string, string];
  if (!/^wd\d+$/i.test(datacenter)) {
    throw new AdapterError(
      "invalid_source",
      `Datacenter Workday inválido "${datacenter}" (esperado p. ej. wd3 o wd5)`
    );
  }
  return { tenant, datacenter: datacenter.toLowerCase(), site };
}

/**
 * Conector para la API pública CXS de Workday (muy usado en banca, consultoras ADE,
 * grandes cadenas retail y farmacéuticas en España).
 * Implementa lectura en 2 fases acotada: listado paginado + detalle por oferta.
 */
export const workdayAdapter: JobSourceAdapter = {
  name: "workday",

  validateConfig(source: JobSourceConfig): void {
    parseWorkdayBoard(source.board);
  },

  async fetchOffers(source: JobSourceConfig, ctx: AdapterContext): Promise<RawJobOffer[]> {
    const spec = parseWorkdayBoard(source.board);
    const maxPostings = source.maxPostings ?? ctx.maxPostings ?? 100;
    const apiBase = `https://${spec.tenant}.${spec.datacenter}.myworkdayjobs.com/wday/cxs/${spec.tenant}/${spec.site}`;
    const webBase = `https://${spec.tenant}.${spec.datacenter}.myworkdayjobs.com/${spec.site}`;

    const collectedPaths: Array<{ title: string; externalPath: string; locationsText?: string }> = [];
    let offset = 0;

    while (collectedPaths.length < maxPostings) {
      const payload = await ctx.http.fetchJson<WorkdayListResponse>(`${apiBase}/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appliedFacets: {},
          limit: PAGE_SIZE,
          offset,
          searchText: source.query ?? "Spain"
        }),
        signal: ctx.signal
      });

      const batch = payload.jobPostings ?? [];
      if (batch.length === 0) break;

      for (const item of batch) {
        if (!item.externalPath || !item.title) continue;
        collectedPaths.push({
          title: item.title,
          externalPath: item.externalPath,
          locationsText: item.locationsText
        });
        if (collectedPaths.length >= maxPostings) break;
      }

      offset += batch.length;
      if (batch.length < PAGE_SIZE) break;
      if (typeof payload.total === "number" && offset >= payload.total) break;
    }

    const offers: RawJobOffer[] = [];
    for (const item of collectedPaths) {
      const detailUrl = `${apiBase}${item.externalPath}`;
      try {
        const detail = await ctx.http.fetchJson<WorkdayDetailResponse>(detailUrl, {
          signal: ctx.signal
        });
        const info = detail.jobPostingInfo;
        if (!info) continue;

        const locations = [
          info.location,
          ...(info.additionalLocations ?? []),
          item.locationsText
        ].filter((v): v is string => Boolean(v && v.trim()));

        const applyUrl = info.externalUrl || `${webBase}${item.externalPath}`;
        const publishedAt =
          info.startDate && !Number.isNaN(Date.parse(info.startDate))
            ? new Date(info.startDate).toISOString()
            : undefined;

        offers.push({
          externalId: info.jobReqId || info.id || item.externalPath,
          title: info.title || item.title,
          company: source.company,
          locationsRaw: locations,
          descriptionHtml: info.jobDescription,
          scheduleRaw: info.timeType,
          workplaceRaw: info.remoteType,
          applicationChannel: "ats_web",
          applyUrl,
          publishedAt
        });
      } catch {
        // Si falla el detalle individual, degradamos con los datos básicos del listado
        offers.push({
          externalId: item.externalPath,
          title: item.title,
          company: source.company,
          locationsRaw: item.locationsText ? [item.locationsText] : [],
          applicationChannel: "ats_web",
          applyUrl: `${webBase}${item.externalPath}`
        });
      }
    }

    return offers;
  }
};
