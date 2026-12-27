import type { JobOffer } from "../domain/job-offer.js";
import type { NonTechRequirement, Sector } from "../domain/taxonomy.js";
import { normalizeSpanishText } from "../normalizer/text.js";
import type { ConventionRepository } from "../salaries/repository.js";
import type { CandidateProfile } from "./../profile/schema.js";

export interface CvCoachPillar {
  id: string;
  label: string;
  score: number;
  maxScore: number;
  summary: string;
}

export interface MarketRequirementGap {
  requirement: NonTechRequirement;
  label: string;
  demandCount: number;
  demandPct: number;
  presentInProfile: boolean;
}

export interface CvCoachAction {
  priority: "alta" | "media" | "baja";
  title: string;
  detail: string;
}

export interface CvCoachSalaryBenchmark {
  sector: Sector;
  agreementName: string;
  boeReference: string;
  minAnnualGrossEur: number;
  maxCategoryAnnualGrossEur: number;
  candidateMinAnnualGrossEur?: number;
  assessment: string;
}

export interface CvCoachReport {
  overallScore: number;
  grade: "Excelente" | "Sólido" | "Mejorable" | "Inicial";
  profileCompletionPct: number;
  analyzedOffersCount: number;
  pillars: CvCoachPillar[];
  topMarketKeywords: Array<{ keyword: string; count: number; presentInCv: boolean }>;
  requirementGaps: MarketRequirementGap[];
  salaryBenchmarks: CvCoachSalaryBenchmark[];
  actions: CvCoachAction[];
  aiRewritePrompt: string;
}

const REQUIREMENT_LABELS: Record<NonTechRequirement, string> = {
  carnet_b: "Carnet de conducir B",
  carnet_c_ce: "Carnet C / C+E",
  carnet_autobus_d: "Carnet D (Autobús)",
  carnet_adr: "Carnet ADR (Mercancías peligrosas)",
  carnet_carretillero: "Carnet de carretillero",
  vehiculo_propio: "Vehículo propio",
  manipulador_alimentos: "Manipulador de alimentos",
  master_profesorado: "Máster de Profesorado",
  certificado_delitos_sexuales: "Certificado negativo de delitos sexuales",
  disponibilidad_inmediata: "Disponibilidad inmediata",
  disponibilidad_turnos: "Disponibilidad para turnos rotativos",
  tpv_caja: "Manejo de TPV y caja",
  prl_basico: "PRL Básico",
  colegiacion_sanitaria: "Colegiación sanitaria / farmacéutica",
  colegiacion_abogacia: "Colegiación en Abogacía (ICAM/ICAB)",
  tpc_construccion: "TPC Construcción",
  tip_seguridad: "TIP Seguridad Privada",
  carnet_fitosanitarios: "Carnet de fitosanitarios",
  idiomas: "Idiomas acreditados"
};

const STOPWORDS = new Set([
  "para", "con", "sin", "por", "los", "las", "del", "una", "uno", "unos", "unas",
  "espana", "madrid", "barcelona", "valencia", "sevilla", "bilbao", "zaragoza",
  "malaga", "granada", "alicante", "murcia", "spain", "remote", "remoto",
  "senior", "junior", "manager", "specialist", "lead", "team", "work", "job",
  "empresa", "puesto", "trabajo", "oferta", "empleo", "area", "zona", "centro",
  "otros", "general", "tiempo", "completo", "parcial", "jornada", "contrato",
  "tecnologia_digital", "comercio_retail", "administracion_finanzas", "juridico_legal",
  "sanidad_cuidados", "educacion_formacion", "logistica_transporte", "hosteleria_turismo",
  "comercial_ventas", "industria_mantenimiento", "construccion_oficios", "atencion_cliente",
  "limpieza_seguridad", "agroalimentario"
]);

const ACTION_VERBS_RE =
  /\b(gestione|dirigi|coordine|implante|desarrolle|aumente|reduje|lidere|supervise|optimice|atendi|dispense|asesore|negocie|audite|imparti|organice|mejore|managed|led|built|increased|reduced|implemented|coordinated|delivered)\b/i;

const QUANTIFIED_IMPACT_RE = /(\d+\s*%|\+\s*\d+|\d+\s*(?:personas|clientes|tiendas|proyectos|pacientes|alumnos|euros|€|k\b|anos|años))/i;

