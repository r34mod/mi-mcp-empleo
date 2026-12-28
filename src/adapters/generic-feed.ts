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

function extractTeamtailorLocations(entry: Record<string, unknown>): {
  municipality?: string;
  postalCode?: string;
  locationsRaw: string[];
} {
  const ttLocations = entry["tt:locations"] as Record<string, unknown> | undefined;
  const rawLoc = ttLocations?.["tt:location"];
  const list = Array.isArray(rawLoc) ? rawLoc : rawLoc ? [rawLoc] : [];
  const locationsRaw: string[] = [];
  let municipality: string | undefined;
  let postalCode: string | undefined;

  for (const loc of list as Array<Record<string, unknown>>) {
    const city = typeof loc?.["tt:city"] === "string" ? loc["tt:city"].trim() : "";
    const name = typeof loc?.["tt:name"] === "string" ? loc["tt:name"].trim() : "";
    const zipRaw = loc?.["tt:zip"] !== undefined && loc?.["tt:zip"] !== null ? String(loc["tt:zip"]).trim() : "";
    if (!municipality && city) municipality = city;
    if (!postalCode && /^\d{5}$/.test(zipRaw)) postalCode = zipRaw;
    if (city) locationsRaw.push(city);
    if (name) locationsRaw.push(name);
  }

  return { municipality, postalCode, locationsRaw };
}

function mapTeamtailorRemoteStatus(raw: unknown): "presencial" | "hibrido" | "remoto" | undefined {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (value === "fully" || value === "remote") return "remoto";
  if (value === "hybrid") return "hibrido";
  if (value === "none" || value === "onsite") return "presencial";
  return undefined;
}

function isSpanishOpenDataJobRecord(item: unknown): item is Record<string, unknown> {
  if (!item || typeof item !== "object") return false;
  const rec = item as Record<string, unknown>;
  return typeof rec.titulo === "string" && (typeof rec.provincia === "string" || typeof rec.enlace_al_contenido === "string");
}

export function parseSpanishOpenDataRecords(
  items: Array<Record<string, unknown>>,
  fallbackCompany: string,
  fallbackUrl?: string
): RawJobOffer[] {
  const offers: RawJobOffer[] = [];
  for (const rec of items) {
    const title = String(rec.titulo ?? "").trim();
    if (!title) continue;

    const id = String(rec.identificador ?? rec.id ?? rec.enlace_al_contenido ?? title).trim();
    const province = typeof rec.provincia === "string" && rec.provincia.trim() ? rec.provincia.trim() : undefined;
    const municipality =
      typeof rec.localidad_asset0 === "string" && rec.localidad_asset0.trim()
        ? rec.localidad_asset0.trim()
        : typeof rec.localidad === "string" && rec.localidad.trim()
          ? rec.localidad.trim()
          : typeof rec.municipio === "string" && rec.municipio.trim()
            ? rec.municipio.trim()
            : undefined;
    const descriptionParts = [
      typeof rec.descripcion === "string" ? rec.descripcion : "",
      typeof rec.requisitos_necesarios === "string" ? rec.requisitos_necesarios : "",
      typeof rec.informacion_adicional === "string" ? rec.informacion_adicional : ""
    ].filter((v) => v.trim().length > 0);
    const descriptionHtml = descriptionParts.length > 0 ? descriptionParts.join("\n") : undefined;
    const applyUrl =
      typeof rec.enlace_al_contenido === "string" && /^https?:\/\//i.test(rec.enlace_al_contenido)
        ? rec.enlace_al_contenido
        : fallbackUrl;
    const dateRaw = String(
      rec.fecha_publicacion ?? rec.fecha_de_inicio ?? rec.actualizacionmetadatos ?? ""
    ).trim();
    const publishedAt =
      dateRaw && !Number.isNaN(Date.parse(dateRaw)) ? new Date(dateRaw).toISOString() : undefined;
    const org =
      typeof rec.organismo_gestor === "string" && rec.organismo_gestor.trim()
        ? rec.organismo_gestor.trim()
        : undefined;

    offers.push({
      externalId: id,
      title,
      company: org || fallbackCompany,
      municipality,
      province,
      locationsRaw: [municipality, province, org].filter((v): v is string => Boolean(v)),
      descriptionHtml,
      applicationChannel: "portal_externo",
      applyUrl,
      publishedAt
    });
  }
  return offers;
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

    const rssCategories = Array.isArray(entry.category)
      ? entry.category.map((c) => String(c ?? "").trim()).filter(Boolean)
      : typeof entry.category === "string" && entry.category.trim()
        ? [entry.category.trim()]
        : [];
    const ttDepartment = typeof entry["tt:department"] === "string" ? entry["tt:department"].trim() : undefined;
    const ttRole = typeof entry["tt:role"] === "string" ? entry["tt:role"].trim() : undefined;
    const category =
      rssCategories.length > 0
        ? rssCategories.slice(0, 3).join(" / ")
        : [ttDepartment, ttRole].filter(Boolean).join(" / ") || undefined;

    const ttLoc = extractTeamtailorLocations(entry);
    const workplaceHint = mapTeamtailorRemoteStatus(entry.remoteStatus);

    offers.push({
      externalId: String(guid),
      title,
      company: fallbackCompany,
      category,
      municipality: ttLoc.municipality,
      postalCode: ttLoc.postalCode,
      locationsRaw: [
        title,
        typeof entry.location === "string" ? entry.location : "",
        ...ttLoc.locationsRaw,
        ...rssCategories
      ].filter(Boolean),
      descriptionHtml: descriptionHtml || undefined,
      workplaceHint,
      applicationChannel: ttLoc.locationsRaw.length > 0 ? "ats_web" : "portal_externo",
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

      if (list.length > 0 && isSpanishOpenDataJobRecord(list[0])) {
        return parseSpanishOpenDataRecords(
          list.filter(isSpanishOpenDataJobRecord),
          source.company,
          isRemote ? board : undefined
        ).slice(0, maxPostings);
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
