#!/usr/bin/env node
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PoliteHttpClient } from "../adapters/http-client.js";
import { createDefaultAdapterRegistry, type AdapterRegistry } from "../adapters/registry.js";
import type { JobSourceConfig } from "../adapters/types.js";
import { AdapterError } from "../domain/errors.js";
import { getDefaultGeoResolver, type SpanishGeoResolver } from "../geo/resolver.js";
import { loadSourcesConfig } from "../indexer/pipeline.js";
import { normalizeRawOffer } from "../normalizer/normalize-offer.js";
import { getDefaultConventionRepository, type ConventionRepository } from "../salaries/repository.js";

export interface SourceAuditResult {
  sourceId: string;
  company: string;
  adapter: JobSourceConfig["adapter"];
  enabled: boolean;
  category?: JobSourceConfig["category"];
  scope?: JobSourceConfig["scope"];
  refreshIntervalHours?: number;
  ok: boolean;
  httpStatus: number | "local" | null;
  durationMs: number;
  rawOfferCount: number;
  normalizedOfferCount: number;
  validProvinceCount: number;
  validCoordinatesCount: number;
  sampleProvinces: string[];
  errorMessage?: string;
}

export interface AuditSourcesDependencies {
  baseDir?: string;
  maxPostings?: number;
  timeoutMs?: number;
  registry?: AdapterRegistry;
  geoResolver?: SpanishGeoResolver;
  conventionRepository?: ConventionRepository;
  fetchImpl?: typeof fetch;
  now?: Date;
}

export function loadLocalEnvIfPresent(projectRoot: string): void {
  const envPath = resolve(projectRoot, ".env");
  if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
    try {
      process.loadEnvFile(envPath);
    } catch {
      // Ignoramos si .env no se puede cargar
    }
  }
}

export async function auditSource(
  source: JobSourceConfig,
  deps: AuditSourcesDependencies = {}
): Promise<SourceAuditResult> {
  const registry = deps.registry ?? createDefaultAdapterRegistry();
  const geoResolver = deps.geoResolver ?? getDefaultGeoResolver();
  const conventionRepository = deps.conventionRepository ?? getDefaultConventionRepository();
  const now = deps.now ?? new Date();
  const nowIso = now.toISOString();
  const maxPostings = Math.min(source.maxPostings ?? 15, deps.maxPostings ?? 15);
  const baseFetch = deps.fetchImpl ?? globalThis.fetch;

  let lastHttpStatus: number | null = null;
  const instrumentedFetch: typeof fetch = async (input, init) => {
    const res = await baseFetch(input, init);
    lastHttpStatus = res.status;
    return res;
  };

  const isLocalFile =
    source.adapter === "generic-feed" && !/^https?:\/\//i.test(source.board.trim());

  const http = new PoliteHttpClient({
    minIntervalMs: 250,
    timeoutMs: deps.timeoutMs ?? 15_000,
    maxRetries: 1,
    fetchImpl: instrumentedFetch
  });

  const startedAt = Date.now();
  try {
    const adapter = registry.get(source.adapter);
    adapter.validateConfig(source);
    const rawOffers = await adapter.fetchOffers(
      { ...source, maxPostings },
      {
        http,
        now,
        baseDir: deps.baseDir,
        maxPostings
      }
    );

    let normalizedOfferCount = 0;
    let validProvinceCount = 0;
    let validCoordinatesCount = 0;
    const provinces = new Set<string>();

    for (const raw of rawOffers) {
      const normalized = normalizeRawOffer(raw, source, {
        geoResolver,
        conventionRepository,
        nowIso
      });
      if (!normalized) continue;
      normalizedOfferCount++;
      if (normalized.location.province && normalized.location.provinceCode) {
        validProvinceCount++;
        provinces.add(normalized.location.province);
      }
      if (normalized.location.coordinates) {
        validCoordinatesCount++;
      }
    }

    return {
      sourceId: source.id,
      company: source.company,
      adapter: source.adapter,
      enabled: source.enabled,
      category: source.category,
      scope: source.scope,
      refreshIntervalHours: source.refreshIntervalHours,
      ok: normalizedOfferCount > 0,
      httpStatus: isLocalFile ? "local" : lastHttpStatus,
      durationMs: Date.now() - startedAt,
      rawOfferCount: rawOffers.length,
      normalizedOfferCount,
      validProvinceCount,
      validCoordinatesCount,
      sampleProvinces: [...provinces].slice(0, 6),
      ...(normalizedOfferCount === 0
        ? {
            errorMessage:
              rawOffers.length === 0
                ? "La fuente respondió sin ofertas."
                : `Se obtuvieron ${rawOffers.length} ofertas crudas pero ninguna resolvió ubicación válida en España.`
          }
        : {})
    };
  } catch (err) {
    const adapterStatus =
      err instanceof AdapterError && typeof err.details?.status === "number"
        ? err.details.status
        : null;

    return {
      sourceId: source.id,
      company: source.company,
      adapter: source.adapter,
      enabled: source.enabled,
      category: source.category,
      scope: source.scope,
      refreshIntervalHours: source.refreshIntervalHours,
      ok: false,
      httpStatus: isLocalFile ? "local" : adapterStatus ?? lastHttpStatus,
      durationMs: Date.now() - startedAt,
      rawOfferCount: 0,
      normalizedOfferCount: 0,
      validProvinceCount: 0,
      validCoordinatesCount: 0,
      sampleProvinces: [],
      errorMessage: err instanceof Error ? err.message : String(err)
    };
  }
}

