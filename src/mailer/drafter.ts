import { createHash } from "node:crypto";
import type { JobOffer } from "../domain/job-offer.js";
import type { CandidateProfile } from "../profile/schema.js";

export interface DraftedEmail {
  subject: string;
  bodyText: string;
  bodyHash: string;
  usedOfferSubjectInstruction: boolean;
}

export type ComposedEmail = DraftedEmail;

const PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /\{\{[^}]+\}\}/,
  /\[(?:tu\s+nombre|nombre|apellido|empresa|puesto|ciudad|tel[eé]fono|email|fecha|todo|tbd|rellenar|completar|insertar[^\]]*)\]/i,
  /\b(?:TODO|TBD|FIXME|PLACEHOLDER|LOREM IPSUM|XXX)\b/,
  /<(?:nombre|empresa|puesto|telefono|email|fecha)>/i
];

export function findUnresolvedPlaceholders(text: string): string[] {
  const found: string[] = [];
  for (const re of PLACEHOLDER_PATTERNS) {
    const match = re.exec(text);
    if (match) {
      found.push(match[0]);
    }
  }
  return found;
}

/**
 * Si las instrucciones de la oferta (o la descripción) exigen un asunto literal
 * (p. ej. "indicando en el asunto 'Cocinero Valencia'"), lo extrae exactamente.
 */
export function extractRequiredSubjectFromInstructions(
  instructions?: string,
  descriptionSnippet?: string
): string | undefined {
  const sources = [instructions, descriptionSnippet].filter((s): s is string => Boolean(s));
  for (const text of sources) {
    const match =
      /(?:asunto|referencia|ref\.?)\s*(?:de\s*correo\s*)?(?::\s*)?['"«]([^'"»]{3,120})['"»]/i.exec(
        text
      );
    if (match?.[1]?.trim()) {
      return match[1].trim();
    }
  }
  return undefined;
}

/**
 * Redactor seguro: genera asunto y cuerpo breve en español usando exclusivamente
 * datos reales del perfil del candidato (sin inventar experiencia, titulaciones ni idiomas).
 */
export function draftApplicationEmail(
  profile: CandidateProfile,
  offer: JobOffer,
  overrides: { subject?: string; bodyText?: string } = {}
): DraftedEmail {
  const requiredSubject = extractRequiredSubjectFromInstructions(
    offer.application.instructions,
    offer.descriptionSnippet
  );
  const subject =
    overrides.subject?.trim() ||
    requiredSubject ||
    `Candidatura: ${offer.title} - ${profile.fullName}`;

  if (overrides.bodyText?.trim()) {
    const bodyText = overrides.bodyText.trim();
    return {
      subject,
      bodyText,
      bodyHash: createHash("sha256").update(bodyText).digest("hex"),
      usedOfferSubjectInstruction: Boolean(!overrides.subject?.trim() && requiredSubject)
    };
  }

  const lines: string[] = [
    `Estimado equipo de selección de ${offer.company},`,
    "",
    `Les escribo para presentar mi candidatura al puesto de ${offer.title} en ${offer.location.municipality} (${offer.location.province}).`
  ];

  if (profile.education.length > 0) {
    lines.push("", `Formación: ${profile.education.join("; ")}.`);
  }

  if (profile.experienceSummary.trim()) {
    lines.push("", profile.experienceSummary.trim());
  } else if (profile.experienceYears > 0) {
    lines.push(
      "",
      `Cuento con ${profile.experienceYears} ${profile.experienceYears === 1 ? "año" : "años"} de experiencia profesional relacionada.`
    );
  }

  const matchedTags = offer.requirements.tags.filter((tag) => profile.requirements.includes(tag));
  if (matchedTags.length > 0) {
    const readableTags = matchedTags.map((t) => t.replace(/_/g, " ")).join(", ");
    lines.push("", `Requisitos y certificaciones en vigor: ${readableTags}.`);
  }

  if (profile.languages.length > 0) {
    const langList = profile.languages
      .map((l) => (l.level ? `${l.language} (${l.level})` : l.language))
      .join(", ");
    lines.push("", `Idiomas: ${langList}.`);
  }

  lines.push(
    "",
    "Adjunto mi currículum vitae actualizado para ampliar la información sobre mi perfil. Quedo a su entera disposición para mantener una entrevista.",
    "",
    "Un saludo cordial,",
    profile.fullName,
    profile.phone ? `${profile.replyToEmail} | Tel.: ${profile.phone}` : profile.replyToEmail
  );

  const bodyText = lines.join("\n");
  return {
    subject,
    bodyText,
    bodyHash: createHash("sha256").update(bodyText).digest("hex"),
    usedOfferSubjectInstruction: Boolean(requiredSubject)
  };
}

export { draftApplicationEmail as composeApplicationEmail };
