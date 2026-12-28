import { z } from "zod";
import type { LanguageRequirement, PublishedSalary } from "../domain/job-offer.js";
import {
  APPLICATION_CHANNELS,
  CONTRACT_TYPES,
  NON_TECH_REQUIREMENTS,
  SECTORS,
  WORK_SCHEDULES,
  WORKPLACE_MODES,
  type ApplicationChannel,
  type ContractType,
  type NonTechRequirement,
  type Sector,
  type WorkSchedule,
  type WorkplaceMode
} from "../domain/taxonomy.js";
import type { PoliteHttpClient } from "./http-client.js";

export const ADAPTER_NAMES = [
  "workday",
  "successfactors",
  "viterbit",
  "talentclue",
  "greenhouse",
  "lever",
  "personio",
  "smartrecruiters",
  "adzuna",
  "jooble",
  "arbeitnow",
  "generic-feed"
] as const;

export type AdapterName = (typeof ADAPTER_NAMES)[number];

export const SOURCE_CATEGORIES = [
  "gran_empresa",
  "pyme_agregador",
  "sector_publico",
  "ett"
] as const;

export type SourceCategory = (typeof SOURCE_CATEGORIES)[number];

export const SOURCE_SCOPES = ["nacional", "autonomico", "provincial"] as const;

export type SourceScope = (typeof SOURCE_SCOPES)[number];

export const JobSourceConfigSchema = z.object({
  id: z.string().min(2),
  company: z.string().min(1),
  adapter: z.enum(ADAPTER_NAMES),
  enabled: z.boolean().default(true),
  /**
   * Identificador específico del ATS:
   * - workday: "tenant/wdX/SiteName"
   * - successfactors: "careers.empresa.com" o "host/ruta"
   * - talentclue: "tenant/clientId"
   * - viterbit: "empresa.viterbit.site" o URL del portal
   * - greenhouse: "boardToken"
   * - lever: "companySlug"
   * - personio: "empresa" o "empresa.jobs.personio.de"
   * - smartrecruiters: "CompanyIdentifier" o "CompanyIdentifier/es"
   * - adzuna: "es" o "es/<provincia>"
   * - jooble: "es" o "es/<ciudad/provincia>"
   * - arbeitnow: "es" o "europe-remote"
   * - generic-feed: URL pública (HTML JSON-LD / RSS / JSON) o ruta local "file://..."
   */
  board: z.string().min(1),
  query: z.string().optional(),
  keywords: z.string().optional(),
  location: z.string().optional(),
  category: z.enum(SOURCE_CATEGORIES).optional(),
  sectors: z.array(z.enum(SECTORS)).optional(),
  scope: z.enum(SOURCE_SCOPES).optional(),
  refreshIntervalHours: z.number().positive().max(720).optional(),
  defaultSector: z.enum(SECTORS).optional(),
  defaultProvince: z.string().optional(),
  maxPostings: z.number().int().positive().max(1000).optional(),
  notes: z.string().optional()
});

export type JobSourceConfig = z.infer<typeof JobSourceConfigSchema>;

export interface RawJobOffer {
  externalId: string;
  title: string;
  company?: string;
  category?: string;
  locationsRaw: string[];
  postalCode?: string;
  municipality?: string;
  province?: string;
  descriptionHtml?: string;
  descriptionText?: string;
  scheduleRaw?: string;
  contractRaw?: string;
  workplaceRaw?: string;
  salaryRaw?: string;
  sectorHint?: Sector;
  scheduleHint?: WorkSchedule;
  weeklyHoursHint?: number;
  contractHint?: ContractType;
  workplaceHint?: WorkplaceMode;
  requirementTagsHint?: NonTechRequirement[];
  languagesHint?: LanguageRequirement[];
  minExperienceYearsHint?: number;
  educationLevelHint?: string;
  requirementsSummaryHint?: string[];
  publishedSalary?: PublishedSalary;
  applicationChannel?: ApplicationChannel;
  applyUrl?: string;
  applyEmail?: string;
  applicationInstructions?: string;
  extraKeywords?: string[];
  publishedAt?: string;
}

export const RawJobOfferFeedItemSchema = z.object({
  externalId: z.string().min(1),
  title: z.string().min(2),
  company: z.string().optional(),
  category: z.string().optional(),
  locationsRaw: z.array(z.string()).default([]),
  postalCode: z.string().optional(),
  municipality: z.string().optional(),
  province: z.string().optional(),
  descriptionHtml: z.string().optional(),
  descriptionText: z.string().optional(),
  scheduleRaw: z.string().optional(),
  contractRaw: z.string().optional(),
  workplaceRaw: z.string().optional(),
  salaryRaw: z.string().optional(),
  sectorHint: z.enum(SECTORS).optional(),
  scheduleHint: z.enum(WORK_SCHEDULES).optional(),
  weeklyHoursHint: z.number().positive().max(45).optional(),
  contractHint: z.enum(CONTRACT_TYPES).optional(),
  workplaceHint: z.enum(WORKPLACE_MODES).optional(),
  requirementTagsHint: z.array(z.enum(NON_TECH_REQUIREMENTS)).optional(),
  applicationChannel: z.enum(APPLICATION_CHANNELS).optional(),
  applyUrl: z.string().url().optional(),
  applyEmail: z.string().email().optional(),
  applicationInstructions: z.string().optional(),
  extraKeywords: z.array(z.string()).optional(),
  publishedAt: z.string().optional()
});

export interface AdapterContext {
  http: PoliteHttpClient;
  now: Date;
  maxPostings?: number;
  baseDir?: string;
  signal?: AbortSignal;
}

export interface JobSourceAdapter {
  readonly name: AdapterName;
  validateConfig(source: JobSourceConfig): void;
  fetchOffers(source: JobSourceConfig, ctx: AdapterContext): Promise<RawJobOffer[]>;
}
