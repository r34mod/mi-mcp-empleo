#!/usr/bin/env node
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { SendingMode } from "../profile/schema.js";
import { runAutonomousJobCycle, type CrawlPolicy } from "../scheduler/cycle.js";

function parseArgs(argv: string[]) {
  const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
  let profileId = "default";
  let mode: SendingMode | undefined;
  let dryRun: boolean | undefined;
  let confirmed = false;
  let crawl: CrawlPolicy = "if_stale";
  let maxIndexAgeMinutes = 360;
  let maxApplications: number | undefined;
  let minScore = 35;
  let sourcesPath = resolve(projectRoot, "data/sources.json");
  let indexPath = resolve(projectRoot, "data/index/jobs.json");
  let privateDir: string | undefined;
  let offlineOnly = false;
  let jsonOutput = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--profile" && argv[i + 1]) {
      profileId = argv[++i]!;
    } else if (arg === "--mode" && argv[i + 1]) {
      const value = argv[++i]!;
      if (value === "dry_run" || value === "confirm_before_send" || value === "autonomous") {
        mode = value;
      } else {
        throw new Error(`Modo inválido "${value}". Usa dry_run, confirm_before_send o autonomous.`);
      }
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--confirmed") {
      confirmed = true;
    } else if (arg === "--crawl" && argv[i + 1]) {
      const value = argv[++i]!;
      if (value === "always" || value === "if_stale" || value === "never") {
        crawl = value;
      } else {
        throw new Error(`Política de crawl inválida "${value}". Usa always, if_stale o never.`);
      }
    } else if (arg === "--max-index-age" && argv[i + 1]) {
      maxIndexAgeMinutes = Number(argv[++i]);
    } else if (arg === "--max-applications" && argv[i + 1]) {
      maxApplications = Number(argv[++i]);
    } else if (arg === "--min-score" && argv[i + 1]) {
      minScore = Number(argv[++i]);
    } else if (arg === "--sources" && argv[i + 1]) {
      sourcesPath = resolve(argv[++i]!);
    } else if (arg === "--index" && argv[i + 1]) {
      indexPath = resolve(argv[++i]!);
    } else if (arg === "--private-dir" && argv[i + 1]) {
      privateDir = resolve(argv[++i]!);
    } else if (arg === "--offline") {
      offlineOnly = true;
    } else if (arg === "--json") {
      jsonOutput = true;
    }
  }

  return {
    projectRoot,
    profileId,
    mode,
    dryRun,
    confirmed,
    crawl,
    maxIndexAgeMinutes,
    maxApplications,
    minScore,
    sourcesPath,
    indexPath,
    privateDir,
    offlineOnly,
    jsonOutput
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const report = await runAutonomousJobCycle({
    profileId: args.profileId,
    mode: args.mode,
    dryRun: args.dryRun,
    confirmed: args.confirmed,
    crawl: args.crawl,
    maxIndexAgeMinutes: args.maxIndexAgeMinutes,
    maxApplications: args.maxApplications,
    minScore: args.minScore,
    sourcesPath: args.sourcesPath,
    indexPath: args.indexPath,
    privateDir: args.privateDir,
    baseDir: args.projectRoot,
    offlineOnly: args.offlineOnly
  });

  if (args.jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(report.message);
  console.log(
    `Índice: ${report.totalIndexedOffers} ofertas (crawl=${report.crawlPerformed ? "sí" : "no"}, generado=${report.indexGeneratedAt})`
  );

  if (report.emailActions.length > 0) {
    console.log("\nAcciones por correo directo:");
    for (const action of report.emailActions) {
      console.log(
        ` - [${action.status}] ${action.offerTitle} (${action.company}) -> ${action.recipientEmail ?? "sin email"} | score=${action.score}`
      );
    }
  }

  if (report.assistedPortals.length > 0) {
    console.log("\nPendientes de inscripción asistida (ATS / portal externo):");
    for (const portal of report.assistedPortals) {
      console.log(
        ` - [${portal.channel}] ${portal.offerTitle} (${portal.company}, ${portal.location}) | score=${portal.score} | ${portal.applyUrl ?? "sin URL"}`
      );
    }
  }
}

main().catch((err) => {
  console.error("Error ejecutando ciclo autónomo:", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
