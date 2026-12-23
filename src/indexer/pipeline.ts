import { readFileSync } from "node:fs";
import { z } from "zod";
import { PoliteHttpClient } from "../adapters/http-client.js";
import { createDefaultAdapterRegistry, type AdapterRegistry } from "../adapters/registry.js";
import { JobSourceConfigSchema, type JobSourceConfig } from "../adapters/types.js";
import type { JobIndex, JobOffer } from "../domain/job-offer.js";
import { getDefaultGeoResolver, type SpanishGeoResolver } from "../geo/resolver.js";
import { normalizeRawOffer } from "../normalizer/normalize-offer.js";
import { getDefaultConventionRepository, type ConventionRepository } from "../salaries/repository.js";

export interface IndexingOptions {
  sources: JobSourceConfig[];
  previousIndex?: JobIndex;
  registry?: AdapterRegistry;
  http?: PoliteHttpClient;
  geoResolver?: SpanishGeoResolver;
  conventionRepository?: ConventionRepository;
  now?: Date;
  baseDir?: string;
  staleDays?: number;
  concurrency?: number;
}

export function loadSourcesConfig(filePath: string): JobSourceConfig[] {
  const raw = JSON.parse(readFileSync(filePath, "utf8"));
  return z.array(JobSourceConfigSchema).parse(raw);
}

/**
 * Ejecuta el pipeline completo de indexación:
 * 1. Invoca cada conector habilitado de forma acotada
 * 2. Normaliza ofertas crudas a JobOffer (geo + requisitos no-tech + convenio BOE)
 * 3. Deduplica por fingerprint conservando `firstSeenAt` histórico
 * 4. Mantiene ofertas previas (`stale carry-over`) si un origen falla temporalmente
 */
export async function runIndexingPipeline(options: IndexingOptions): Promise<JobIndex> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const staleDays = options.staleDays ?? 7;
  const staleCutoffMs = now.getTime() - staleDays * 86_400_000;

  const registry = options.registry ?? createDefaultAdapterRegistry();
  const http = options.http ?? new PoliteHttpClient();
  const geoResolver = options.geoResolver ?? getDefaultGeoResolver();
  const conventionRepository = options.conventionRepository ?? getDefaultConventionRepository();

  const previousById = new Map<string, JobOffer>();
  const previousBySource = new Map<string, JobOffer[]>();
  for (const prevOffer of options.previousIndex?.offers ?? []) {
    previousById.set(prevOffer.id, prevOffer);
    const list = previousBySource.get(prevOffer.source.boardId) ?? [];
    list.push(prevOffer);
    previousBySource.set(prevOffer.source.boardId, list);
  }

  const enabledSources = options.sources.filter((s) => s.enabled);
  const sourcesSummary: JobIndex["sourcesSummary"] = [];
  const offersByFingerprint = new Map<string, JobOffer>();

  const processSource = async (source: JobSourceConfig): Promise<void> => {
    const adapter = registry.get(source.adapter);
    try {
      adapter.validateConfig(source);
      const rawOffers = await adapter.fetchOffers(source, {
        http,
        now,
        baseDir: options.baseDir,
        maxPostings: source.maxPostings
      });

      let acceptedCount = 0;
      for (const raw of rawOffers) {
        const provisionalId = `${source.adapter}:${source.id}:${raw.externalId}`;
        const prev = previousById.get(provisionalId);
        const normalized = normalizeRawOffer(raw, source, {
          geoResolver,
          conventionRepository,
          nowIso,
          previousFirstSeenAt: prev?.firstSeenAt
        });

        if (!normalized) continue;
        if (!offersByFingerprint.has(normalized.fingerprint)) {
          offersByFingerprint.set(normalized.fingerprint, normalized);
          acceptedCount++;
        }
      }

      sourcesSummary.push({
        sourceId: source.id,
        adapter: source.adapter,
        status: "ok",
        offerCount: acceptedCount
      });
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      const carried = (previousBySource.get(source.id) ?? []).filter(
        (offer) => Date.parse(offer.lastSeenAt) >= staleCutoffMs
      );

      for (const offer of carried) {
        if (!offersByFingerprint.has(offer.fingerprint)) {
          offersByFingerprint.set(offer.fingerprint, offer);
        }
      }

      sourcesSummary.push({
        sourceId: source.id,
        adapter: source.adapter,
        status: carried.length > 0 ? "stale" : "error",
        offerCount: carried.length,
        errorMessage
      });
    }
  };

  const concurrency = Math.max(1, options.concurrency ?? 4);
  for (let i = 0; i < enabledSources.length; i += concurrency) {
    const chunk = enabledSources.slice(i, i + concurrency);
    await Promise.all(chunk.map((source) => processSource(source)));
  }

  const offers = [...offersByFingerprint.values()].sort((a, b) =>
    (b.publishedAt ?? b.lastSeenAt).localeCompare(a.publishedAt ?? a.lastSeenAt)
  );

  return {
    schemaVersion: 1,
    generatedAt: nowIso,
    totalOffers: offers.length,
    sourcesSummary,
    offers
  };
}