export function computeProfileCompletion(profile: Partial<CandidateProfile>, cvText = ""): {
  pct: number;
  missingFields: string[];
} {
  const checks: Array<{ ok: boolean; weight: number; label: string }> = [
    { ok: Boolean(profile.fullName && profile.fullName.trim().length >= 3), weight: 12, label: "Nombre completo" },
    { ok: Boolean(profile.replyToEmail && profile.replyToEmail.includes("@")), weight: 12, label: "Correo de contacto" },
    { ok: Boolean(profile.phone && profile.phone.trim().length >= 7), weight: 8, label: "Teléfono de contacto" },
    { ok: Boolean(profile.location?.municipalityOrPostalCode), weight: 10, label: "Municipio o código postal" },
    { ok: Boolean(profile.targetSectors && profile.targetSectors.length > 0), weight: 12, label: "Al menos un sector objetivo" },
    { ok: Boolean(profile.education && profile.education.length > 0), weight: 12, label: "Estudios o titulación" },
    {
      ok: Boolean((profile.experienceSummary && profile.experienceSummary.trim().length >= 35) || cvText.trim().length >= 80),
      weight: 14,
      label: "Resumen real de experiencia (o texto del CV)"
    },
    { ok: Boolean(profile.targetRoles && profile.targetRoles.length > 0), weight: 8, label: "Puestos buscados" },
    { ok: Boolean(profile.cv), weight: 12, label: "Archivo CV verificado (.pdf o .docx)" }
  ];

  let score = 0;
  const missingFields: string[] = [];
  for (const item of checks) {
    if (item.ok) score += item.weight;
    else missingFields.push(item.label);
  }
  return { pct: Math.min(100, score), missingFields };
}

/**
 * Analiza un perfil y el texto del CV frente a las ofertas reales indexadas en España
 * y los Convenios Colectivos BOE, devolviendo puntuación 0-100, brechas reales de mercado
 * y acciones priorizadas sin requerir APIs externas de pago.
 */
