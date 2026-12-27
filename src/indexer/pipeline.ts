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
  /** Si es true, omite el refreshIntervalHours y consulta todas las fuentes habilitadas. */
  forceRefresh?: boolean;
}

export function loadSourcesConfig(filePath: string): JobSourceConfig[] {
  const raw = JSON.parse(readFileSync(filePath, "utf8"));
  return z.array(JobSourceConfigSchema).parse(raw);
}

/**
 * Determina si una fuente debe volver a consultarse según su `refreshIntervalHours`
 * y la marca temporal de su última descarga exitosa en el índice previo.
 */
export function isSourceDueForRefresh(
  source: JobSourceConfig,
  previousSummary: JobIndex["sourcesSummary"][number] | undefined,
  now: Date = new Date(),
  fallbackGeneratedAt?: string
): boolean {
  if (!source.refreshIntervalHours || !previousSummary) {
    return true;
  }
  if (previousSummary.status !== "ok" && previousSummary.status !== "skipped_fresh") {
    return true;
  }
  const refIso = previousSummary.lastFetchedAt ?? fallbackGeneratedAt;
  if (!refIso) return true;
  const lastMs = Date.parse(refIso);
  if (!Number.isFinite(lastMs)) return true;
  const elapsedMs = now.getTime() - lastMs;
  return elapsedMs >= source.refreshIntervalHours * 3_600_000;
}

/**
 * Filtra las fuentes habilitadas devolviendo cuáles toca refrescar ahora y cuáles
 * siguen vigentes dentro de su `refreshIntervalHours`.
 */
export function filterSourcesDueForRefresh(
  sources: readonly JobSourceConfig[],
  previousIndex?: JobIndex,
  now: Date = new Date()
): { due: JobSourceConfig[]; fresh: JobSourceConfig[] } {
  const summaryById = new Map(
    (previousIndex?.sourcesSummary ?? []).map((entry) => [entry.sourceId, entry])
  );
  const due: JobSourceConfig[] = [];
  const fresh: JobSourceConfig[] = [];

  for (const source of sources) {
    if (!source.enabled) continue;
    const prev = summaryById.get(source.id);
    if (isSourceDueForRefresh(source, prev, now, previousIndex?.generatedAt)) {
      due.push(source);
    } else {
      fresh.push(source);
    }
  }

  return { due, fresh };
}

/**
 * Ejecuta el pipeline completo de indexación:
 * 1. Invoca cada conector habilitado cuya ventana `refreshIntervalHours` haya vencido
 * 2. Normaliza ofertas crudas a JobOffer (geo + requisitos no-tech + convenio BOE)
 * 3. Deduplica por fingerprint conservando `firstSeenAt` histórico
 * 4. Mantiene ofertas previas (`stale carry-over` o `skipped_fresh`) si un origen falla o sigue vigente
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
  const previousSummaryBySource = new Map(
    (options.previousIndex?.sourcesSummary ?? []).map((entry) => [entry.sourceId, entry])
  );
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
    const prevSummary = previousSummaryBySource.get(source.id);
    if (
      !options.forceRefresh &&
      !isSourceDueForRefresh(source, prevSummary, now, options.previousIndex?.generatedAt)
    ) {
      const cached = previousBySource.get(source.id) ?? [];
      for (const offer of cached) {
        if (!offersByFingerprint.has(offer.fingerprint)) {
          offersByFingerprint.set(offer.fingerprint, offer);
        }
      }
      sourcesSummary.push({
        sourceId: source.id,
        adapter: source.adapter,
        status: "skipped_fresh",
        offerCount: cached.length,
        lastFetchedAt: prevSummary?.lastFetchedAt ?? options.previousIndex?.generatedAt
      });
      return;
    }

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
        offerCount: acceptedCount,
        lastFetchedAt: nowIso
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
        lastFetchedAt: prevSummary?.lastFetchedAt,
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
