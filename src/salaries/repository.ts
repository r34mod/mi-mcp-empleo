import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Sector } from "../domain/taxonomy.js";
import { normalizeGeoText } from "../geo/resolver.js";
import { CollectiveAgreementSchema, type AgreementCategory, type CollectiveAgreement } from "./schema.js";

export interface ConventionLookupFilters {
  sector?: Sector;
  query?: string;
  province?: string;
  category?: string;
}

export interface ConventionLookupMatch {
  agreement: CollectiveAgreement;
  matchedCategories: AgreementCategory[];
}

export class ConventionRepository {
  private readonly agreements: CollectiveAgreement[];

  constructor(agreements: CollectiveAgreement[]) {
    this.agreements = agreements;
  }

  static fromDirectory(directoryPath?: string): ConventionRepository {
    const dir =
      directoryPath ?? fileURLToPath(new URL("../../data/convenios", import.meta.url));
    const files = readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .sort();

    const loaded = files.map((fileName) => {
      const content = readFileSync(join(dir, fileName), "utf8");
      return CollectiveAgreementSchema.parse(JSON.parse(content));
    });

    return new ConventionRepository(loaded);
  }

  getAll(): readonly CollectiveAgreement[] {
    return this.agreements;
  }

  getById(id: string): CollectiveAgreement | undefined {
    return this.agreements.find((a) => a.id === id);
  }

  lookup(filters: ConventionLookupFilters = {}): ConventionLookupMatch[] {
    const normQuery = filters.query ? normalizeGeoText(filters.query) : "";
    const normCategory = filters.category ? normalizeGeoText(filters.category) : "";
    const normProvince = filters.province ? normalizeGeoText(filters.province) : "";

    const results: ConventionLookupMatch[] = [];

    for (const agreement of this.agreements) {
      if (filters.sector && agreement.sector !== filters.sector) {
        continue;
      }

      if (normProvince && agreement.scope === "provincial" && agreement.provinces?.length) {
        const appliesToProvince = agreement.provinces.some(
          (p) => normalizeGeoText(p) === normProvince
        );
        if (!appliesToProvince) continue;
      }

      const matchingCategories = agreement.categories.filter((cat) => {
        const haystack = normalizeGeoText(
          [cat.code, cat.name, cat.group, ...cat.aliases, ...cat.keywords].join(" ")
        );

        if (normCategory && !haystack.includes(normCategory)) {
          return false;
        }
        if (normQuery) {
          const tokens = normQuery.split(" ").filter((t) => t.length >= 2);
          const agreementHaystack = normalizeGeoText(
            `${agreement.name} ${agreement.boeReference} ${haystack}`
          );
          return tokens.some((token) => agreementHaystack.includes(token));
        }
        return true;
      });

      if (matchingCategories.length > 0) {
        results.push({ agreement, matchedCategories: matchingCategories });
      }
    }

    return results;
  }
}

let defaultRepo: ConventionRepository | undefined;

export function getDefaultConventionRepository(): ConventionRepository {
  defaultRepo ??= ConventionRepository.fromDirectory();
  return defaultRepo;
}
