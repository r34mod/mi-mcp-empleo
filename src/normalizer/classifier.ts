import type {
  JobRequirements,
  LanguageRequirement,
  PublishedSalary
} from "../domain/job-offer.js";
import type {
  ContractType,
  NonTechRequirement,
  Sector,
  WorkSchedule,
  WorkplaceMode
} from "../domain/taxonomy.js";
import { normalizeSpanishText } from "./text.js";

const SECTOR_RULES: ReadonlyArray<{ sector: Sector; patterns: RegExp[] }> = [
  {
    sector: "educacion_formacion",
    patterns: [
      /\b(profesora?|maestr[oa]|docente|educadora?|orientadora? escolar|pedagog[oa]?|colegio|colegio privado|colegio concertado|concertad[oa]|oposiciones|instituto|academia|escuela infantil|guarderia|formacion profesional|eso|bachillerato|tutora? escolar|centro concertado|teacher|professor|instructor|learning and development|learning & development|trainer)\b/
    ]
  },
  {
    sector: "hosteleria_turismo",
    patterns: [
      /\b(camarer[oa]|cociner[oa]|barista|bartender|ayudante de cocina|jef[ea] de cocina|jef[ea] de sala|maitre|restaurante|cafeteria|hotel|hotels|recepcionista de hotel|camarera de pisos|hosteleria|fregaplatos|pizzer[oa]|front desk|housekeeping|food and beverage|hospitality|waiter|waitress|chef|cook|concierge|eventos|event manager|experience manager)\b/
    ]
  },
  {
    sector: "comercio_retail",
    patterns: [
      /\b(cajer[oa]|reponedora?|dependient[ae]|vendedora?(?: de tienda| moda)?|tienda de ropa|moda|textil|boutique|encargad[oa] de tienda|store manager|department manager|team manager|area manager|retail assistant|retail|supermercado|hipermercado|comercio|escaparatista|visual merchandiser|visual merchandising|charcuter[oa]|carnicer[oa]|pescader[oa]|fruter[oa]|panader[oa] tienda|sales assistant|alimentacion tienda|vendedor especialista|jefe de sector|jefe de seccion|responsable de tienda|stock assistant|caja y reposicion)\b/
    ]
  },
  {
    sector: "logistica_transporte",
    patterns: [
      /\b(moz[oa] de almacen|carretiller[oa]|repartidora?|conductora?|chofer|transportista|logistica|logistics|almacen|warehouse|preparadora? de pedidos|picking|paqueteria|ultima milla|trafico y transporte|conductora? autobus|conductora? autocar|mensajer[oa]|supply chain|customs|aduanas|freight|fleet|inventory|planificador de demanda|operaciones logisticas)\b/
    ]
  },
  {
    sector: "juridico_legal",
    patterns: [
      /\b(abogad[oa]|letrad[oa]|jurista|despacho de abogados|asesoria juridica|procuradora?|derecho laboral|derecho mercantil|derecho fiscal|derecho civil|derecho penal|derecho procesal|compliance officer|compliance|abogacia|paralegal|colegio de abogados|icam|icab|legal counsel|legal|lawyer|attorney|litigation|corporate m&a|privacy|data protection|proteccion de datos|rgpd|gdpr)\b/
    ]
  },
  {
    sector: "sanidad_cuidados",
    patterns: [
      /\b(farmaceutic[oa]|farmacia|oficina de farmacia|tecnic[oa] de farmacia|tecnic[oa] en farmacia|auxiliar de farmacia|parafarmacia|adjunt[oa] de farmacia|sustitut[oa] de farmacia|enfermer[oa]|medic[oa]|fisioterapeuta|auxiliar de enfermeria|tcae|gerocultora?|clinica|hospital|odontolog[oa]|psicolog[oa]|nutricionista|cuidados|residencia mayores|terapeuta ocupacional|higienista dental|optic[oa]|veterinari[oa] clinica|pharmacist|pharmacy|pharma|microbiologia|microbiology|laboratorio|laboratory|clinical|medical devices|biotech|biologo|quimic[oa]|ensayos clinicos)\b/
    ]
  },
  {
    sector: "administracion_finanzas",
    patterns: [
      /\b(administrativ[oa]|auxiliar administrativ[oa]|oficial administrativ[oa]|contable|contabilidad|accountant|accounting|accounts payable|accounts receivable|ade|fiscal|tax|asesora? laboral|nominas|payroll|facturacion|billing|tesoreria|treasury|auditora?|auditoria|audit|controller|back office|secretariado|banca|gestora? bancari[oa]|recursos humanos|rrhh|human resources|people & culture|people and culture|recruiter|talent acquisition|tecnic[oa] de seleccion|analista financiero|financier[oa]|finance|financial|business analyst|analista funcional|procurement|buyer|compras|fraud specialist|risk analyst|afc analyst|operations analyst|office manager|administrator)\b/
    ]
  },
  {
    sector: "limpieza_seguridad",
    patterns: [
      /\b(vigilante de seguridad|escolta|seguridad privada|controlador de accesos|auxiliar de servicios|limpiador|limpieza|cristalero|conserje|portero|jardinero|mantenimiento de jardines|socorrista|control de plagas)\b/
    ]
  },
  {
    sector: "agroalimentario",
    patterns: [
      /\b(peon agricola|agricultor|tractorista|ganadero|industria carnica|matadero|despiece|carnicero industrial|operario alimentario|industria alimentaria|bodega|enologo|almazara|invernadero|recoleccion|fruta|hortofruticola|ingeniero agronomo|calidad alimentaria|food safety|seguridad alimentaria)\b/
    ]
  },
  {
    sector: "industria_mantenimiento",
    patterns: [
      /\b(operario de fabrica|operario de produccion|mantenimiento industrial|electromecanico|mecanico|soldador|tornero|fresador|calderero|tecnico de mantenimiento|planta industrial|automocion|automotive|cnc|metalurgia|siderurgia|chapista|pintor industrial|operario metal|mechanical engineer|electrical engineer|manufacturing|quality engineer|industrial engineer|production manager|maintenance|embedded|hardware engineer|tecnico de calidad|ingeniero industrial|ingeniero mecanico)\b/
    ]
  },
  {
    sector: "atencion_cliente",
    patterns: [
      /\b(atencion al cliente|call center|teleoperador|contact center|soporte telefonico|recepcionista|gestor telefonico|customer service|customer support|customer success|support specialist|helpdesk|service desk|sac)\b/
    ]
  },
  {
    sector: "comercial_ventas",
    patterns: [
      /\b(comercial|agente comercial|agente inmobiliario|asesor inmobiliario|asesor comercial|ejecutivo de cuentas|account executive|account development|account manager|key account|kam|sdr|bdr|sales|business development|promotor|azafato|captador|marketing|growth|community manager|trafico digital|ventas b2b|delegado comercial|visitador medico|partnerships|brand manager|presales|solutions consultant)\b/
    ]
  },
  {
    sector: "construccion_oficios",
    patterns: [
      /\b(albanil|electricista|fontanero|carpintero|pintor|jefe de obra|encargado de obra|peon de obra|oficial de primera|oficial de segunda|ferralla|climatizacion|hvac|frigorista|construccion|reformas|pladur|yesero|gruista|instalador fotovoltaico|instalador solar|arquitecto tecnico|aparejador|instalador)\b/
    ]
  },
  {
    sector: "tecnologia_digital",
    patterns: [
      /\b(desarrollador|programador|developer|software engineer|engineer|devops|data scientist|data engineer|analytics engineer|analista de datos|soporte it|administrador de sistemas|infraestructura de sistemas|it infrastructure|ciberseguridad|cybersecurity|security engineer|frontend|backend|fullstack|full stack|qa engineer|qa automation|tester|cloud engineer|cloud architect|solutions architect|customer architect|sre|arquitecto software|consultor sap|consultor it|sap|salesforce|disenador ux|ux|ui designer|product manager|product operations|scrum master|agile coach|machine learning|ai engineer|tech lead|engineering manager|sistemas|informatico|informatica)\b/
    ]
  }
];

