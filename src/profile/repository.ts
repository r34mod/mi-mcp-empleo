import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CandidateProfileSchema, type CandidateProfile } from "./schema.js";

export function resolvePrivateDataDir(customDir?: string): string {
  if (customDir) return resolve(customDir);
  if (process.env.EMPLEO_PRIVATE_DIR) return resolve(process.env.EMPLEO_PRIVATE_DIR);
  const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
  return resolve(projectRoot, "data/private");
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tempPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  renameSync(tempPath, filePath);
}

/**
 * Repositorio local atómico para perfiles de candidato.
 * - El perfil principal ("default") se guarda directamente en `data/private/profile.json`.
 * - Perfiles adicionales nombrados se guardan en `data/private/profiles/<id>.json`.
 */
export class CandidateProfileRepository {
  readonly privateDir: string;
  readonly defaultProfilePath: string;
  private readonly profilesDir: string;

  constructor(privateDir?: string) {
    this.privateDir = resolvePrivateDataDir(privateDir);
    this.defaultProfilePath = join(this.privateDir, "profile.json");
    this.profilesDir = join(this.privateDir, "profiles");
  }

  getProfilePath(profileId = "default"): string {
    const safeId = profileId.replace(/[^a-z0-9_-]/gi, "");
    if (!safeId) {
      throw new Error(`ID de perfil inválido: "${profileId}"`);
    }
    if (safeId === "default") {
      return this.defaultProfilePath;
    }
    return join(this.profilesDir, `${safeId}.json`);
  }

  get(profileId = "default"): CandidateProfile | undefined {
    const filePath = this.getProfilePath(profileId);
    if (!existsSync(filePath)) return undefined;
    const raw = JSON.parse(readFileSync(filePath, "utf8"));
    return CandidateProfileSchema.parse(raw);
  }

  save(profile: CandidateProfile): CandidateProfile {
    const validated = CandidateProfileSchema.parse(profile);
    writeJsonAtomic(this.getProfilePath(validated.id), validated);
    return validated;
  }

  listIds(): string[] {
    const ids = new Set<string>();
    if (existsSync(this.defaultProfilePath)) {
      ids.add("default");
    }
    if (existsSync(this.profilesDir)) {
      for (const name of readdirSync(this.profilesDir)) {
        if (name.endsWith(".json")) {
          ids.add(name.replace(/\.json$/, ""));
        }
      }
    }
    return [...ids].sort();
  }
}

export { CandidateProfileRepository as CandidateProfileStore };
