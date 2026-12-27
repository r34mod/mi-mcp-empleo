import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { JobLocation } from "../domain/job-offer.js";
import { PROVINCE_BY_CODE, SPANISH_PROVINCES } from "../domain/taxonomy.js";

const MunicipalityEntrySchema = z.object({
  name: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  province: z.string().min(1),
  provinceCode: z.string().regex(/^\d{2}$/),
  postalCode: z.string().regex(/^\d{5}$/),
  lat: z.number(),
  lon: z.number()
});

export type MunicipalityEntry = z.infer<typeof MunicipalityEntrySchema>;

export function normalizeGeoText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’\-_,./()]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface LocationInput {
  rawText?: string;
  postalCode?: string;
  municipality?: string;
  province?: string;
}

export class SpanishGeoResolver {
  private readonly municipalities: MunicipalityEntry[];
  private readonly byName = new Map<string, MunicipalityEntry>();
  private readonly byPostalCode = new Map<string, MunicipalityEntry>();
  private readonly capitalByProvinceCode = new Map<string, MunicipalityEntry>();
  private readonly provinceCodeByName = new Map<string, string>();

  constructor(entries: MunicipalityEntry[]) {
    this.municipalities = entries;

    for (const province of SPANISH_PROVINCES) {
      this.provinceCodeByName.set(normalizeGeoText(province.name), province.code);
      for (const alias of province.aliases) {
        this.provinceCodeByName.set(normalizeGeoText(alias), province.code);
      }
    }

    for (const entry of entries) {
      this.byPostalCode.set(entry.postalCode, entry);

      const keys = [entry.name, ...entry.aliases].map(normalizeGeoText);
      for (const key of keys) {
        if (!this.byName.has(key)) {
          this.byName.set(key, entry);
        }
      }

      // La primera entrada con CP terminado en 001 (o la primera de la provincia) actúa como capital/centroide
      if (!this.capitalByProvinceCode.has(entry.provinceCode) || entry.postalCode.endsWith("001")) {
        this.capitalByProvinceCode.set(entry.provinceCode, entry);
      }
    }
  }

  static fromFile(filePath: string): SpanishGeoResolver {
    const raw = JSON.parse(readFileSync(filePath, "utf8"));
    const entries = z.array(MunicipalityEntrySchema).parse(raw);
    return new SpanishGeoResolver(entries);
  }

  static fromDefaultDataset(): SpanishGeoResolver {
    const filePath = fileURLToPath(new URL("../../data/geo/municipios-es.json", import.meta.url));
    return SpanishGeoResolver.fromFile(filePath);
  }

  extractPostalCode(text?: string): string | undefined {
    if (!text) return undefined;
    const match = /\b(0[1-9]|[1-4]\d|5[0-2])\d{3}\b/.exec(text);
    return match?.[0];
  }

  resolveProvinceCode(nameOrCode?: string): string | undefined {
    if (!nameOrCode) return undefined;
    const trimmed = nameOrCode.trim();
    if (/^(0[1-9]|[1-4]\d|5[0-2])$/.test(trimmed)) {
      return trimmed;
    }
    return this.provinceCodeByName.get(normalizeGeoText(trimmed));
  }

  sanitizePostalCode(raw?: string): string | undefined {
    if (!raw) return undefined;
    const trimmed = raw.trim();
    if (/^(0[1-9]|[1-4]\d|5[0-2])\d{3}$/.test(trimmed)) {
      return trimmed;
    }
    if (/^[1-9]\d{3}$/.test(trimmed)) {
      const padded = `0${trimmed}`;
      if (/^0[1-9]\d{3}$/.test(padded)) {
        return padded;
      }
    }
    return this.extractPostalCode(trimmed);
  }

  resolve(input: LocationInput): JobLocation | undefined {
    const detectedCp =
      this.sanitizePostalCode(input.postalCode) || this.extractPostalCode(input.rawText);

    // 1. Coincidencia exacta por código postal de 5 dígitos
    if (detectedCp && /^\d{5}$/.test(detectedCp)) {
      const exactCp = this.byPostalCode.get(detectedCp);
      if (exactCp) {
        return this.toJobLocation(exactCp, detectedCp, input.rawText);
      }
    }

    // 2. Coincidencia por municipio explícito
    if (input.municipality) {
      const exactMun = this.byName.get(normalizeGeoText(input.municipality));
      if (exactMun) {
        return this.toJobLocation(exactMun, detectedCp ?? exactMun.postalCode, input.rawText);
      }
    }

    // 3. Búsqueda de municipios dentro de rawText (priorizando nombres más largos primero)
    if (input.rawText) {
      const normRaw = ` ${normalizeGeoText(input.rawText)} `;
      let bestMatch: MunicipalityEntry | undefined;
      let bestLength = 0;

      for (const [key, entry] of this.byName.entries()) {
        if (key.length > bestLength && normRaw.includes(` ${key} `)) {
          bestMatch = entry;
          bestLength = key.length;
        }
      }

      if (bestMatch) {
        return this.toJobLocation(bestMatch, detectedCp ?? bestMatch.postalCode, input.rawText);
      }
    }

    // 4. Fallback por prefijo de 2 dígitos del código postal o provincia explícita/en texto
    let provinceCode =
      (detectedCp && /^\d{5}$/.test(detectedCp) ? detectedCp.slice(0, 2) : undefined) ??
      this.resolveProvinceCode(input.province);

    if (!provinceCode && input.rawText) {
      const normRaw = ` ${normalizeGeoText(input.rawText)} `;
      for (const [provKey, code] of this.provinceCodeByName.entries()) {
        if (normRaw.includes(` ${provKey} `)) {
          provinceCode = code;
          break;
        }
      }
    }

    if (provinceCode) {
      const provinceInfo = PROVINCE_BY_CODE.get(provinceCode);
      const capital = this.capitalByProvinceCode.get(provinceCode);
      if (provinceInfo && capital) {
        return {
          postalCode: detectedCp && /^\d{5}$/.test(detectedCp) ? detectedCp : capital.postalCode,
          municipality: input.municipality?.trim() || capital.name,
          province: provinceInfo.name,
          provinceCode: provinceInfo.code,
          autonomousCommunity: provinceInfo.autonomousCommunity,
          coordinates: { lat: capital.lat, lon: capital.lon },
          rawText: input.rawText
        };
      }
    }

    return undefined;
  }

  getAllMunicipalities(): readonly MunicipalityEntry[] {
    return this.municipalities;
  }

  private toJobLocation(
    entry: MunicipalityEntry,
    postalCode: string,
    rawText?: string
  ): JobLocation {
    const provinceInfo = PROVINCE_BY_CODE.get(entry.provinceCode);
    const validPostalCode = /^\d{5}$/.test(postalCode) ? postalCode : entry.postalCode;
    return {
      postalCode: validPostalCode,
      municipality: entry.name,
      province: provinceInfo?.name ?? entry.province,
      provinceCode: entry.provinceCode,
      autonomousCommunity: provinceInfo?.autonomousCommunity,
      coordinates: { lat: entry.lat, lon: entry.lon },
      rawText
    };
  }
}

let defaultResolver: SpanishGeoResolver | undefined;

export function getDefaultGeoResolver(): SpanishGeoResolver {
  defaultResolver ??= SpanishGeoResolver.fromDefaultDataset();
  return defaultResolver;
}
