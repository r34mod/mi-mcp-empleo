import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { CandidateProfileSchema, type CandidateProfile } from "../profile/schema.js";
import { ensureAppSchema } from "./client.js";
import {
  SavedSearchSchema,
  TrackedApplicationSchema,
  type ApplicationFunnelStats,
  type CreateSavedSearchInput,
  type PatchTrackedApplicationInput,
  type SavedSearch,
  type StoredUserProfileRecord,
  type TrackedApplication,
  type UpsertTrackedApplicationInput
} from "./types.js";

export interface AppDataRepository {
  readonly kind: "postgres" | "memory";
  getProfile(userId: string): Promise<StoredUserProfileRecord | null>;
  saveProfile(
    userId: string,
    profile: CandidateProfile,
    cvText?: string
  ): Promise<StoredUserProfileRecord>;
  deleteProfile(userId: string): Promise<void>;

  listApplications(userId: string): Promise<TrackedApplication[]>;
  upsertApplication(
    userId: string,
    input: UpsertTrackedApplicationInput
  ): Promise<TrackedApplication>;
  patchApplication(
    userId: string,
    id: string,
    patch: PatchTrackedApplicationInput
  ): Promise<TrackedApplication | null>;
  deleteApplication(userId: string, id: string): Promise<boolean>;

  listSavedSearches(userId: string): Promise<SavedSearch[]>;
  createSavedSearch(userId: string, input: CreateSavedSearchInput): Promise<SavedSearch>;
  deleteSavedSearch(userId: string, id: string): Promise<boolean>;
}

export function computeApplicationStats(
  applications: readonly TrackedApplication[]
): ApplicationFunnelStats {
  const counts: ApplicationFunnelStats = {
    total: applications.length,
    guardada: 0,
    solicitada: 0,
    en_proceso: 0,
    entrevista: 0,
    oferta: 0,
    descartada: 0,
    responseRatePct: 0
  };

  for (const app of applications) {
    counts[app.status] += 1;
  }

  const submitted =
    counts.solicitada + counts.en_proceso + counts.entrevista + counts.oferta + counts.descartada;
  const progressed = counts.en_proceso + counts.entrevista + counts.oferta;
  counts.responseRatePct = submitted > 0 ? Math.round((progressed / submitted) * 100) : 0;
  return counts;
}

function mapApplicationRow(row: Record<string, unknown>): TrackedApplication {
  return TrackedApplicationSchema.parse({
    id: String(row.id),
    userId: String(row.user_id),
    offerId: String(row.offer_id),
    offerFingerprint: String(row.offer_fingerprint),
    offerTitle: String(row.offer_title),
    company: String(row.company),
    location: String(row.location ?? "España"),
    sector: String(row.sector ?? "otros"),
    applyUrl: row.apply_url ? String(row.apply_url) : undefined,
    applyEmail: row.apply_email ? String(row.apply_email) : undefined,
    salarySummary: row.salary_summary ? String(row.salary_summary) : undefined,
    status: String(row.status),
    notes: String(row.notes ?? ""),
    appliedAt: row.applied_at ? new Date(String(row.applied_at)).toISOString() : undefined,
    nextActionDate: row.next_action_date ? String(row.next_action_date) : undefined,
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString()
  });
}

function mapSavedSearchRow(row: Record<string, unknown>): SavedSearch {
  return SavedSearchSchema.parse({
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name),
    query: row.query ? String(row.query) : undefined,
    sector: row.sector ? String(row.sector) : undefined,
    municipality: row.municipality ? String(row.municipality) : undefined,
    radiusKm: Number(row.radius_km ?? 40),
    onlyDirectEmail: Boolean(row.only_direct_email),
    minSalaryEur:
      row.min_salary_eur !== null && row.min_salary_eur !== undefined
        ? Number(row.min_salary_eur)
        : undefined,
    createdAt: new Date(String(row.created_at)).toISOString()
  });
}

/**
 * Repositorio SQL real sobre PostgreSQL (Neon en Vercel Marketplace).
 * Todas las queries están estrictamente aisladas por user_id.
 */
export class PostgresAppDataRepository implements AppDataRepository {
  readonly kind = "postgres" as const;

  constructor(private readonly pool: Pool) {}

