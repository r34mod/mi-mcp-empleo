import { z } from "zod";
import { LanguageRequirementSchema } from "../domain/job-offer.js";
import {
  CONTRACT_TYPES,
  NON_TECH_REQUIREMENTS,
  SECTORS,
  WORK_SCHEDULES,
  WORKPLACE_MODES
} from "../domain/taxonomy.js";

export const ALLOWED_CV_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
] as const;

export type AllowedCvMimeType = (typeof ALLOWED_CV_MIME_TYPES)[number];

export const CvMetadataSchema = z.object({
  filePath: z.string().min(1),
  attachmentName: z.string().min(3),
  mimeType: z.enum(ALLOWED_CV_MIME_TYPES),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i, "SHA-256 inválido"),
  registeredAt: z.string().datetime({ offset: true })
});

export type CvMetadata = z.infer<typeof CvMetadataSchema>;
export const CandidateCvSchema = CvMetadataSchema;
export type CandidateCv = CvMetadata;

export const SendingModeSchema = z.enum(["dry_run", "confirm_before_send", "autonomous"]);
export type SendingMode = z.infer<typeof SendingModeSchema>;

export const SendingPolicySchema = z.object({
  mode: SendingModeSchema.default("dry_run"),
  paused: z.boolean().default(false),
  maxPerDay: z.number().int().min(1).max(50).default(10),
  maxPerHour: z.number().int().min(1).max(20).default(5),
  cooldownDaysPerRecipient: z.number().int().min(1).max(180).default(30)
});

export type SendingPolicy = z.infer<typeof SendingPolicySchema>;

export const CandidateExclusionsSchema = z.object({
  blockedCompanies: z.array(z.string().min(2)).default([]),
  blockedDomains: z.array(z.string().min(2)).default([]),
  noOwnVehicle: z.boolean().default(false),
  excludedTags: z.array(z.enum(NON_TECH_REQUIREMENTS)).default([])
});

export type CandidateExclusions = z.infer<typeof CandidateExclusionsSchema>;

export const CandidateProfileSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]{1,64}$/i, "ID de perfil inválido").default("default"),
  active: z.boolean().default(true),
  fullName: z.string().min(2),
  replyToEmail: z.string().email(),
  phone: z.string().min(6).max(30).optional(),
  location: z.object({
    municipalityOrPostalCode: z.string().min(2),
    maxRadiusKm: z.number().min(1).max(500).default(30)
  }),
  education: z.array(z.string().min(2)).default([]),
  experienceSummary: z.string().max(3000).default(""),
  experienceYears: z.number().min(0).max(50).default(0),
  requirements: z.array(z.enum(NON_TECH_REQUIREMENTS)).default([]),
  languages: z.array(LanguageRequirementSchema).default([]),
  targetSectors: z.array(z.enum(SECTORS)).default([]),
  targetRoles: z.array(z.string().min(2)).default([]),
  workSchedules: z.array(z.enum(WORK_SCHEDULES)).default([]),
  contractTypes: z.array(z.enum(CONTRACT_TYPES)).default([]),
  workplaceModes: z.array(z.enum(WORKPLACE_MODES)).default([]),
  minAnnualGrossEur: z.number().nonnegative().optional(),
  exclusions: CandidateExclusionsSchema.default({
    blockedCompanies: [],
    blockedDomains: [],
    noOwnVehicle: false,
    excludedTags: []
  }),
  cv: CvMetadataSchema.optional(),
  sendingPolicy: SendingPolicySchema.default({
    mode: "dry_run",
    paused: false,
    maxPerDay: 10,
    maxPerHour: 5,
    cooldownDaysPerRecipient: 30
  }),
  updatedAt: z.string().datetime({ offset: true })
});

export type CandidateProfile = z.infer<typeof CandidateProfileSchema>;
