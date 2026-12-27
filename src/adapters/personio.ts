import { XMLParser } from "fast-xml-parser";
import { AdapterError } from "../domain/errors.js";
import { normalizeGeoText } from "../geo/resolver.js";
import type { AdapterContext, JobSourceAdapter, JobSourceConfig, RawJobOffer } from "./types.js";

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_"
});

const SUBDOMAIN_RE = /^[a-z0-9][a-z0-9-]{1,62}$/i;
const PERSONIO_HOST_RE = /^[a-z0-9][a-z0-9-]{1,62}\.jobs\.personio\.(?:de|com)$/i;

export function parsePersonioHost(board: string): string {
  const cleaned = board
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .toLowerCase();

  if (PERSONIO_HOST_RE.test(cleaned)) {
    return cleaned;
  }
  if (SUBDOMAIN_RE.test(cleaned)) {
    return `${cleaned}.jobs.personio.de`;
  }
  throw new AdapterError(
    "invalid_source",
    `El board de Personio debe ser "<empresa>" o "<empresa>.jobs.personio.de", recibido: "${board}"`
  );
}

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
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

export function parsePersonioXml(
  xmlText: string,
  host: string,
  fallbackCompany: string,
  locationQuery?: string
): RawJobOffer[] {
  const parsed = xmlParser.parse(xmlText) as Record<string, unknown>;
  const root = (parsed["workzag-jobs"] ?? parsed.positions ?? {}) as Record<string, unknown>;
  const positions = asArray(root.position as Record<string, unknown> | Array<Record<string, unknown>>);

  const offers: RawJobOffer[] = [];
  for (const pos of positions) {
    const id = String(pos.id ?? "").trim();
    const title = String(pos.name ?? "").trim();
    if (!id || !title) continue;

    const additionalOfficesObj = pos.additionalOffices as Record<string, unknown> | undefined;
    const locations = [
      typeof pos.office === "string" ? pos.office : undefined,
      ...asArray(additionalOfficesObj?.office as string | string[] | undefined)
    ].filter((v): v is string => Boolean(v && v.trim()));

    if (!matchesLocationFilter(locations, locationQuery)) {
      continue;
    }

    const descContainer = pos.jobDescriptions as Record<string, unknown> | undefined;
    const descItems = asArray(
      descContainer?.jobDescription as Record<string, unknown> | Array<Record<string, unknown>>
    );
    const descriptionHtml = descItems
      .map((item) => {
        const heading = typeof item.name === "string" ? `<h3>${item.name}</h3>` : "";
        const body = typeof item.value === "string" ? item.value : "";
        return `${heading}${body}`;
      })
      .filter(Boolean)
      .join("\n");

    const createdRaw = String(pos.createdAt ?? "").trim();
    const publishedAt =
      createdRaw && !Number.isNaN(Date.parse(createdRaw))
        ? new Date(createdRaw).toISOString()
        : undefined;

    offers.push({
      externalId: id,
      title,
      company:
        typeof pos.subcompany === "string" && pos.subcompany.trim()
          ? pos.subcompany.trim()
          : fallbackCompany,
      category:
        typeof pos.department === "string"
          ? pos.department
          : typeof pos.recruitingCategory === "string"
            ? pos.recruitingCategory
            : undefined,
      locationsRaw: locations,
      descriptionHtml: descriptionHtml || undefined,
      scheduleRaw: typeof pos.schedule === "string" ? pos.schedule : undefined,
      contractRaw: typeof pos.employmentType === "string" ? pos.employmentType : undefined,
      applicationChannel: "ats_web",
      applyUrl: `https://${host}/job/${encodeURIComponent(id)}`,
      publishedAt
    });
  }

  return offers;
}

/**
 * Conector para feeds XML públicos de Personio (`https://<empresa>.jobs.personio.de/xml?language=es`),
 * ampliamente usado por pymes y medianas empresas en España en todos los sectores.
 */
export const personioAdapter: JobSourceAdapter = {
  name: "personio",

  validateConfig(source: JobSourceConfig): void {
    parsePersonioHost(source.board);
  },

  async fetchOffers(source: JobSourceConfig, ctx: AdapterContext): Promise<RawJobOffer[]> {
    const host = parsePersonioHost(source.board);
    const maxPostings = source.maxPostings ?? ctx.maxPostings ?? 200;
    const xmlUrl = `https://${host}/xml?language=es`;

    const xml = await ctx.http.fetchText(xmlUrl, { signal: ctx.signal });
    return parsePersonioXml(xml, host, source.company, source.query).slice(0, maxPostings);
  }
};
