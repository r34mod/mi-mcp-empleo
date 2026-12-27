import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "cheerio";
import { XMLParser } from "fast-xml-parser";
import { z } from "zod";
import { AdapterError } from "../domain/errors.js";
import {
  RawJobOfferFeedItemSchema,
  type AdapterContext,
  type JobSourceAdapter,
  type JobSourceConfig,
  type RawJobOffer
} from "./types.js";

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_"
});

interface SchemaOrgJobPosting {
  "@type"?: string | string[];
  identifier?: string | { value?: string };
  title?: string;
  description?: string;
  datePosted?: string;
  employmentType?: string | string[];
  hiringOrganization?: { name?: string };
  url?: string;
  jobLocation?:
    | {
        address?: {
          addressLocality?: string;
          addressRegion?: string;
          postalCode?: string;
        };
      }
    | Array<{
        address?: {
          addressLocality?: string;
          addressRegion?: string;
          postalCode?: string;
        };
      }>;
  baseSalary?: {
    currency?: string;
    value?: {
      minValue?: number;
      maxValue?: number;
      value?: number;
      unitText?: string;
    };
  };
}

function isJobPostingType(typeField: unknown): boolean {
  if (typeof typeField === "string") return typeField === "JobPosting";
  if (Array.isArray(typeField)) return typeField.includes("JobPosting");
  return false;
}

function extractJsonLdPostings(node: unknown, out: SchemaOrgJobPosting[]): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) extractJsonLdPostings(item, out);
    return;
  }
  const obj = node as Record<string, unknown>;
  if (isJobPostingType(obj["@type"])) {
    out.push(obj as SchemaOrgJobPosting);
  }
  if (Array.isArray(obj["@graph"])) {
    extractJsonLdPostings(obj["@graph"], out);
  }
}

export function parseJsonLdJobPostings(
  postings: SchemaOrgJobPosting[],
  fallbackCompany: string,
  fallbackUrl?: string
): RawJobOffer[] {
  const results: RawJobOffer[] = [];

  for (const job of postings) {
    if (!job.title) continue;
    const locations = Array.isArray(job.jobLocation)
      ? job.jobLocation
      : job.jobLocation
        ? [job.jobLocation]
        : [];
    const primaryAddr = locations[0]?.address;

    const idValue =
      typeof job.identifier === "string"
        ? job.identifier
        : job.identifier?.value ?? job.url ?? job.title;

    const employmentRaw = Array.isArray(job.employmentType)
      ? job.employmentType.join(" ")
      : job.employmentType;

    let salaryRaw: string | undefined;
    if (job.baseSalary?.value) {
      const { minValue, maxValue, value, unitText } = job.baseSalary.value;
      const period = unitText?.toLowerCase() === "month" ? "/mes" : "anual";
      if (minValue && maxValue) {
        salaryRaw = `${minValue} - ${maxValue} EUR ${period}`;
      } else if (value) {
        salaryRaw = `${value} EUR ${period}`;
      }
    }

    const publishedAt =
      job.datePosted && !Number.isNaN(Date.parse(job.datePosted))
        ? new Date(job.datePosted).toISOString()
        : undefined;

    results.push({
      externalId: String(idValue),
      title: job.title,
      company: job.hiringOrganization?.name || fallbackCompany,
      municipality: primaryAddr?.addressLocality,
      province: primaryAddr?.addressRegion,
      postalCode: primaryAddr?.postalCode,
      locationsRaw: [primaryAddr?.addressLocality, primaryAddr?.addressRegion].filter(
        (v): v is string => Boolean(v)
      ),
      descriptionHtml: job.description,
      scheduleRaw: employmentRaw,
      contractRaw: employmentRaw,
      salaryRaw,
      applicationChannel: "portal_externo",
      applyUrl: job.url ?? fallbackUrl,
      publishedAt
    });
  }

  return results;
}