export function classifySector(
  title: string,
  description = "",
  defaultSector?: Sector
): Sector {
  const normTitle = normalizeSpanishText(title);
  for (const rule of SECTOR_RULES) {
    if (rule.patterns.some((p) => p.test(normTitle))) {
      return rule.sector;
    }
  }

  const normDesc = normalizeSpanishText(description);
  for (const rule of SECTOR_RULES) {
    if (rule.patterns.some((p) => p.test(normDesc))) {
      return rule.sector;
    }
  }

  return defaultSector ?? "otros";
}

export function classifySchedule(text: string): {
  schedule?: WorkSchedule;
  weeklyHours?: number;
} {
  const norm = normalizeSpanishText(text);

  let weeklyHours: number | undefined;
  const hoursMatch = /\b(\d{1,2})\s*(?:h|hs|horas)\s*(?:\/\s*semana|semanales|a la semana)?\b/.exec(
    norm
  );
  if (hoursMatch) {
    const parsed = Number(hoursMatch[1]);
    if (parsed >= 4 && parsed <= 45) {
      weeklyHours = parsed;
    }
  }

  let schedule: WorkSchedule | undefined;
  if (/\b(fines de semana|fin de semana|sabados y domingos|weekend)\b/.test(norm)) {
    schedule = "fines_de_semana";
  } else if (/\b(turnos rotativos|a turnos|por turnos|turno de manana|turno de tarde|turno de noche|turno partido|rotativo)\b/.test(norm)) {
    schedule = "turnos";
  } else if (/\b(jornada intensiva|horario intensivo|intensiva de manana|intensiva de tarde)\b/.test(norm)) {
    schedule = "intensiva";
  } else if (/\b(jornada parcial|media jornada|tiempo parcial|part time)\b/.test(norm)) {
    schedule = "parcial";
  } else if (/\b(jornada completa|tiempo completo|full time|40 horas|40h)\b/.test(norm)) {
    schedule = "completa";
  } else if (weeklyHours !== undefined) {
    schedule = weeklyHours < 35 ? "parcial" : "completa";
  }

  return { schedule, weeklyHours };
}

