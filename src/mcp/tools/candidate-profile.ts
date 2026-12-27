import { z } from "zod";
import { LanguageRequirementSchema } from "../../domain/job-offer.js";
import {
  CONTRACT_TYPES,
  NON_TECH_REQUIREMENTS,
  SECTORS,
  WORK_SCHEDULES,
  WORKPLACE_MODES
} from "../../domain/taxonomy.js";
import { registerValidatedCv } from "../../profile/cv-validator.js";
import type { CandidateProfileRepository } from "../../profile/repository.js";
import { SendingModeSchema, type CandidateProfile } from "../../profile/schema.js";

export const UpsertCandidateProfileInputSchema = z.object({
  profile_id: z.string().default("default").describe("Identificador del perfil (por defecto 'default')."),
  active: z.boolean().optional().describe("Estado activo del perfil (false actúa como kill switch de envíos)."),
  full_name: z.string().min(2).describe("Nombre completo del candidato."),
  reply_to_email: z.string().email().describe("Correo electrónico de respuesta del candidato."),
  phone: z.string().min(6).max(30).optional().describe("Teléfono de contacto opcional."),
  municipality_or_postal_code: z
    .string()
    .min(2)
    .describe("Municipio o código postal español de residencia (p. ej. 'Getafe', '28901', 'Valencia')."),
  max_radius_km: z.number().min(1).max(500).default(30).describe("Radio máximo de desplazamiento en km."),
  education: z
    .array(z.string().min(2))
    .optional()
    .describe("Estudios y titulaciones reales del candidato."),
  experience_summary: z
    .string()
    .max(3000)
    .optional()
    .describe("Resumen breve y real de experiencia profesional."),
  experience_years: z.number().min(0).max(50).optional().describe("Años de experiencia laboral."),
  requirements: z
    .array(z.enum(NON_TECH_REQUIREMENTS))
    .optional()
    .describe("Carnets y certificaciones en vigor (p. ej. ['carnet_b', 'tpc_construccion', 'tip_seguridad'])."),
  languages: z.array(LanguageRequirementSchema).optional().describe("Idiomas y nivel MCER."),
  target_sectors: z
    .array(z.enum(SECTORS))
    .optional()
    .describe("Sectores objetivo (vacío = cualquier sector en España)."),
  target_roles: z
    .array(z.string().min(2))
    .optional()
    .describe("Puestos buscados (p. ej. ['electricista', 'mozo de almacén', 'enfermero'])."),
  work_schedules: z.array(z.enum(WORK_SCHEDULES)).optional(),
  contract_types: z.array(z.enum(CONTRACT_TYPES)).optional(),
  workplace_modes: z.array(z.enum(WORKPLACE_MODES)).optional(),
  min_annual_gross_eur: z.number().nonnegative().optional(),
  blocked_companies: z
    .array(z.string().min(2))
    .optional()
    .describe("Lista negra de empresas a las que nunca enviar el CV."),
  blocked_domains: z
    .array(z.string().min(2))
    .optional()
    .describe("Lista negra de dominios de correo a los que nunca enviar el CV."),
  no_own_vehicle: z
    .boolean()
    .optional()
    .describe("Si es true, excluye ofertas que exigen vehículo propio."),
  excluded_tags: z
    .array(z.enum(NON_TECH_REQUIREMENTS))
    .optional()
    .describe("Requisitos adicionales a excluir de la búsqueda."),
  sending_mode: SendingModeSchema.optional().describe(
    "Modo de envío: 'dry_run' (simulación segura), 'confirm_before_send' (pide confirmación) o 'autonomous' (envío autónomo con topes)."
  ),
  paused: z.boolean().optional().describe("Si es true, pausa inmediatamente todos los envíos automáticos."),
  max_per_day: z.number().int().min(1).max(50).optional(),
  max_per_hour: z.number().int().min(1).max(20).optional()
});

export type UpsertCandidateProfileInput = z.infer<typeof UpsertCandidateProfileInputSchema>;

export const GetCandidateProfileInputSchema = z.object({
  profile_id: z.string().default("default").describe("Identificador del perfil (por defecto 'default').")
});

export const RegisterCvInputSchema = z.object({
  profile_id: z.string().default("default").describe("Identificador del perfil al que asociar el CV."),
  file_path: z.string().min(1).describe("Ruta local al archivo CV en formato .pdf o .docx."),
  attachment_name: z
    .string()
    .min(5)
    .optional()
    .describe("Nombre profesional opcional del adjunto (p. ej. 'CV_Ana_Lopez.pdf').")
});