  private async ready(): Promise<void> {
    await ensureAppSchema(this.pool);
  }

  async getProfile(userId: string): Promise<StoredUserProfileRecord | null> {
    await this.ready();
    const res = await this.pool.query(
      `SELECT user_id, profile_json, cv_text, updated_at
       FROM user_profiles
       WHERE user_id = $1`,
      [userId]
    );
    const row = res.rows[0];
    if (!row) return null;
    const rawProfile =
      typeof row.profile_json === "string" ? JSON.parse(row.profile_json) : row.profile_json;
    return {
      userId: String(row.user_id),
      profile: CandidateProfileSchema.parse(rawProfile),
      cvText: String(row.cv_text ?? ""),
      updatedAt: new Date(String(row.updated_at)).toISOString()
    };
  }

  async saveProfile(
    userId: string,
    profile: CandidateProfile,
    cvText?: string
  ): Promise<StoredUserProfileRecord> {
    await this.ready();
    const nowIso = new Date().toISOString();
    const validated = CandidateProfileSchema.parse({
      ...profile,
      id: userId,
      updatedAt: nowIso
    });
    const res = await this.pool.query(
      `INSERT INTO user_profiles (user_id, profile_json, cv_text, updated_at)
       VALUES ($1, $2::jsonb, COALESCE($3, ''), $4::timestamptz)
       ON CONFLICT (user_id) DO UPDATE SET
         profile_json = EXCLUDED.profile_json,
         cv_text = CASE WHEN $3 IS NULL THEN user_profiles.cv_text ELSE $3 END,
         updated_at = EXCLUDED.updated_at
       RETURNING user_id, profile_json, cv_text, updated_at`,
      [userId, JSON.stringify(validated), cvText ?? null, nowIso]
    );
    const row = res.rows[0];
    return {
      userId: String(row.user_id),
      profile: validated,
      cvText: String(row.cv_text ?? ""),
      updatedAt: new Date(String(row.updated_at)).toISOString()
    };
  }

  async deleteProfile(userId: string): Promise<void> {
    await this.ready();
    await this.pool.query(`DELETE FROM user_profiles WHERE user_id = $1`, [userId]);
  }

  async listApplications(userId: string): Promise<TrackedApplication[]> {
    await this.ready();
    const res = await this.pool.query(
      `SELECT * FROM tracked_applications
       WHERE user_id = $1
       ORDER BY updated_at DESC
       LIMIT 200`,
      [userId]
    );
    return res.rows.map((r) => mapApplicationRow(r as Record<string, unknown>));
  }

  async upsertApplication(
    userId: string,
    input: UpsertTrackedApplicationInput
  ): Promise<TrackedApplication> {
    await this.ready();
    const id = randomUUID();
    const nowIso = new Date().toISOString();
    const appliedAt = input.status === "guardada" ? null : nowIso;

    const res = await this.pool.query(
      `INSERT INTO tracked_applications (
         id, user_id, offer_id, offer_fingerprint, offer_title, company, location, sector,
         apply_url, apply_email, salary_summary, status, notes, applied_at, next_action_date,
         created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8,
         $9, $10, $11, $12, $13, $14::timestamptz, $15,
         $16::timestamptz, $16::timestamptz
       )
       ON CONFLICT (user_id, offer_fingerprint) DO UPDATE SET
         offer_id = EXCLUDED.offer_id,
         offer_title = EXCLUDED.offer_title,
         company = EXCLUDED.company,
         location = EXCLUDED.location,
         sector = EXCLUDED.sector,
         apply_url = COALESCE(EXCLUDED.apply_url, tracked_applications.apply_url),
         apply_email = COALESCE(EXCLUDED.apply_email, tracked_applications.apply_email),
         salary_summary = COALESCE(EXCLUDED.salary_summary, tracked_applications.salary_summary),
         status = EXCLUDED.status,
         notes = CASE WHEN $17 THEN EXCLUDED.notes ELSE tracked_applications.notes END,
         applied_at = COALESCE(tracked_applications.applied_at, EXCLUDED.applied_at),
         next_action_date = COALESCE(EXCLUDED.next_action_date, tracked_applications.next_action_date),
         updated_at = EXCLUDED.updated_at
       RETURNING *`,
      [
        id,
        userId,
        input.offerId,
        input.offerFingerprint,
        input.offerTitle,
        input.company,
        input.location ?? "España",
        input.sector ?? "otros",
        input.applyUrl ?? null,
        input.applyEmail ?? null,
        input.salarySummary ?? null,
        input.status,
        input.notes ?? "",
        appliedAt,
        input.nextActionDate ?? null,
        nowIso,
        input.notes !== undefined
      ]
    );
    return mapApplicationRow(res.rows[0] as Record<string, unknown>);
  }