export function classifyContractType(text: string): ContractType | undefined {
  const norm = normalizeSpanishText(text);
  if (/\b(fijo discontinuo|fija discontinua)\b/.test(norm)) return "fijo_discontinuo";
  if (/\b(sustitucion|interinidad|baja maternal|baja paternal|cubrir baja|excedencia)\b/.test(norm)) {
    return "sustitucion";
  }
  if (/\b(practicas|beca|becario|formativo|contrato de formacion|internship)\b/.test(norm)) {
    return "practicas";
  }
  if (/\b(indefinido|indefinida|contrato fijo|estable|permanent)\b/.test(norm)) {
    return "indefinido";
  }
  if (/\b(temporal|duracion determinada|campana|refuerzo verano|refuerzo navidad|obra y servicio|ett)\b/.test(norm)) {
    return "temporal";
  }
  return undefined;
}

export function classifyWorkplaceMode(text: string): WorkplaceMode {
  const norm = normalizeSpanishText(text);
  if (/\b(hibrido|hibrida|teletrabajo parcial|modalidad mixta|dias en oficina)\b/.test(norm)) {
    return "hibrido";
  }
  if (/\b(100% remoto|teletrabajo total|trabajo en remoto|remote|desde casa)\b/.test(norm)) {
    return "remoto";
  }
  return "presencial";
}

const REQUIREMENT_PATTERNS: ReadonlyArray<{ tag: NonTechRequirement; pattern: RegExp }> = [
  { tag: "carnet_b", pattern: /\b(carnet b|permiso b|permiso de conducir b|carnet de conducir|licencia b)\b/ },
  { tag: "carnet_c_ce", pattern: /\b(carnet c|carnet c\+e|permiso c|cap en vigor|tacografo|trailer)\b/ },
  { tag: "carnet_autobus_d", pattern: /\b(carnet d|permiso d|cap viajeros|conductor de autobus|autocar)\b/ },
  { tag: "carnet_adr", pattern: /\b(carnet adr|adr basico|adr cisternas|mercancias peligrosas)\b/ },
  { tag: "carnet_carretillero", pattern: /\b(carnet de carretillero|carretilla elevadora|carretilla frontal|retractil|transpaleta electrica)\b/ },
  { tag: "vehiculo_propio", pattern: /\b(vehiculo propio|coche propio|moto propia|disponer de vehiculo)\b/ },
  { tag: "manipulador_alimentos", pattern: /\b(manipulador de alimentos|manipulacion de alimentos|carnet de manipulador|appcc)\b/ },
  { tag: "master_profesorado", pattern: /\b(master de profesorado|master del profesorado|master en formacion del profesorado|cap docente|habilitacion docente)\b/ },
  { tag: "certificado_delitos_sexuales", pattern: /\b(certificado de delitos sexuales|delitos de naturaleza sexual|certificado negativo de delitos)\b/ },
  { tag: "disponibilidad_inmediata", pattern: /\b(incorporacion inmediata|disponibilidad inmediata)\b/ },
  { tag: "disponibilidad_turnos", pattern: /\b(disponibilidad para turnos|disponibilidad horaria|turnos rotativos|fines de semana y festivos)\b/ },
  { tag: "tpv_caja", pattern: /\b(manejo de tpv|tpv|arqueo de caja|cobro en caja|manejo de caja)\b/ },
  { tag: "prl_basico", pattern: /\b(prl|prevencion de riesgos laborales|curso 60 horas|curso 20 horas)\b/ },
  { tag: "colegiacion_sanitaria", pattern: /\b(colegiacion sanitaria|colegio de farmaceuticos|colegio de enfermeria|colegio de medicos|colegiacion farmaceutica)\b/ },
  { tag: "colegiacion_abogacia", pattern: /\b(colegiacion abogacia|colegio de abogados|icam|icab|abogad[oa] colegiad[oa]|letrad[oa] colegiad[oa]|master de acceso a la abogacia|colegiad[oa] ejerciente)\b/ },
  { tag: "tpc_construccion", pattern: /\b(tpc|tarjeta profesional de la construccion)\b/ },
  { tag: "tip_seguridad", pattern: /\b(tip en vigor|tip de vigilante|tarjeta de identidad profesional|habilitacion vigilante|vigilante habilitado)\b/ },
  { tag: "carnet_fitosanitarios", pattern: /\b(carnet de fitosanitarios|aplicador de fitosanitarios|productos fitosanitarios|manipulador fitosanitarios)\b/ }
];

