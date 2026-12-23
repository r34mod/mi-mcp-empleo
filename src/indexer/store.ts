import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { JobIndexSchema, type JobIndex } from "../domain/job-offer.js";

export function readJobIndex(indexPath: string): JobIndex | undefined {
  if (!existsSync(indexPath)) {
    return undefined;
  }
  const raw = readFileSync(indexPath, "utf8");
  return JobIndexSchema.parse(JSON.parse(raw));
}

export function writeJobIndexAtomic(indexPath: string, index: JobIndex): void {
  const validated = JobIndexSchema.parse(index);
  mkdirSync(dirname(indexPath), { recursive: true });
  const tempPath = `${indexPath}.tmp.${process.pid}`;
  writeFileSync(tempPath, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
  renameSync(tempPath, indexPath);
}
