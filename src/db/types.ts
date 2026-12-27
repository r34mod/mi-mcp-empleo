import { z } from "zod";
import { SECTORS } from "../domain/taxonomy.js";
import { CandidateProfileSchema, type CandidateProfile } from "../profile/schema.js";

const SectorEnum = z.enum(SECTORS);

export const TRACKED_APPLICATION_STATUSES = [
  "guardada",
  "solicitada",
  "en_proceso",
  "entrevista",
  "oferta",
  "descartada"
] as const;

export const TrackedApplicationStatusSchema = z.enum(TRACKED_APPLICATION_STATUSES);
export type TrackedApplicationStatus = z.infer<typeof TrackedApplicationStatusSchema>;

export const TrackedApplicationSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  offerId: z.string().min(1),
  offerFingerprint: z.string().min(1),
  offerTitle: z.string().min(1),
  company: z.string().min(1),
  location: z.string().default("España"),
  sector: z.string().default("otros"),
  applyUrl: z.string().optional(),
  applyEmail: z.string().optional(),
  salarySummary: z.string().optional(),
  status: TrackedApplicationStatusSchema.default("guardada"),
  notes: z.string().max(4000).default(""),
  appliedAt: z.string().optional(),
  nextActionDate: z.string().max(32).optional(),
  createdAt: z.string(),
  updatedAt: z.string()
});

export type TrackedApplication = z.infer<typeof TrackedApplicationSchema>;

export const UpsertTrackedApplicationInputSchema = z.object({
  offerId: z.string().min(1),
  offerFingerprint: z.string().min(1),
  offerTitle: z.string().min(1),
  company: z.string().min(1),
  location: z.string().optional(),
  sector: z.string().optional(),
  applyUrl: z.string().optional(),
  applyEmail: z.string().optional(),
  salarySummary: z.string().optional(),
  status: TrackedApplicationStatusSchema.default("guardada"),
  notes: z.string().max(4000).optional(),
  nextActionDate: z.string().max(32).optional()
});

export type UpsertTrackedApplicationInput = z.infer<typeof UpsertTrackedApplicationInputSchema>;

export const PatchTrackedApplicationInputSchema = z.object({
  status: TrackedApplicationStatusSchema.optional(),
  notes: z.string().max(4000).optional(),
  nextActionDate: z.string().max(32).nullable().optional()
});

export type PatchTrackedApplicationInput = z.infer<typeof PatchTrackedApplicationInputSchema>;

export const SavedSearchSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  name: z.string().min(1).max(120),
  query: z.string().max(160).optional(),
  sector: SectorEnum.optional(),
  municipality: z.string().max(120).optional(),
  radiusKm: z.number().min(1).max(500).default(40),
  onlyDirectEmail: z.boolean().default(false),
  minSalaryEur: z.number().min(0).optional(),
  createdAt: z.string()
});

export type SavedSearch = z.infer<typeof SavedSearchSchema>;

export const CreateSavedSearchInputSchema = z.object({
  name: z.string().min(1).max(120),
  query: z.string().max(160).optional(),
  sector: SectorEnum.optional(),
  municipality: z.string().max(120).optional(),
  radiusKm: z.number().min(1).max(500).default(40),
  onlyDirectEmail: z.boolean().default(false),
  minSalaryEur: z.number().min(0).optional()
});

export type CreateSavedSearchInput = z.infer<typeof CreateSavedSearchInputSchema>;

export const SaveUserProfileInputSchema = z.object({
  profile: CandidateProfileSchema,
  cvText: z.string().max(50_000).optional()
});

export interface StoredUserProfileRecord {
  userId: string;
  profile: CandidateProfile;
  cvText: string;
  updatedAt: string;
}

export interface AccountUser {
  id: string;
  email: string;
  name: string;
  image?: string | null;
}

export interface ApplicationFunnelStats {
  total: number;
  guardada: number;
  solicitada: number;
  en_proceso: number;
  entrevista: number;
  oferta: number;
  descartada: number;
  responseRatePct: number;
}