export function analyzeCvAgainstMarket(params: {
  profile: Partial<CandidateProfile>;
  cvText?: string;
  offers: readonly JobOffer[];
  conventionRepository?: ConventionRepository;
}): CvCoachReport {
  const { profile, offers, conventionRepository } = params;
  const cvText = (params.cvText ?? "").trim();
  const combinedText = [
    profile.experienceSummary ?? "",
    (profile.education ?? []).join(" "),
    (profile.targetRoles ?? []).join(" "),
    cvText
  ].join("\n");
  const normCombined = normalizeSpanishText(combinedText);

  const targetSectors = new Set<Sector>(profile.targetSectors ?? []);
  const relevantOffers =
    targetSectors.size > 0
      ? offers.filter((o) => targetSectors.has(o.sector))
      : [...offers];
  const samplePool = relevantOffers.length >= 5 ? relevantOffers : [...offers];

  // 1. Completitud y contacto (25 pts)
  const completion = computeProfileCompletion(profile, cvText);
  const p1Score = Math.round((completion.pct / 100) * 25);

  // 2. Palabras clave más demandadas en las ofertas reales del sector (25 pts)
  const kwCounts = new Map<string, number>();
  for (const offer of samplePool) {
    const seenInOffer = new Set<string>();
    const tokens = [
      ...normalizeSpanishText(offer.title).split(" "),
      ...offer.keywords.map((k) => normalizeSpanishText(k))
    ];
    for (const token of tokens) {
      if (token.length < 4 || /^\d+$/.test(token) || STOPWORDS.has(token)) continue;
      seenInOffer.add(token);
    }
    for (const kw of seenInOffer) {
      kwCounts.set(kw, (kwCounts.get(kw) ?? 0) + 1);
    }
  }

  const topKeywords = [...kwCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([keyword, count]) => ({
      keyword,
      count,
      presentInCv: normCombined.includes(keyword)
    }));

  const matchedKwCount = topKeywords.filter((k) => k.presentInCv).length;
  const p2Score =
    topKeywords.length > 0 ? Math.min(25, Math.round((matchedKwCount / Math.min(8, topKeywords.length)) * 25)) : 15;

  // 3. Requisitos y certificaciones demandadas en el mercado real (20 pts)
  const reqCounts = new Map<NonTechRequirement, number>();
  for (const offer of samplePool) {
    for (const tag of offer.requirements.tags) {
      reqCounts.set(tag, (reqCounts.get(tag) ?? 0) + 1);
    }
  }

  const profileReqs = new Set<NonTechRequirement>(profile.requirements ?? []);
  const requirementGaps: MarketRequirementGap[] = [...reqCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([requirement, demandCount]) => ({
      requirement,
      label: REQUIREMENT_LABELS[requirement] ?? requirement,
      demandCount,
      demandPct: samplePool.length > 0 ? Math.round((demandCount / samplePool.length) * 100) : 0,
      presentInProfile: profileReqs.has(requirement)
    }));

  const coveredReqs = requirementGaps.filter((g) => g.presentInProfile).length;
  const p3Score =
    requirementGaps.length > 0
      ? Math.min(20, Math.round(((coveredReqs + 1) / (requirementGaps.length + 1)) * 20))
      : 16;

  // 4. Claridad, logros cuantificados y verbos de acción (20 pts)
  let p4Score = 4;
  const hasRichText = combinedText.trim().length >= 160;
  const hasActionVerbs = ACTION_VERBS_RE.test(normCombined);
  const hasMetrics = QUANTIFIED_IMPACT_RE.test(combinedText);
  const hasLanguages = (profile.languages?.length ?? 0) > 0 || /\b(ingles|frances|aleman|catalan|euskera|gallego|valenciano|b1|b2|c1|c2)\b/.test(normCombined);
  if (hasRichText) p4Score += 5;
  if (hasActionVerbs) p4Score += 4;
  if (hasMetrics) p4Score += 4;
  if (hasLanguages) p4Score += 3;
  p4Score = Math.min(20, p4Score);

  // 5. Integridad técnica del archivo CV (10 pts)
  const p5Score = profile.cv ? 10 : 0;

  const pillars: CvCoachPillar[] = [
    {
      id: "completeness",
      label: "Perfil y contacto",
      score: p1Score,
      maxScore: 25,
      summary:
        completion.missingFields.length === 0
          ? "Todos los datos clave están completos."
          : `Faltan ${completion.missingFields.length} campos clave (${completion.missingFields.slice(0, 2).join(", ")}).`
    },
    {
      id: "keywords",
      label: "Encaje con ofertas reales",
      score: p2Score,
      maxScore: 25,
      summary: `${matchedKwCount} de ${topKeywords.length} términos frecuentes de tu sector aparecen en tu perfil/CV.`
    },
    {
      id: "requirements",
      label: "Requisitos y certificaciones",
      score: p3Score,
      maxScore: 20,
      summary:
        requirementGaps.length > 0
          ? `Cubres ${coveredReqs} de los ${requirementGaps.length} requisitos más repetidos en las vacantes analizadas.`
          : "Sin requisitos obligatorios bloqueantes detectados en tu sector."
    },
    {
      id: "impact",
      label: "Impacto y redacción",
      score: p4Score,
      maxScore: 20,
      summary:
        hasActionVerbs && hasMetrics
          ? "Incluyes logros medibles y verbos de acción claros."
          : "Añade cifras concretas (equipos, ventas, años, % de mejora) y verbos de acción."
    },
    {
      id: "file",
      label: "Archivo CV verificado",
      score: p5Score,
      maxScore: 10,
      summary: profile.cv
        ? `PDF/DOCX verificado (${profile.cv.attachmentName}).`
        : "Sube tu PDF o DOCX para verificar que no esté corrupto ni supere 5 MB."
    }
  ];

  const overallScore = Math.min(
    100,
    pillars.reduce((acc, p) => acc + p.score, 0)
  );
  const grade: CvCoachReport["grade"] =
    overallScore >= 82
      ? "Excelente"
      : overallScore >= 65
        ? "Sólido"
        : overallScore >= 45
          ? "Mejorable"
          : "Inicial";

  // Referencia salarial BOE para los sectores elegidos
  const salaryBenchmarks: CvCoachSalaryBenchmark[] = [];
  if (conventionRepository) {
    const sectorsToInspect: Sector[] =
      targetSectors.size > 0 ? [...targetSectors].slice(0, 3) : ["comercio_retail", "administracion_finanzas"];
    for (const sec of sectorsToInspect) {
      const matches = conventionRepository.lookup({ sector: sec });
      const first = matches[0]?.agreement;
      if (!first || first.categories.length === 0) continue;
      const mins = first.categories.map((c) => c.annualGrossMinEur);
      const minAnnual = Math.min(...mins);
      const maxAnnual = Math.max(...mins);
      const candidateMin = profile.minAnnualGrossEur;
      let assessment = `Las tablas mínimas del convenio van de ${minAnnual.toLocaleString("es-ES")} € a ${maxAnnual.toLocaleString("es-ES")} € brutos/año.`;
      if (candidateMin) {
        if (candidateMin < minAnnual) {
          assessment = `Tu mínimo (${candidateMin.toLocaleString("es-ES")} €) está por debajo del mínimo base del convenio (${minAnnual.toLocaleString("es-ES")} €). Puedes subir tu expectativa salarial.`;
        } else if (candidateMin <= maxAnnual) {
          assessment = `Tu expectativa (${candidateMin.toLocaleString("es-ES")} €) encaja dentro de las tablas base del convenio (${minAnnual.toLocaleString("es-ES")}–${maxAnnual.toLocaleString("es-ES")} €).`;
        } else {
          assessment = `Tu expectativa (${candidateMin.toLocaleString("es-ES")} €) supera la tabla base del convenio (${maxAnnual.toLocaleString("es-ES")} €): destaca experiencia senior, idiomas o especialidad en el CV para justificar pluses.`;
        }
      }
      salaryBenchmarks.push({
        sector: sec,
        agreementName: first.name,
        boeReference: first.boeReference,
        minAnnualGrossEur: minAnnual,
        maxCategoryAnnualGrossEur: maxAnnual,
        candidateMinAnnualGrossEur: candidateMin,
        assessment
      });
    }
  }

  // Acciones priorizadas y concretas
  const actions: CvCoachAction[] = [];
  if (!profile.cv) {
    actions.push({
      priority: "alta",
      title: "Sube tu archivo CV en formato PDF",
      detail:
        "Un PDF limpio (< 5 MB, con texto seleccionable y sin columnas complejas) supera mejor los filtros ATS de grandes empresas y queda listo para adjuntar sin errores."
    });
  }

  const missingKw = topKeywords.filter((k) => !k.presentInCv).slice(0, 5);
  if (missingKw.length > 0) {
    actions.push({
      priority: "alta",
      title: `Incorpora palabras clave reales de tu sector (${missingKw.map((k) => k.keyword).join(", ")})`,
      detail: `Analizamos ${samplePool.length} ofertas activas en España y estos términos se repiten con fuerza. Inclúyelos solo si corresponden a tu experiencia real.`
    });
  }

  const missingReqs = requirementGaps.filter((g) => !g.presentInProfile && g.demandPct >= 10).slice(0, 3);
  if (missingReqs.length > 0) {
    actions.push({
      priority: "alta",
      title: `Destaca requisitos muy demandados: ${missingReqs.map((r) => r.label).join(", ")}`,
      detail: `Aparecen en hasta el ${missingReqs[0]!.demandPct}% de las vacantes analizadas. Si cuentas con alguno, márcalo en tu perfil y ponlo visible en el primer tercio de tu CV.`
    });
  }

  if (!hasMetrics) {
    actions.push({
      priority: "media",
      title: "Cuantifica resultados concretos en cada experiencia",
      detail:
        "Sustituye frases genéricas por logros medibles (p. ej. 'Gestión de caja y equipo de 6 personas', 'Reducción del tiempo de preparación en un 20%', '4 años de experiencia')."
    });
  }

  if (!hasActionVerbs) {
    actions.push({
      priority: "media",
      title: "Usa verbos de acción en primera persona o infinitivo activo",
      detail:
        "Arranca tus viñetas con verbos como 'Coordiné', 'Gestioné', 'Implanté', 'Asesoré' o 'Optimicé' para facilitar la lectura en menos de 10 segundos."
    });
  }

  if (!hasLanguages) {
    actions.push({
      priority: "baja",
      title: "Indica tu nivel de idiomas con escala MCER (B1, B2, C1)",
      detail:
        "En España muchas ofertas filtran por nivel oficial de inglés o lenguas cooficiales (catalán, euskera, gallego, valenciano). Especificar el nivel evita descartes automáticos."
    });
  }

  if (completion.missingFields.length > 0) {
    actions.push({
      priority: "media",
      title: `Completa tu perfil (${completion.pct}% actual)`,
      detail: `Te falta rellenar: ${completion.missingFields.join(", ")}.`
    });
  }

  const aiRewritePrompt = [
    "Actúa como un especialista en selección y mejora de currículums en España.",
    `Mi puntuación actual de CV frente a ${samplePool.length} ofertas reales es ${overallScore}/100 (${grade}).`,
    `Perfil: ${profile.fullName || "Candidato"} | Ubicación: ${profile.location?.municipalityOrPostalCode || "España"} | Estudios: ${(profile.education ?? []).join(", ") || "No especificados"}`,
    `Resumen/CV actual:\n${combinedText || "(Sin texto todavía)"}`,
    missingKw.length > 0
      ? `Palabras clave frecuentes en ofertas reales que hoy me faltan: ${missingKw.map((k) => k.keyword).join(", ")}.`
      : "",
    missingReqs.length > 0
      ? `Requisitos frecuentes en mi sector: ${missingReqs.map((r) => `${r.label} (${r.demandPct}%)`).join(", ")}.`
      : "",
    "TAREA: Reescribe mi perfil profesional y 4 viñetas de experiencia de alto impacto en español natural, SIN INVENTAR ningún dato ni experiencia que no aparezca arriba, optimizado para superar filtros ATS en España."
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    overallScore,
    grade,
    profileCompletionPct: completion.pct,
    analyzedOffersCount: samplePool.length,
    pillars,
    topMarketKeywords: topKeywords,
    requirementGaps,
    salaryBenchmarks,
    actions,
    aiRewritePrompt
  };
}