export function parseRssOrAtomFeed(xmlText: string, fallbackCompany: string): RawJobOffer[] {
  const parsed = xmlParser.parse(xmlText) as Record<string, unknown>;
  const rssChannel = (parsed.rss as Record<string, unknown> | undefined)?.channel as
    | Record<string, unknown>
    | undefined;
  const atomFeed = parsed.feed as Record<string, unknown> | undefined;

  const rawItems = rssChannel?.item ?? atomFeed?.entry;
  if (!rawItems) return [];

  const items = Array.isArray(rawItems) ? rawItems : [rawItems];
  const offers: RawJobOffer[] = [];

  for (const entry of items as Array<Record<string, unknown>>) {
    const title = String(entry.title ?? "").trim();
    if (!title) continue;

    const rawLink =
      typeof entry.link === "string"
        ? entry.link
        : (entry.link as Record<string, unknown> | undefined)?.["@_href"];
    const applyUrl = typeof rawLink === "string" && /^https?:\/\//i.test(rawLink) ? rawLink : undefined;

    const guid =
      typeof entry.guid === "string"
        ? entry.guid
        : typeof entry.id === "string"
          ? entry.id
          : applyUrl ?? title;

    const descriptionHtml = String(
      entry.description ?? entry.summary ?? entry.content ?? ""
    ).trim();

    const dateStr = String(entry.pubDate ?? entry.updated ?? entry.published ?? "").trim();
    const publishedAt =
      dateStr && !Number.isNaN(Date.parse(dateStr)) ? new Date(dateStr).toISOString() : undefined;

    const category =
      typeof entry.category === "string" ? entry.category : undefined;

    offers.push({
      externalId: String(guid),
      title,
      company: fallbackCompany,
      category,
      locationsRaw: [
        typeof entry.location === "string" ? entry.location : "",
        title
      ].filter(Boolean),
      descriptionHtml: descriptionHtml || undefined,
      applicationChannel: "portal_externo",
      applyUrl,
      publishedAt
    });
  }

  return offers;
}

function loadLocalFile(board: string, baseDir?: string): string {
  const filePath = board.startsWith("file://")
    ? fileURLToPath(board)
    : isAbsolute(board)
      ? board
      : resolve(baseDir ?? process.cwd(), board);

  try {
    return readFileSync(filePath, "utf8");
  } catch (err) {
    throw new AdapterError(
      "adapter_error",
      `No se pudo leer el feed local "${filePath}": ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

/**
 * Conector genérico para feeds y portales públicos en España:
 * - JSON local o remoto con ofertas estructuradas (ideal para pruebas, portales municipales o CSV->JSON)
 * - Páginas HTML con microdatos JSON-LD (`schema.org/JobPosting`)
 * - Feeds RSS / Atom / XML públicos (portales autonómicos, colegios, ayuntamientos, bolsas de empleo)
 */
export const genericFeedAdapter: JobSourceAdapter = {
  name: "generic-feed",

  validateConfig(source: JobSourceConfig): void {
    const board = source.board.trim();
    if (!board) {
      throw new AdapterError("invalid_source", "generic-feed requiere una URL o ruta de archivo en 'board'.");
    }
  },

  async fetchOffers(source: JobSourceConfig, ctx: AdapterContext): Promise<RawJobOffer[]> {
    const board = source.board.trim();
    const isRemote = /^https?:\/\//i.test(board);
    const content = isRemote
      ? await ctx.http.fetchText(board, { signal: ctx.signal })
      : loadLocalFile(board, ctx.baseDir);

    const trimmed = content.trim();
    const maxPostings = source.maxPostings ?? ctx.maxPostings ?? 200;

    // 1. JSON (array de ofertas o documento JSON-LD)
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      const json = JSON.parse(trimmed) as unknown;

      // Comprobamos si es schema.org/JobPosting
      const ldPostings: SchemaOrgJobPosting[] = [];
      extractJsonLdPostings(json, ldPostings);
      if (ldPostings.length > 0) {
        return parseJsonLdJobPostings(ldPostings, source.company, isRemote ? board : undefined).slice(
          0,
          maxPostings
        );
      }

      // Si no es JSON-LD, validamos como feed JSON nativo (array o { offers|jobs|results|items: [...] })
      const obj = typeof json === "object" && json !== null ? (json as Record<string, unknown>) : null;
      const list = Array.isArray(json)
        ? json
        : Array.isArray(obj?.offers)
          ? obj.offers
          : Array.isArray(obj?.jobs)
            ? obj.jobs
            : Array.isArray(obj?.results)
              ? obj.results
              : Array.isArray(obj?.items)
                ? obj.items
                : null;

      if (!list) {
        throw new AdapterError(
          "adapter_error",
          `El JSON de "${board}" no contiene JobPosting JSON-LD ni un array de ofertas.`
        );
      }

      return z.array(RawJobOfferFeedItemSchema).parse(list).slice(0, maxPostings);
    }

    // 2. XML / RSS / Atom
    if (trimmed.startsWith("<?xml") || /^<(?:rss|feed)\b/i.test(trimmed)) {
      return parseRssOrAtomFeed(trimmed, source.company).slice(0, maxPostings);
    }

    // 3. HTML con bloques <script type="application/ld+json">
    const $ = load(trimmed);
    const ldPostings: SchemaOrgJobPosting[] = [];
    $('script[type="application/ld+json"]').each((_, el) => {
      try {
        extractJsonLdPostings(JSON.parse($(el).text()), ldPostings);
      } catch {
        // Ignoramos scripts JSON-LD no válidos
      }
    });

    return parseJsonLdJobPostings(ldPostings, source.company, isRemote ? board : undefined).slice(
      0,
      maxPostings
    );
  }
};
