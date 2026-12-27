import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { normalizeSpanishText } from "../normalizer/text.js";
import { resolvePrivateDataDir } from "../profile/repository.js";
import {
  ApplicationLedgerSchema,
  ApplicationRecordSchema,
  type ApplicationLedger,
  type ApplicationRecord,
  type ApplicationStatus
} from "./schema.js";

const IN_FLIGHT_OR_DONE_STATUSES = new Set<ApplicationStatus>([
  "sending",
  "sent",
  "needs_review",
  "bounced"
]);

/**
 * Almacén atómico de cola, estados y registro de auditoría en `data/private/applications.json`.
 */
export class ApplicationLedgerStore {
  readonly filePath: string;

  constructor(privateDir?: string) {
    const dir = resolvePrivateDataDir(privateDir);
    this.filePath = join(dir, "applications.json");
  }

  private readLedger(): ApplicationLedger {
    if (!existsSync(this.filePath)) {
      return {
        schemaVersion: 1,
        updatedAt: new Date().toISOString(),
        records: []
      };
    }
    const raw = JSON.parse(readFileSync(this.filePath, "utf8"));
    return ApplicationLedgerSchema.parse(raw);
  }

  private writeLedger(ledger: ApplicationLedger): void {
    const validated = ApplicationLedgerSchema.parse(ledger);
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tempPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tempPath, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
    renameSync(tempPath, this.filePath);
  }

  upsert(record: ApplicationRecord): ApplicationRecord {
    const validated = ApplicationRecordSchema.parse(record);
    const ledger = this.readLedger();
    const idx = ledger.records.findIndex((r) => r.id === validated.id);
    if (idx >= 0) {
      ledger.records[idx] = validated;
    } else {
      ledger.records.push(validated);
    }
    ledger.updatedAt = validated.updatedAt;
    this.writeLedger(ledger);
    return validated;
  }

  list(
    filters: { profileId?: string; status?: ApplicationStatus; includeDryRun?: boolean } = {}
  ): ApplicationRecord[] {
    const ledger = this.readLedger();
    return ledger.records
      .filter((r) => {
        if (filters.profileId && r.profileId !== filters.profileId) return false;
        if (filters.status && r.status !== filters.status) return false;
        if (filters.includeDryRun === false && r.dryRun) return false;
        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  findByOffer(profileId: string, offerFingerprint: string): ApplicationRecord | undefined {
    const ledger = this.readLedger();
    return ledger.records.find(
      (r) =>
        r.profileId === profileId &&
        r.offerFingerprint === offerFingerprint &&
        !r.dryRun
    );
  }

  hasSentOrInFlightForOffer(profileId: string, offerFingerprint: string): boolean {
    const ledger = this.readLedger();
    return ledger.records.some(
      (r) =>
        !r.dryRun &&
        r.profileId === profileId &&
        r.offerFingerprint === offerFingerprint &&
        IN_FLIGHT_OR_DONE_STATUSES.has(r.status)
    );
  }

  getAppliedFingerprints(profileId: string): Set<string> {
    const ledger = this.readLedger();
    const set = new Set<string>();
    for (const r of ledger.records) {
      if (!r.dryRun && r.profileId === profileId && IN_FLIGHT_OR_DONE_STATUSES.has(r.status)) {
        set.add(r.offerFingerprint);
      }
    }
    return set;
  }

  hasRecentSendToRecipient(
    profileId: string,
    recipientEmail: string,
    cooldownDays: number,
    now: Date = new Date(),
    offerTitle?: string
  ): boolean {
    const target = recipientEmail.trim().toLowerCase();
    const normTitle = offerTitle ? normalizeSpanishText(offerTitle) : undefined;
    const cutoffMs = now.getTime() - cooldownDays * 86_400_000;
    const ledger = this.readLedger();
    return ledger.records.some((r) => {
      if (r.dryRun || r.profileId !== profileId) return false;
      if ((r.recipientEmail ?? "").toLowerCase() !== target) return false;
      if (!IN_FLIGHT_OR_DONE_STATUSES.has(r.status)) return false;
      const refTime = Date.parse(r.sentAt ?? r.updatedAt);
      if (!Number.isFinite(refTime) || refTime < cutoffMs) return false;
      if (normTitle && normalizeSpanishText(r.offerTitle) === normTitle) {
        return true;
      }
      return true;
    });
  }

  countSentSince(profileId: string, sinceMs: number): number {
    const ledger = this.readLedger();
    return ledger.records.filter((r) => {
      if (r.dryRun || r.profileId !== profileId) return false;
      if (r.status !== "sent" && r.status !== "sending") return false;
      const refTime = Date.parse(r.sentAt ?? r.updatedAt);
      return Number.isFinite(refTime) && refTime >= sinceMs;
    }).length;
  }
}