const LANGUAGE_PATTERNS: ReadonlyArray<{ language: string; pattern: RegExp }> = [
  { language: "inglés", pattern: /\bingles\b/ },
  { language: "francés", pattern: /\bfrances\b/ },
  { language: "alemán", pattern: /\baleman\b/ },
  { language: "italiano", pattern: /\bitaliano\b/ },
  { language: "portugués", pattern: /\bportugues\b/ },
  { language: "catalán", pattern: /\bcatalan\b/ },
  { language: "euskera", pattern: /\beuskera\b/ },
  { language: "gallego", pattern: /\bgallego\b/ },
  { language: "valenciano", pattern: /\bvalenciano\b/ }
];

export function extractRequirements(text: string): JobRequirements {
  const norm = normalizeSpanishText(text);
  const tags = new Set<NonTechRequirement>();

  for (const { tag, pattern } of REQUIREMENT_PATTERNS) {
    if (pattern.test(norm)) {
      tags.add(tag);
    }
  }

  // Desambiguación de "colegiado/a" o "colegiación" genérica entre abogacía y sanidad/farmacia
  if (
    /\b(colegiacion|colegiad[oa]|numero de colegiad[oa])\b/.test(norm) &&
    !tags.has("colegiacion_sanitaria") &&
    !tags.has("colegiacion_abogacia")
  ) {
    if (/\b(abogad[oa]|letrad[oa]|jurista|despacho de abogados|derecho|procuradora?|abogacia)\b/.test(norm)) {
      tags.add("colegiacion_abogacia");
    } else {
      tags.add("colegiacion_sanitaria");
    }
  }

  const languages: LanguageRequirement[] = [];
  for (const { language, pattern } of LANGUAGE_PATTERNS) {
    if (pattern.test(norm)) {
      const levelRegex = new RegExp(
        `${pattern.source}[^.;,\\n]{0,25}\\b(a1|a2|b1|b2|c1|c2|nativo|bilingue|alto|medio)\\b`
      );
      const match = levelRegex.exec(norm);
      let level: LanguageRequirement["level"];
      const rawLevel = match?.[1]?.toUpperCase();
      if (rawLevel === "A1" || rawLevel === "A2" || rawLevel === "B1" || rawLevel === "B2" || rawLevel === "C1" || rawLevel === "C2") {
        level = rawLevel;
      } else if (rawLevel === "NATIVO" || rawLevel === "BILINGUE") {
        level = "nativo";
      } else if (rawLevel === "ALTO") {
        level = "C1";
      } else if (rawLevel === "MEDIO") {
        level = "B1";
      } else {
        level = "valorado";
      }
      languages.push({ language, level });
    }
  }

  if (languages.length > 0) {
    tags.add("idiomas");
  }

  let minExperienceYears: number | undefined;
  const expMatch =
    /\b(?:minimo\s+)?(\d{1,2})\s*(?:\+|a\s+\d{1,2})?\s*anos?\s+de\s+experiencia\b|\bexperiencia\s+(?:minima\s+)?(?:de\s+)?(\d{1,2})\s*anos?\b/.exec(
      norm
    );
  if (expMatch) {
    const num = Number(expMatch[1] ?? expMatch[2]);
    if (Number.isFinite(num) && num >= 0 && num <= 25) {
      minExperienceYears = num;
    }
  } else if (/\bsin experiencia\b|\bno se requiere experiencia\b/.test(norm)) {
    minExperienceYears = 0;
  }

  let educationLevel: string | undefined;
  if (/\b(grado en ade|licenciatura en ade|administracion y direccion de empresas)\b/.test(norm)) {
    educationLevel = "Grado en ADE / Economía";
  } else if (/\b(master de acceso a la abogacia|grado en derecho|licenciatura en derecho)\b/.test(norm)) {
    educationLevel = "Grado en Derecho / Abogacía";
  } else if (/\b(grado en farmacia|licenciatura en farmacia)\b/.test(norm)) {
    educationLevel = "Grado en Farmacia";
  } else if (/\b(tecnico de farmacia|tecnico en farmacia|farmacia y parafarmacia)\b/.test(norm)) {
    educationLevel = "FP Grado Medio Farmacia y Parafarmacia";
  } else if (/\b(master de profesorado|master del profesorado|master en formacion del profesorado)\b/.test(norm)) {
    educationLevel = "Grado + Máster de Profesorado";
  } else if (/\b(grado en educacion infantil|grado en educacion primaria|magisterio)\b/.test(norm)) {
    educationLevel = "Grado en Magisterio / Educación";
  } else if (/\b(grado en enfermeria|due)\b/.test(norm)) {
    educationLevel = "Grado en Enfermería";
  } else if (/\b(grado superior|cfgs|fp superior)\b/.test(norm)) {
    educationLevel = "FP Grado Superior";
  } else if (/\b(grado medio|cfgm|fp medio)\b/.test(norm)) {
    educationLevel = "FP Grado Medio";
  } else if (/\b(grado universitario|titulacion universitaria|licenciatura)\b/.test(norm)) {
    educationLevel = "Grado Universitario";
  } else if (/\b(bachillerato)\b/.test(norm)) {
    educationLevel = "Bachillerato";
  } else if (/\b(eso|educacion secundaria obligatoria)\b/.test(norm)) {
    educationLevel = "ESO";
  }

  return {
    tags: [...tags],
    languages,
    minExperienceYears,
    educationLevel,
    summary: []
  };
}

