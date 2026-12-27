import { z } from "zod";
import {
  APPLICATION_CHANNELS,
  CONTRACT_TYPES,
  NON_TECH_REQUIREMENTS,
  SECTORS,
  WORK_SCHEDULES,
  WORKPLACE_MODES
} from "./taxonomy.js";

export const CoordinatesSchema = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180)
});

export type Coordinates = z.infer<typeof CoordinatesSchema>;

export const JobLocationSchema = z.object({
  postalCode: z
    .string()
    .regex(/^\d{5}$/, "El código postal español debe tener 5 dígitos")
    .optional(),
  municipality: z.string().min(1),
  province: z.string().min(1),
  provinceCode: z
    .string()
    .regex(/^\d{2}$/, "El código INE de provincia debe tener 2 dígitos")
    .optional(),
  autonomousCommunity: z.string().min(1).optional(),
  coordinates: CoordinatesSchema.optional(),
  rawText: z.string().optional()
});

export type JobLocation = z.infer<typeof JobLocationSchema>;

export const LanguageRequirementSchema = z.object({
  language: z.string().min(1),
  level: z.enum(["A1", "A2", "B1", "B2", "C1", "C2", "nativo", "valorado"]).optional()
});

export type LanguageRequirement = z.infer<typeof LanguageRequirementSchema>;

export const JobRequirementsSchema = z.object({
  tags: z.array(z.enum(NON_TECH_REQUIREMENTS)).default([]),
  languages: z.array(LanguageRequirementSchema).default([]),
  minExperienceYears: z.number().min(0).max(50).optional(),
  educationLevel: z.string().min(1).optional(),
  summary: z.array(z.string().min(1)).default([])
});

export type JobRequirements = z.infer<typeof JobRequirementsSchema>;

export const PublishedSalarySchema = z.object({
  minAnnualGrossEur: z.number().nonnegative().optional(),
  maxAnnualGrossEur: z.number().nonnegative().optional(),
  currency: z.literal("EUR").default("EUR"),
  period: z.enum(["anual", "mensual", "hora"]).default("anual"),
  rawText: z.string().optional()
});

export type PublishedSalary = z.infer<typeof PublishedSalarySchema>;

export const ConventionSalaryRefSchema = z.object({
  conventionId: z.string().min(1),
  conventionName: z.string().min(1),
  boeReference: z.string().min(1),
  categoryCode: z.string().min(1),
  categoryName: z.string().min(1),
  annualGrossMinEur: z.number().positive(),
  monthlyGrossMinEur: z.number().positive(),
  paymentsPerYear: z.number().int().min(12).max(16),
  scope: z.enum(["estatal", "autonomico", "provincial"]),
  year: z.number().int().min(2020).max(2035),
  confidence: z.enum(["alta", "media", "baja"])
});

export type ConventionSalaryRef = z.infer<typeof ConventionSalaryRefSchema>;

export const ApplicationInfoSchema = z
  .object({
    channel: z.enum(APPLICATION_CHANNELS),
    url: z.string().url().optional(),
    email: z.string().email().optional(),
    instructions: z.string().optional()
  })
  .refine(
    (data) => {
      if (data.channel === "email_directo") {
        return Boolean(data.email);
      }
      return Boolean(data.url);
    },
    {
      message:
        "Las ofertas con canal email_directo requieren email válido; ats_web y portal_externo requieren url."
    }
  );

export type ApplicationInfo = z.infer<typeof ApplicationInfoSchema>;

export const JobOfferSchema = z.object({
  id: z.string().min(3),
  fingerprint: z.string().min(8),
  source: z.object({
    adapter: z.string().min(1),
    boardId: z.string().min(1),
    externalId: z.string().min(1)
  }),
  title: z.string().min(2),
  company: z.string().min(1),
  sector: z.enum(SECTORS),
  category: z.string().min(1).optional(),
  location: JobLocationSchema,
  workplaceMode: z.enum(WORKPLACE_MODES).default("presencial"),
  schedule: z.enum(WORK_SCHEDULES).optional(),
  weeklyHours: z.number().positive().max(45).optional(),
  contractType: z.enum(CONTRACT_TYPES).optional(),
  requirements: JobRequirementsSchema.default({ tags: [], languages: [], summary: [] }),
  publishedSalary: PublishedSalarySchema.optional(),
  conventionSalaryRef: ConventionSalaryRefSchema.optional(),
  application: ApplicationInfoSchema,
  descriptionSnippet: z.string().max(1200).optional(),
  keywords: z.array(z.string().min(1)).default([]),
  publishedAt: z.string().datetime({ offset: true }).optional(),
  firstSeenAt: z.string().datetime({ offset: true }),
  lastSeenAt: z.string().datetime({ offset: true })
});

export type JobOffer = z.infer<typeof JobOfferSchema>;

export const JobIndexSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.string().datetime({ offset: true }),
  totalOffers: z.number().int().nonnegative(),
  sourcesSummary: z.array(
    z.object({
      sourceId: z.string().min(1),
      adapter: z.string().min(1),
      status: z.enum(["ok", "stale", "error", "skipped_fresh"]),
      offerCount: z.number().int().nonnegative(),
      lastFetchedAt: z.string().datetime({ offset: true }).optional(),
      errorMessage: z.string().optional()
    })
  ),
  offers: z.array(JobOfferSchema)
});

export type JobIndex = z.infer<typeof JobIndexSchema>;
