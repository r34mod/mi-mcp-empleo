import { load } from "cheerio";
import { AdapterError } from "../domain/errors.js";
import type { AdapterContext, JobSourceAdapter, JobSourceConfig, RawJobOffer } from "./types.js";

interface TalentClueBoardSpec {
  tenantHost: string;
  clientId: string;
}

const OPEN_APPLICATION_RE =
  /^(?:trabaja con nosotros|candidatura espont[aá]nea|autocandidatura|env[ií]a(?:nos)? tu cv|bolsa de empleo)\b/i;

export function parseTalentClueBoard(board: string): TalentClueBoardSpec {
  const match = /^([a-z0-9-]+)\/([0-9a-f]{32}|\d{4,12})$/i.exec(board.trim());
  if (!match) {
    throw new AdapterError(
      "invalid_source",
      `El board de TalentClue debe tener formato "<tenant>/<clientId>", recibido: "${board}"`
    );
  }
  return {
    tenantHost: `${match[1]!.toLowerCase()}.talentclue.com`,
    clientId: match[2]!.toLowerCase()
  };
}

/**
 * Conector para TalentClue (muy extendido en retail, restauración, clínicas,
 * hoteles y cadenas de supermercados en España).
 */
export const talentClueAdapter: JobSourceAdapter = {
  name: "talentclue",

  validateConfig(source: JobSourceConfig): void {
    parseTalentClueBoard(source.board);
  },

  async fetchOffers(source: JobSourceConfig, ctx: AdapterContext): Promise<RawJobOffer[]> {
    const spec = parseTalentClueBoard(source.board);
    const maxPostings = source.maxPostings ?? ctx.maxPostings ?? 150;
    const listUrl = `https://careers.talentclue.com/es/company/${spec.clientId}/jsoffers/modal?op=1`;

    const html = await ctx.http.fetchText(listUrl, { signal: ctx.signal });
    const $ = load(html);

    // Mapeamos los encabezados de columna dinámicos del widget
    const headers: string[] = [];
    $("table thead th, table tr:first-child th").each((_, el) => {
      headers.push($(el).text().trim().toLowerCase());
    });

    const findColIndex = (re: RegExp) => headers.findIndex((h) => re.test(h));
    const colCity = findColIndex(/localidad|localitat|ciudad|city/);
    const colProvince = findColIndex(/provincia|prov[ií]ncia|region/);
    const colDepartment = findColIndex(/departament|categor|[aá]rea/);

    const rows: Array<{
      externalId: string;
      title: string;
      url: string;
      municipality?: string;
      province?: string;
      category?: string;
    }> = [];

    $("table tbody tr").each((_, tr) => {
      if (rows.length >= maxPostings) return;
      const cells = $(tr).find("td");
      const link = $(tr).find("a[href*='/job/']").first();
      const title = link.text().trim();
      const href = link.attr("href")?.trim();
      if (!title || !href || OPEN_APPLICATION_RE.test(title)) return;

      const resolvedUrl = href.startsWith("http")
        ? href
        : `https://${spec.tenantHost}${href.startsWith("/") ? "" : "/"}${href}`;

      const idMatch = /\/job\/(\d+)/.exec(resolvedUrl);
      const externalId = idMatch?.[1] ?? resolvedUrl;

      const municipality =
        colCity >= 0 ? cells.eq(colCity).text().trim() || undefined : undefined;
      const province =
        colProvince >= 0 ? cells.eq(colProvince).text().trim() || undefined : undefined;
      const category =
        colDepartment >= 0 ? cells.eq(colDepartment).text().trim() || undefined : undefined;

      rows.push({ externalId, title, url: resolvedUrl, municipality, province, category });
    });

    const offers: RawJobOffer[] = [];
    for (const row of rows) {
      let descriptionHtml: string | undefined;
      let publishedAt: string | undefined;

      try {
        const detailHtml = await ctx.http.fetchText(row.url, { signal: ctx.signal });
        const $d = load(detailHtml);

        const blocks: string[] = [];
        $d(".description-block, [itemprop='description']").each((_, el) => {
          const content = $d(el).html();
          if (content) blocks.push(content);
        });
        if (blocks.length > 0) {
          descriptionHtml = blocks.join("\n");
        }

        // Intentamos leer JSON-LD si la página lo incluye
        $d('script[type="application/ld+json"]').each((_, el) => {
          try {
            const parsed = JSON.parse($d(el).text());
            if (parsed?.["@type"] === "JobPosting") {
              if (!descriptionHtml && typeof parsed.description === "string") {
                descriptionHtml = parsed.description;
              }
              if (typeof parsed.datePosted === "string" && !Number.isNaN(Date.parse(parsed.datePosted))) {
                publishedAt = new Date(parsed.datePosted).toISOString();
              }
            }
          } catch {
            // Ignoramos bloques JSON-LD malformados
          }
        });
      } catch {
        // Conservamos los datos de tabla si la página de detalle falla
      }

      offers.push({
        externalId: row.externalId,
        title: row.title,
        company: source.company,
        category: row.category,
        municipality: row.municipality,
        province: row.province,
        locationsRaw: [row.municipality, row.province].filter((v): v is string => Boolean(v)),
        descriptionHtml,
        applicationChannel: "ats_web",
        applyUrl: row.url,
        publishedAt
      });
    }

    return offers;
  }
};