function parseSpanishNumber(raw: string): number | undefined {
  const cleaned = raw.trim().toLowerCase();
  if (cleaned.endsWith("k")) {
    const base = Number(cleaned.slice(0, -1).replace(",", "."));
    return Number.isFinite(base) ? Math.round(base * 1000) : undefined;
  }
  // Formato español: "24.000" o "24.000,50"
  const normalized = cleaned.replace(/\.(?=\d{3}\b)/g, "").replace(",", ".");
  const value = Number(normalized);
  return Number.isFinite(value) ? value : undefined;
}

export function extractPublishedSalary(text: string): PublishedSalary | undefined {
  if (!text) return undefined;

  // Rango anual: "24.000 € - 28.000 € bruto/año" o "22k - 26k"
  const annualRange =
    /(\d{2}(?:\.\d{3}|k))\s*(?:€|eur)?\s*(?:-|a|–|—)\s*(\d{2}(?:\.\d{3}|k))\s*(?:€|eur)?(?:\s*(?:bruto[s]?|anual(?:es)?|\/\s*ano|\/\s*año))?/i.exec(
      text
    );
  if (annualRange) {
    const min = parseSpanishNumber(annualRange[1]!);
    const max = parseSpanishNumber(annualRange[2]!);
    if (min && max && min >= 10000 && max >= min && max <= 250000) {
      return {
        minAnnualGrossEur: Math.round(min),
        maxAnnualGrossEur: Math.round(max),
        currency: "EUR",
        period: "anual",
        rawText: annualRange[0].trim()
      };
    }
  }

  // Salario anual único: "25.000 € brutos anuales"
  const annualSingle =
    /(\d{2}(?:\.\d{3}|k))\s*(?:€|eur)\s*(?:bruto[s]?\s*)?(?:anual(?:es)?|\/\s*ano|\/\s*año|al\s+ano|al\s+año)/i.exec(
      text
    );
  if (annualSingle) {
    const amount = parseSpanishNumber(annualSingle[1]!);
    if (amount && amount >= 10000 && amount <= 250000) {
      return {
        minAnnualGrossEur: Math.round(amount),
        maxAnnualGrossEur: Math.round(amount),
        currency: "EUR",
        period: "anual",
        rawText: annualSingle[0].trim()
      };
    }
  }

  // Salario mensual: "1.450 €/mes" (anualizado x12 como cota conservadora)
  const monthly =
    /(\d{1,2}\.\d{3}|\d{3,4})\s*(?:€|eur)\s*(?:bruto[s]?\s*)?(?:\/\s*mes|mensual(?:es)?|al\s+mes)/i.exec(
      text
    );
  if (monthly) {
    const amount = parseSpanishNumber(monthly[1]!);
    if (amount && amount >= 500 && amount <= 15000) {
      return {
        minAnnualGrossEur: Math.round(amount * 12),
        currency: "EUR",
        period: "mensual",
        rawText: monthly[0].trim()
      };
    }
  }

  return undefined;
}
