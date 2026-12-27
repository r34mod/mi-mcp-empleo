import type { LanguageRequirement } from "../domain/job-offer.js";
import type { NonTechRequirement, Sector } from "../domain/taxonomy.js";
import { getDefaultGeoResolver, type SpanishGeoResolver } from "../geo/resolver.js";
import { classifySector, extractRequirements } from "../normalizer/classifier.js";
import { extractFirstEmail } from "../normalizer/text.js";

export interface ExtractedCvProfileSuggestions {
  replyToEmail?: string;
  phone?: string;
  municipalityOrPostalCode?: string;
  targetSectors: Sector[];
  education: string[];
  requirements: NonTechRequirement[];
  languages: LanguageRequirement[];
  experienceYears: number;
  experienceSummary: string;
}

const PHONE_RE = /(?:\+34[\s.-]?)?(?:[6789]\d{2}[\s.-]?\d{3}[\s.-]?\d{3})/;

/**
 * Extrae sugerencias de perfil directamente del texto de un CV en español
 * (sin requerir claves de API externas de pago) para acelerar el alta del candidato.
 */
export function extractProfileSuggestionsFromText(
  rawText: string,
  geoResolver: SpanishGeoResolver = getDefaultGeoResolver()
): ExtractedCvProfileSuggestions {
  const text = rawText.replace(/\r\n/g, "\n").trim();
  if (!text) {
    return {
      targetSectors: [],
      education: [],
      requirements: [],
      languages: [],
      experienceYears: 0,
      experienceSummary: ""
    };
  }

  const replyToEmail = extractFirstEmail(text);
  const phoneMatch = PHONE_RE.exec(text);
  const phone = phoneMatch?.[0]?.replace(/\s+/g, " ").trim();

  const resolvedLoc = geoResolver.resolve({ rawText: text });
  const municipalityOrPostalCode = resolvedLoc?.postalCode || resolvedLoc?.municipality;

  // Detectamos sectores analizando líneas clave del CV
  const detectedSectors = new Set<Sector>();
  const primarySector = classifySector(text, text);
  if (primarySector !== "otros") {
    detectedSectors.add(primarySector);
  }
  for (const line of text.split("\n")) {
    const clean = line.trim();
    if (clean.length < 4 || clean.length > 140) continue;
    const sec = classifySector(clean);
    if (sec !== "otros") {
      detectedSectors.add(sec);
    }
  }

  const extractedReqs = extractRequirements(text);
  const education: string[] = [];
  if (extractedReqs.educationLevel) {
    education.push(extractedReqs.educationLevel);
  }

  // Extraemos años de experiencia si aparecen en el texto
  let experienceYears = extractedReqs.minExperienceYears ?? 0;
  if (experienceYears === 0) {
    const expMatch = /\b(\d{1,2})\s*(?:\+)?\s*a[nñ]os?\s+de\s+experiencia\b/i.exec(text);
    if (expMatch) {
      const parsed = Number(expMatch[1]);
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 45) {
        experienceYears = parsed;
      }
    }
  }

  const compactSummary = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length >= 20)
    .slice(0, 3)
    .join(" ")
    .slice(0, 450);

  return {
    replyToEmail,
    phone,
    municipalityOrPostalCode,
    targetSectors: [...detectedSectors].slice(0, 4),
    education,
    requirements: extractedReqs.tags,
    languages: extractedReqs.languages,
    experienceYears,
    experienceSummary: compactSummary
  };
}
