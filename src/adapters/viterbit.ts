import { load } from "cheerio";
import { AdapterError } from "../domain/errors.js";
import type { AdapterContext, JobSourceAdapter, JobSourceConfig, RawJobOffer } from "./types.js";

function resolveViterbitBaseUrl(board: string): string {
  const trimmed = board.trim();
  if (!trimmed) {
    throw new AdapterError("invalid_source", "El board de Viterbit no puede estar vacío.");
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    return parsed.href.replace(/\/+$/, "");
  } catch {
    throw new AdapterError(
      "invalid_source",
      `URL/host de Viterbit inválido: "${board}"`
    );
  }
}

/**
 * Conector para portales públicos de Viterbit (ATS español muy usado por
 * pymes, consultoras, seguridad, retail y clínicas).
 * Extrae listados desde el HTML público y metadatos schema.org/JobPosting.
 */
export const viterbitAdapter: JobSourceAdapter = {
  name: "viterbit",

  validateConfig(source: JobSourceConfig): void {
    resolveViterbitBaseUrl(source.board);
  },

  async fetchOffers(source: JobSourceConfig, ctx: AdapterContext): Promise<RawJobOffer[]> {
    const baseUrl = resolveViterbitBaseUrl(source.board);
    const maxPostings = source.maxPostings ?? ctx.maxPostings ?? 100;

    const html = await ctx.http.fetchText(baseUrl, { signal: ctx.signal });
    const $ = load(html);

    const jobUrls = new Map<string, string>();
    $("a[href]").each((_, el) => {
      const href = $(el).attr("href")?.trim();
      const label = $(el).text().trim();
      if (!href || !label) return;
      if (/\/(?:jobs|offers|ofertas|vacantes|o)\/[^/?#]+/i.test(href)) {
        const absUrl = new URL(href, `${baseUrl}/`).href;
        if (!jobUrls.has(absUrl)) {
          jobUrls.set(absUrl, label);
        }
      }
    });

    const offers: RawJobOffer[] = [];
    for (const [url, fallbackTitle] of jobUrls.entries()) {
      if (offers.length >= maxPostings) break;

      let title = fallbackTitle;
      let descriptionHtml: string | undefined;
      let municipality: string | undefined;
      let province: string | undefined;
      let postalCode: string | undefined;
      let publishedAt: string | undefined;

      try {
        const detailHtml = await ctx.http.fetchText(url, { signal: ctx.signal });
        const $d = load(detailHtml);

        $d('script[type="application/ld+json"]').each((_, el) => {
          try {
            const parsed = JSON.parse($d(el).text());
            const items = Array.isArray(parsed) ? parsed : [parsed];
            const job = items.find((x) => x?.["@type"] === "JobPosting");
            if (!job) return;
            if (typeof job.title === "string") title = job.title;
            if (typeof job.description === "string") descriptionHtml = job.description;
            if (typeof job.datePosted === "string" && !Number.isNaN(Date.parse(job.datePosted))) {
              publishedAt = new Date(job.datePosted).toISOString();
            }
            const addr = job.jobLocation?.address ?? job.jobLocation?.[0]?.address;
            if (addr) {
              municipality = addr.addressLocality ?? municipality;
              province = addr.addressRegion ?? province;
              postalCode = addr.postalCode ?? postalCode;
            }
          } catch {
            // Ignoramos JSON-LD inválido
          }
        });

        if (!descriptionHtml) {
          descriptionHtml = $d("main, article, .job-description").first().html() ?? undefined;
        }
      } catch {
        // Conservamos datos mínimos del enlace si el detalle falla
      }

      const slug = new URL(url).pathname.replace(/\/+$/, "").split("/").pop() || url;
      offers.push({
        externalId: slug,
        title,
        company: source.company,
        municipality,
        province,
        postalCode,
        locationsRaw: [municipality, province].filter((v): v is string => Boolean(v)),
        descriptionHtml,
        applicationChannel: "ats_web",
        applyUrl: url,
        publishedAt
      });
    }

    return offers;
  }
};
