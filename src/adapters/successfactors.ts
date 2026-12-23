import { load } from "cheerio";
import { AdapterError } from "../domain/errors.js";
import type { AdapterContext, JobSourceAdapter, JobSourceConfig, RawJobOffer } from "./types.js";

const HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export function parseSuccessFactorsBoard(board: string): { host: string; basePath: string } {
  const cleaned = board.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const [host, ...rest] = cleaned.split("/");
  if (!host || !HOST_RE.test(host)) {
    throw new AdapterError(
      "invalid_source",
      `El board de SuccessFactors debe ser un host válido (p. ej. "careers.empresa.com"), recibido: "${board}"`
    );
  }
  const basePath = rest.length > 0 ? `/${rest.join("/")}` : "";
  return { host: host.toLowerCase(), basePath };
}

/**
 * Conector para portales públicos SAP SuccessFactors RMK
 * (muy utilizado en grandes grupos españoles de alimentación, energía,
 * seguros, telecomunicaciones y servicios).
 */
export const successFactorsAdapter: JobSourceAdapter = {
  name: "successfactors",

  validateConfig(source: JobSourceConfig): void {
    parseSuccessFactorsBoard(source.board);
  },

  async fetchOffers(source: JobSourceConfig, ctx: AdapterContext): Promise<RawJobOffer[]> {
    const { host, basePath } = parseSuccessFactorsBoard(source.board);
    const maxPostings = source.maxPostings ?? ctx.maxPostings ?? 120;
    const locationQuery = encodeURIComponent(source.query ?? "Spain");

    const offers: RawJobOffer[] = [];
    const seenUrls = new Set<string>();
    let startRow = 0;

    while (offers.length < maxPostings) {
      const searchUrl = `https://${host}${basePath}/search/?q=&locationsearch=${locationQuery}&startrow=${startRow}`;
      const html = await ctx.http.fetchText(searchUrl, { signal: ctx.signal });
      const $ = load(html);

      const pageItems: Array<{ title: string; url: string; location: string }> = [];
      $("tr.data-row, li.job-tile").each((_, el) => {
        const link = $(el).find("a.jobTitle-link, a[href*='/job/']").first();
        const title = link.text().trim();
        const href = link.attr("href")?.trim();
        if (!title || !href) return;

        const url = href.startsWith("http")
          ? href
          : `https://${host}${href.startsWith("/") ? "" : "/"}${href}`;
        if (seenUrls.has(url)) return;
        seenUrls.add(url);

        const location = $(el)
          .find(".jobLocation, [data-testid='location']")
          .first()
          .text()
          .trim();

        pageItems.push({ title, url, location });
      });

      if (pageItems.length === 0) break;

      for (const item of pageItems) {
        if (offers.length >= maxPostings) break;
        const idMatch = /\/(\d+)\/?$/.exec(item.url);
        const externalId = idMatch?.[1] ?? item.url;

        let descriptionHtml: string | undefined;
        let publishedAt: string | undefined;

        try {
          const detailHtml = await ctx.http.fetchText(item.url, { signal: ctx.signal });
          const $d = load(detailHtml);
          descriptionHtml =
            $d("[itemprop='description'], .jobdescription").first().html() ?? undefined;
          const dateRaw =
            $d("meta[itemprop='datePosted']").attr("content") ??
            $d("[itemprop='datePosted']").first().text().trim();
          if (dateRaw && !Number.isNaN(Date.parse(dateRaw))) {
            publishedAt = new Date(dateRaw).toISOString();
          }
        } catch {
          // Conservamos los datos del listado si falla el detalle
        }

        offers.push({
          externalId,
          title: item.title,
          company: source.company,
          locationsRaw: item.location ? [item.location] : [],
          descriptionHtml,
          applicationChannel: "ats_web",
          applyUrl: item.url,
          publishedAt
        });
      }

      startRow += pageItems.length;
      if (pageItems.length < 10) break;
    }

    return offers;
  }
};