  async patchApplication(
    userId: string,
    id: string,
    patch: PatchTrackedApplicationInput
  ): Promise<TrackedApplication | null> {
    await this.ready();
    const nowIso = new Date().toISOString();
    const res = await this.pool.query(
      `UPDATE tracked_applications
       SET
         status = COALESCE($3, status),
         notes = COALESCE($4, notes),
         next_action_date = CASE WHEN $5 THEN $6 ELSE next_action_date END,
         applied_at = CASE
           WHEN $3 IS NOT NULL AND $3 <> 'guardada' AND applied_at IS NULL THEN $7::timestamptz
           ELSE applied_at
         END,
         updated_at = $7::timestamptz
       WHERE id = $1 AND user_id = $2
       RETURNING *`,
      [
        id,
        userId,
        patch.status ?? null,
        patch.notes ?? null,
        patch.nextActionDate !== undefined,
        patch.nextActionDate ?? null,
        nowIso
      ]
    );
    if (!res.rows[0]) return null;
    return mapApplicationRow(res.rows[0] as Record<string, unknown>);
  }

  async deleteApplication(userId: string, id: string): Promise<boolean> {
    await this.ready();
    const res = await this.pool.query(
      `DELETE FROM tracked_applications WHERE id = $1 AND user_id = $2`,
      [id, userId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async listSavedSearches(userId: string): Promise<SavedSearch[]> {
    await this.ready();
    const res = await this.pool.query(
      `SELECT * FROM saved_searches WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30`,
      [userId]
    );
    return res.rows.map((r) => mapSavedSearchRow(r as Record<string, unknown>));
  }

  async createSavedSearch(userId: string, input: CreateSavedSearchInput): Promise<SavedSearch> {
    await this.ready();
    const id = randomUUID();
    const nowIso = new Date().toISOString();
    const res = await this.pool.query(
      `INSERT INTO saved_searches (
         id, user_id, name, query, sector, municipality, radius_km, only_direct_email, min_salary_eur, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz)
       RETURNING *`,
      [
        id,
        userId,
        input.name,
        input.query ?? null,
        input.sector ?? null,
        input.municipality ?? null,
        input.radiusKm,
        input.onlyDirectEmail,
        input.minSalaryEur ?? null,
        nowIso
      ]
    );
    return mapSavedSearchRow(res.rows[0] as Record<string, unknown>);
  }

  async deleteSavedSearch(userId: string, id: string): Promise<boolean> {
    await this.ready();
    const res = await this.pool.query(
      `DELETE FROM saved_searches WHERE id = $1 AND user_id = $2`,
      [id, userId]
    );
    return (res.rowCount ?? 0) > 0;
  }
}

/**
 * Repositorio en memoria para tests unitarios/E2E sin necesidad de conexión SQL externa.
 */
export class InMemoryAppDataRepository implements AppDataRepository {
  readonly kind = "memory" as const;
  private readonly profiles = new Map<string, StoredUserProfileRecord>();
  private readonly applications = new Map<string, TrackedApplication[]>();
  private readonly searches = new Map<string, SavedSearch[]>();

  async getProfile(userId: string): Promise<StoredUserProfileRecord | null> {
    return this.profiles.get(userId) ?? null;
  }

  async saveProfile(
    userId: string,
    profile: CandidateProfile,
    cvText?: string
  ): Promise<StoredUserProfileRecord> {
    const prev = this.profiles.get(userId);
    const nowIso = new Date().toISOString();
    const record: StoredUserProfileRecord = {
      userId,
      profile: CandidateProfileSchema.parse({ ...profile, id: userId, updatedAt: nowIso }),
      cvText: cvText ?? prev?.cvText ?? "",
      updatedAt: nowIso
    };
    this.profiles.set(userId, record);
    return record;
  }

  async deleteProfile(userId: string): Promise<void> {
    this.profiles.delete(userId);
  }

  async listApplications(userId: string): Promise<TrackedApplication[]> {
    return [...(this.applications.get(userId) ?? [])].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
  }

  async upsertApplication(
    userId: string,
    input: UpsertTrackedApplicationInput
  ): Promise<TrackedApplication> {
    const list = this.applications.get(userId) ?? [];
    const nowIso = new Date().toISOString();
    const idx = list.findIndex((a) => a.offerFingerprint === input.offerFingerprint);

    if (idx >= 0) {
      const existing = list[idx]!;
      const updated: TrackedApplication = TrackedApplicationSchema.parse({
        ...existing,
        offerId: input.offerId,
        offerTitle: input.offerTitle,
        company: input.company,
        location: input.location ?? existing.location,
        sector: input.sector ?? existing.sector,
        applyUrl: input.applyUrl ?? existing.applyUrl,
        applyEmail: input.applyEmail ?? existing.applyEmail,
        salarySummary: input.salarySummary ?? existing.salarySummary,
        status: input.status,
        notes: input.notes !== undefined ? input.notes : existing.notes,
        appliedAt: existing.appliedAt ?? (input.status === "guardada" ? undefined : nowIso),
        nextActionDate: input.nextActionDate ?? existing.nextActionDate,
        updatedAt: nowIso
      });
      list[idx] = updated;
      this.applications.set(userId, list);
      return updated;
    }

    const created: TrackedApplication = TrackedApplicationSchema.parse({
      id: randomUUID(),
      userId,
      offerId: input.offerId,
      offerFingerprint: input.offerFingerprint,
      offerTitle: input.offerTitle,
      company: input.company,
      location: input.location ?? "España",
      sector: input.sector ?? "otros",
      applyUrl: input.applyUrl,
      applyEmail: input.applyEmail,
      salarySummary: input.salarySummary,
      status: input.status,
      notes: input.notes ?? "",
      appliedAt: input.status === "guardada" ? undefined : nowIso,
      nextActionDate: input.nextActionDate,
      createdAt: nowIso,
      updatedAt: nowIso
    });
    list.unshift(created);
    this.applications.set(userId, list);
    return created;
  }

  async patchApplication(
    userId: string,
    id: string,
    patch: PatchTrackedApplicationInput
  ): Promise<TrackedApplication | null> {
    const list = this.applications.get(userId) ?? [];
    const idx = list.findIndex((a) => a.id === id);
    if (idx < 0) return null;
    const existing = list[idx]!;
    const nowIso = new Date().toISOString();
    const nextStatus = patch.status ?? existing.status;
    const updated: TrackedApplication = TrackedApplicationSchema.parse({
      ...existing,
      status: nextStatus,
      notes: patch.notes ?? existing.notes,
      nextActionDate:
        patch.nextActionDate === undefined
          ? existing.nextActionDate
          : patch.nextActionDate || undefined,
      appliedAt:
        existing.appliedAt ?? (nextStatus !== "guardada" ? nowIso : undefined),
      updatedAt: nowIso
    });
    list[idx] = updated;
    return updated;
  }

  async deleteApplication(userId: string, id: string): Promise<boolean> {
    const list = this.applications.get(userId) ?? [];
    const next = list.filter((a) => a.id !== id);
    if (next.length === list.length) return false;
    this.applications.set(userId, next);
    return true;
  }

  async listSavedSearches(userId: string): Promise<SavedSearch[]> {
    return [...(this.searches.get(userId) ?? [])];
  }

  async createSavedSearch(userId: string, input: CreateSavedSearchInput): Promise<SavedSearch> {
    const list = this.searches.get(userId) ?? [];
    const created: SavedSearch = SavedSearchSchema.parse({
      id: randomUUID(),
      userId,
      ...input,
      createdAt: new Date().toISOString()
    });
    list.unshift(created);
    this.searches.set(userId, list);
    return created;
  }

  async deleteSavedSearch(userId: string, id: string): Promise<boolean> {
    const list = this.searches.get(userId) ?? [];
    const next = list.filter((s) => s.id !== id);
    if (next.length === list.length) return false;
    this.searches.set(userId, next);
    return true;
  }
}
