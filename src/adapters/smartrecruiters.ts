import { AdapterError } from "../domain/errors.js";
import type { AdapterContext, JobSourceAdapter, JobSourceConfig, RawJobOffer } from "./types.js";

interface SmartRecruitersPosting {
  id?: string;
  uuid?: string;
  name?: string;
  ref?: string;
  releasedDate?: string;
  location?: {
    city?: string;
    region?: string;
    country?: string;
    postalCode?: string;
    remote?: boolean;
    hybrid?: boolean;
    fullLocation?: string;
  };
  department?: { label?: string };
  typeOfEmployment?: { label?: string };
  company?: { name?: string };
}

interface SmartRecruitersListResponse {
  totalFound?: number;
  offset?: number;
  limit?: number;
  content?: SmartRecruitersPosting[];
}

interface SmartRecruitersDetailResponse {
  jobAd?: {
    sections?: {
      companyDescription?: { text?: string };
      jobDescription?: { text?: string };
      qualifications?: { text?: string };
      additionalInformation?: { text?: string };
    };
  };
  applyUrl?: string;
}

const COMPANY_ID_RE = /^[a-z0-9][a-z0-9._-]{1,80}$/i;

export function parseSmartRecruitersBoard(board: string): {
  companyId: string;
  country: string;
} {
  const parts = board
    .trim()
    .replace(/^https?:\/\/careers\.smartrecruiters\.com\//i, "")
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean);

  const companyId = parts[0] ?? "";
  const country = (parts[1] ?? "es").toLowerCase();

  if (!COMPANY_ID_RE.test(companyId)) {
    throw new AdapterError(
      "invalid_source",
      `El board de SmartRecruiters debe tener formato "<CompanyIdentifier>" o "<CompanyIdentifier>/es", recibido: "${board}"`
    );
  }
  if (!/^[a-z]{2}$/.test(country)) {
    throw new AdapterError(
      "invalid_source",
      `Código de país SmartRecruiters inválido "${country}" (esperado p. ej. "es")`
    );
  }
  return { companyId, country };
}

/**
 * Conector para la Posting API pública de SmartRecruiters
 * (`https://api.smartrecruiters.com/v1/companies/<company>/postings?country=es`),
 * utilizada por grandes empleadores con presencia nacional en España (Bosch, Skechers, etc.).
 */
export const smartRecruitersAdapter: JobSourceAdapter = {
  name: "smartrecruiters",

  validateConfig(source: JobSourceConfig): void {
    parseSmartRecruitersBoard(source.board);
  },

  async fetchOffers(source: JobSourceConfig, ctx: AdapterContext): Promise<RawJobOffer[]> {
    const { companyId, country } = parseSmartRecruitersBoard(source.board);
    const maxPostings = source.maxPostings ?? ctx.maxPostings ?? 100;
    const pageSize = Math.min(100, maxPostings);

    const collected: SmartRecruitersPosting[] = [];
    let offset = 0;

    while (collected.length < maxPostings) {
      const params = new URLSearchParams({
        country,
        limit: String(pageSize),
        offset: String(offset)
      });
      if (source.query?.trim()) {
        params.set("q", source.query.trim());
      }

      const url = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(companyId)}/postings?${params.toString()}`;
      const data = await ctx.http.fetchJson<SmartRecruitersListResponse>(url, { signal: ctx.signal });
      const batch = data.content ?? [];
      if (batch.length === 0) break;

      for (const item of batch) {
        if (!item.id || !item.name) continue;
        collected.push(item);
        if (collected.length >= maxPostings) break;
      }

      offset += batch.length;
      if (batch.length < pageSize) break;
      if (typeof data.totalFound === "number" && offset >= data.totalFound) break;
    }

    const offers: RawJobOffer[] = [];
    for (const item of collected) {
      let descriptionHtml: string | undefined;
      let applyUrl = `https://jobs.smartrecruiters.com/${companyId}/${item.id}`;

      // Enriquecemos con el detalle oficial si está disponible (respetando throttling de PoliteHttpClient)
      if (item.ref && collected.length <= 40) {
        try {
          const detail = await ctx.http.fetchJson<SmartRecruitersDetailResponse>(item.ref, {
            signal: ctx.signal
          });
          const sections = detail.jobAd?.sections;
          const parts = [
            sections?.jobDescription?.text,
            sections?.qualifications?.text,
            sections?.additionalInformation?.text
          ].filter((s): s is string => Boolean(s && s.trim()));
          if (parts.length > 0) {
            descriptionHtml = parts.join("\n");
          }
          if (detail.applyUrl) {
            applyUrl = detail.applyUrl;
          }
        } catch {
          // Degradamos limpiamente a los metadatos del listado
        }
      }

      const loc = item.location;
      const locationsRaw = [loc?.fullLocation, loc?.city, loc?.region].filter(
        (v): v is string => Boolean(v && v.trim())
      );

      const workplaceHint = loc?.remote ? "remoto" : loc?.hybrid ? "hibrido" : undefined;
      const publishedAt =
        item.releasedDate && !Number.isNaN(Date.parse(item.releasedDate))
          ? new Date(item.releasedDate).toISOString()
          : undefined;

      offers.push({
        externalId: String(item.id),
        title: item.name!.trim(),
        company: item.company?.name?.trim() || source.company,
        category: item.department?.label,
        municipality: loc?.city?.trim() || undefined,
        province: loc?.region?.trim() || undefined,
        postalCode: loc?.postalCode?.trim() || undefined,
        locationsRaw,
        descriptionHtml,
        scheduleRaw: item.typeOfEmployment?.label,
        contractRaw: item.typeOfEmployment?.label,
        workplaceHint,
        applicationChannel: "ats_web",
        applyUrl,
        publishedAt
      });
    }

    return offers;
  }
};