export function executeUpsertCandidateProfile(
  rawInput: UpsertCandidateProfileInput,
  repo: CandidateProfileRepository
) {
  const input = UpsertCandidateProfileInputSchema.parse(rawInput);
  const existing = repo.get(input.profile_id);
  const nowIso = new Date().toISOString();

  const merged: CandidateProfile = {
    id: input.profile_id,
    active: input.active ?? existing?.active ?? true,
    fullName: input.full_name,
    replyToEmail: input.reply_to_email,
    phone: input.phone ?? existing?.phone,
    location: {
      municipalityOrPostalCode: input.municipality_or_postal_code,
      maxRadiusKm: input.max_radius_km
    },
    education: input.education ?? existing?.education ?? [],
    experienceSummary: input.experience_summary ?? existing?.experienceSummary ?? "",
    experienceYears: input.experience_years ?? existing?.experienceYears ?? 0,
    requirements: input.requirements ?? existing?.requirements ?? [],
    languages: input.languages ?? existing?.languages ?? [],
    targetSectors: input.target_sectors ?? existing?.targetSectors ?? [],
    targetRoles: input.target_roles ?? existing?.targetRoles ?? [],
    workSchedules: input.work_schedules ?? existing?.workSchedules ?? [],
    contractTypes: input.contract_types ?? existing?.contractTypes ?? [],
    workplaceModes: input.workplace_modes ?? existing?.workplaceModes ?? [],
    minAnnualGrossEur: input.min_annual_gross_eur ?? existing?.minAnnualGrossEur,
    exclusions: {
      blockedCompanies: input.blocked_companies ?? existing?.exclusions.blockedCompanies ?? [],
      blockedDomains: input.blocked_domains ?? existing?.exclusions.blockedDomains ?? [],
      noOwnVehicle: input.no_own_vehicle ?? existing?.exclusions.noOwnVehicle ?? false,
      excludedTags: input.excluded_tags ?? existing?.exclusions.excludedTags ?? []
    },
    cv: existing?.cv,
    sendingPolicy: {
      mode: input.sending_mode ?? existing?.sendingPolicy.mode ?? "dry_run",
      paused: input.paused ?? existing?.sendingPolicy.paused ?? false,
      maxPerDay: input.max_per_day ?? existing?.sendingPolicy.maxPerDay ?? 10,
      maxPerHour: input.max_per_hour ?? existing?.sendingPolicy.maxPerHour ?? 5,
      cooldownDaysPerRecipient: existing?.sendingPolicy.cooldownDaysPerRecipient ?? 30
    },
    updatedAt: nowIso
  };

  const saved = repo.save(merged);
  return {
    saved: true,
    hasCvRegistered: Boolean(saved.cv),
    profile: saved
  };
}

export function executeGetCandidateProfile(
  rawInput: z.infer<typeof GetCandidateProfileInputSchema>,
  repo: CandidateProfileRepository
) {
  const { profile_id } = GetCandidateProfileInputSchema.parse(rawInput);
  const profile = repo.get(profile_id);
  if (!profile) {
    return {
      found: false,
      profileId: profile_id,
      availableProfiles: repo.listIds(),
      message: `No existe ningún perfil guardado con ID "${profile_id}". Usa upsert_candidate_profile para crearlo.`
    };
  }
  return {
    found: true,
    hasCvRegistered: Boolean(profile.cv),
    profile
  };
}

export function executeRegisterCv(
  rawInput: z.infer<typeof RegisterCvInputSchema>,
  repo: CandidateProfileRepository
) {
  const input = RegisterCvInputSchema.parse(rawInput);
  const profile = repo.get(input.profile_id);
  if (!profile) {
    return {
      registered: false,
      message: `Primero debes crear el perfil "${input.profile_id}" con upsert_candidate_profile antes de registrar el CV.`
    };
  }

  const cv = registerValidatedCv({
    sourceFilePath: input.file_path,
    fullName: profile.fullName,
    profileId: profile.id,
    privateDir: repo.privateDir,
    customAttachmentName: input.attachment_name
  });

  const updated = repo.save({
    ...profile,
    cv,
    updatedAt: new Date().toISOString()
  });

  return {
    registered: true,
    profileId: updated.id,
    cv: updated.cv,
    message: `CV "${cv.attachmentName}" validado (${cv.sizeBytes} bytes, SHA-256 ${cv.sha256.slice(0, 12)}…) y guardado de forma segura.`
  };
}
