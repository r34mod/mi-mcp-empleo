#!/usr/bin/env node
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSourcesConfig, runIndexingPipeline } from "../indexer/pipeline.js";
import { readJobIndex, writeJobIndexAtomic } from "../indexer/store.js";
import { loadLocalEnvIfPresent } from "./check-sources.js";

function parseArgs(argv: string[]) {
  const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
  let sourcesPath = resolve(projectRoot, "data/sources.json");
  let outPath = resolve(projectRoot, "data/index/jobs.json");
  let onlySourceId: string | undefined;
  let offlineOnly = false;
  let forceRefresh = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--sources" && argv[i + 1]) {
      sourcesPath = resolve(argv[++i]!);
    } else if (arg === "--out" && argv[i + 1]) {
      outPath = resolve(argv[++i]!);
    } else if (arg === "--source" && argv[i + 1]) {
      onlySourceId = argv[++i];
    } else if (arg === "--offline") {
      offlineOnly = true;
    } else if (arg === "--force") {
      forceRefresh = true;
    }
  }

  return { projectRoot, sourcesPath, outPath, onlySourceId, offlineOnly, forceRefresh };
}

async function main() {
  const { projectRoot, sourcesPath, outPath, onlySourceId, offlineOnly, forceRefresh } = parseArgs(
    process.argv.slice(2)
  );
  loadLocalEnvIfPresent(projectRoot);

  let sources = loadSourcesConfig(sourcesPath);
  if (onlySourceId) {
    sources = sources.filter((s) => s.id === onlySourceId);
  }
  if (offlineOnly) {
    sources = sources.filter(
      (s) => s.adapter === "generic-feed" && !/^https?:\/\//i.test(s.board)
    );
  }

  const previousIndex = readJobIndex(outPath);
  const index = await runIndexingPipeline({
    sources,
    previousIndex,
    baseDir: projectRoot,
    forceRefresh
  });

  writeJobIndexAtomic(outPath, index);

  console.log(`Índice generado correctamente en ${outPath}`);
  console.log(`Total de ofertas normalizadas: ${index.totalOffers}`);
  for (const summary of index.sourcesSummary) {
    const suffix = summary.errorMessage ? ` (${summary.errorMessage})` : "";
    console.log(
      ` - [${summary.status.toUpperCase()}] ${summary.sourceId} (${summary.adapter}): ${summary.offerCount} ofertas${suffix}`
    );
  }
}

main().catch((err) => {
  console.error("Error ejecutando crawl:", err);
  process.exitCode = 1;
});