export async function auditSources(
  sources: readonly JobSourceConfig[],
  deps: AuditSourcesDependencies = {}
): Promise<SourceAuditResult[]> {
  const results: SourceAuditResult[] = [];
  for (const source of sources) {
    results.push(await auditSource(source, deps));
  }
  return results;
}

function parseArgs(argv: string[]) {
  const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
  let sourcesPath = resolve(projectRoot, "data/sources.json");
  let onlySourceId: string | undefined;
  let includeDisabled = false;
  let maxPostings = 15;
  let jsonOutput = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--sources" && argv[i + 1]) {
      sourcesPath = resolve(argv[++i]!);
    } else if (arg === "--source" && argv[i + 1]) {
      onlySourceId = argv[++i];
    } else if (arg === "--all") {
      includeDisabled = true;
    } else if (arg === "--max-postings" && argv[i + 1]) {
      maxPostings = Number(argv[++i]);
    } else if (arg === "--json") {
      jsonOutput = true;
    }
  }

  return { projectRoot, sourcesPath, onlySourceId, includeDisabled, maxPostings, jsonOutput };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  loadLocalEnvIfPresent(args.projectRoot);

  const allSources = loadSourcesConfig(args.sourcesPath);
  const targets = args.onlySourceId
    ? allSources.filter((s) => s.id === args.onlySourceId)
    : args.includeDisabled
      ? allSources
      : allSources.filter((s) => s.enabled);

  const results = await auditSources(targets, {
    baseDir: args.projectRoot,
    maxPostings: args.maxPostings
  });

  if (args.jsonOutput) {
    console.log(JSON.stringify(results, null, 2));
    return;
  }

  console.log(`Auditoría de fuentes (${results.length} evaluadas; jobs.json NO modificado):`);
  for (const r of results) {
    const tag = r.ok ? "OK" : "FAIL";
    const statusLabel = r.httpStatus === null ? "N/A" : String(r.httpStatus);
    const meta = [r.category, r.scope, r.refreshIntervalHours ? `${r.refreshIntervalHours}h` : undefined]
      .filter(Boolean)
      .join("/");
    const provs = r.sampleProvinces.length > 0 ? ` [${r.sampleProvinces.join(", ")}]` : "";
    const err = r.errorMessage ? ` | ${r.errorMessage}` : "";
    console.log(
      ` - [${tag}] ${r.sourceId} (${r.adapter}${meta ? `, ${meta}` : ""}) | HTTP=${statusLabel} | ${r.durationMs}ms | crudas=${r.rawOfferCount} | válidas=${r.normalizedOfferCount} | prov=${r.validProvinceCount} | coords=${r.validCoordinatesCount}${provs}${err}`
    );
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

const isDirectEntry =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isDirectEntry) {
  main().catch((err) => {
    console.error("Error auditando fuentes:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
