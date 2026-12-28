import { z } from "zod";
import { SECTORS, type Sector } from "../../domain/taxonomy.js";
import { getDefaultGeoResolver, type SpanishGeoResolver } from "../../geo/resolver.js";
import { classifySector } from "../../normalizer/classifier.js";
import type { CandidateProfileStore } from "../../profile/store.js";
import { estimateSalaryFromConvention } from "../../salaries/estimator.js";
import { getDefaultConventionRepository, type ConventionRepository } from "../../salaries/repository.js";

const DEFAULT_QUERY_BY_SECTOR: Record<Sector, string> = {
  comercio_retail: "dependiente cajero supermercado",
  hosteleria_turismo: "camarero cocinero hostelería",
  administracion_finanzas: "administrativo contable ADE",
  juridico_legal: "abogado asesoría jurídica",
  educacion_formacion: "profesor docente colegio",
  logistica_transporte: "mozo almacén carretillero logística",
  sanidad_cuidados: "farmacéutico técnico farmacia sanidad",
  industria_mantenimiento: "técnico mantenimiento operario",
  atencion_cliente: "atención al cliente soporte",
  construccion_oficios: "electricista oficial construcción",
  tecnologia_digital: "desarrollador software",
  limpieza_seguridad: "vigilante seguridad limpieza",
  comercial_ventas: "comercial ventas",
  agroalimentario: "operario industria alimentaria",
  otros: "empleo"
};

const PUBLIC_EMPLOYMENT_PRIORITY_SECTORS = new Set<Sector>([
  "educacion_formacion",
  "administracion_finanzas",
  "sanidad_cuidados",
  "juridico_legal"
]);

export const BuildSearchLinksInputSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "Puesto o palabras clave a buscar (p. ej. 'cajero', 'dependiente', 'profesor matemáticas', 'técnico de farmacia'). Opcional si existe perfil activo."
    ),
  location: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Municipio, provincia o código postal en España (p. ej. 'Málaga', 'Madrid', '28901')."),
  sector: z
    .enum(SECTORS)
    .optional()
    .describe("Sector laboral opcional (de SECTORS) para afinar la consulta y la referencia salarial BOE."),
  useActiveProfile: z
    .boolean()
    .default(true)
    .describe(
      "Si es true (por defecto) y existe un perfil guardado, hereda sus targetSectors, ubicación y puestos cuando no se indiquen manualmente."
    ),
  profileId: z
    .string()
    .trim()
    .min(1)
    .default("default")
    .describe("ID del perfil local a consultar cuando useActiveProfile es true.")
});

export type BuildSearchLinksInput = z.input<typeof BuildSearchLinksInputSchema>;

export interface PortalSearchLink {
  portal:
    | "InfoJobs"
    | "Indeed España"
    | "LinkedIn Jobs (España)"
    | "Empleo Público AGE (administracion.gob.es)"
    | "Colegios.es (Empleo Profesores)"
    | "Escuelas Católicas de Madrid (Talento)";
  portalId:
    | "infojobs"
    | "indeed_es"
    | "linkedin_es"
    | "age_empleo_publico"
    | "colegios_es"
    | "ecmadrid_talento";
  url: string;
  recommended: boolean;
  notes: string;
}

export interface BuildSearchLinksResult {
  usedProfile: boolean;
  profileId?: string;
  effectiveFilters: {
    query: string;
    location: string;
    resolvedMunicipality?: string;
    resolvedProvince?: string;
    maxRadiusKm?: number;
    sector?: Sector;
    workplaceModes: string[];
    minAnnualGrossEur?: number;
  };
  links: PortalSearchLink[];
  salaryConventionReference: {
    source: "convenio_boe";
    conventionId: string;
    conventionName: string;
    boeReference: string;
    boeUrl: string | null;
    categoryCode: string;
    categoryName: string;
    annualGrossMinEur: number;
    monthlyGrossMinEur: number;
    paymentsPerYear: number;
    year: number;
    confidence: "alta" | "media" | "baja";
    disclaimer: string;
  } | null;
}

function buildLinkedInLocation(location?: string): string {
  if (!location) return "España";
  if (/\b(españa|espana|spain)\b/i.test(location)) return location;
  return `${location}, España`;
}

/**
 * Genera enlaces de búsqueda ya filtrados y correctamente codificados para portales
 * sin API pública gratuita (InfoJobs, Indeed España, LinkedIn Jobs y AGE Empleo Público),
 * enriquecidos con la referencia salarial mínima del Convenio Colectivo BOE aplicable.
 */
export function executeBuildSearchLinks(
  rawInput: BuildSearchLinksInput,
  deps: {
    profileStore?: CandidateProfileStore;
    geoResolver?: SpanishGeoResolver;
    conventionRepository?: ConventionRepository;
  } = {}
): BuildSearchLinksResult {
  const input = BuildSearchLinksInputSchema.parse(rawInput);
  const geo = deps.geoResolver ?? getDefaultGeoResolver();
  const conventions = deps.conventionRepository ?? getDefaultConventionRepository();

  const activeProfile =
    input.useActiveProfile && deps.profileStore
      ? deps.profileStore.get(input.profileId)
      : undefined;

  const explicitQuery = input.query?.trim();
  const profileRole = activeProfile?.targetRoles?.[0]?.trim();
  const explicitSector = input.sector;
  const profileSector = activeProfile?.targetSectors?.[0];

  const classifiedFromQuery = explicitQuery ? classifySector(explicitQuery) : undefined;
  const effectiveSector: Sector | undefined =
    explicitSector ??
    (classifiedFromQuery && classifiedFromQuery !== "otros" ? classifiedFromQuery : undefined) ??
    profileSector;

  const effectiveQuery =
    explicitQuery ||
    profileRole ||
    (effectiveSector ? DEFAULT_QUERY_BY_SECTOR[effectiveSector] : undefined);

  if (!effectiveQuery) {
    throw new Error(
      "Debes indicar al menos 'query', 'sector' o tener un perfil activo guardado con puestos o sectores objetivo."
    );
  }

  const rawLocation =
    input.location?.trim() || activeProfile?.location?.municipalityOrPostalCode?.trim() || undefined;
  const resolvedGeo = rawLocation ? geo.resolve({ rawText: rawLocation, postalCode: /^\d{5}$/.test(rawLocation) ? rawLocation : undefined }) : undefined;

  // Si el usuario introdujo un código postal (p. ej. "28901"), usamos el municipio resuelto para que los portales lo entiendan mejor
  const locationForPortals = rawLocation
    ? /^\d{5}$/.test(rawLocation) && resolvedGeo
      ? resolvedGeo.municipality
      : rawLocation
    : "España";

  const encodedQuery = encodeURIComponent(effectiveQuery);
  const encodedLocation = encodeURIComponent(locationForPortals);
  const encodedLinkedInLocation = encodeURIComponent(buildLinkedInLocation(rawLocation ? locationForPortals : undefined));
  const resolvedProvince = resolvedGeo?.province;

  const isRemotePreferred = Boolean(
    activeProfile?.workplaceModes?.length &&
      activeProfile.workplaceModes.every((m) => m === "remoto")
  );

  const infoJobsParams = [
    `keyword=${encodedQuery}`,
    ...(rawLocation ? [`normalizedLocation=${encodedLocation}`] : []),
    ...(isRemotePreferred ? ["teleworkingIds=2"] : []),
    "sortBy=PUBLICATION_DATE"
  ].join("&");

  const indeedParams = [
    `q=${encodedQuery}`,
    ...(rawLocation ? [`l=${encodedLocation}`] : []),
    ...(isRemotePreferred ? ["sc=0kf%3Aattr(DSQF7)%3B"] : []),
    "sort=date"
  ].join("&");

  const linkedInParams = [
    `keywords=${encodedQuery}`,
    `location=${encodedLinkedInLocation}`,
    ...(isRemotePreferred ? ["f_WT=2"] : []),
    "sortBy=DD"
  ].join("&");

  const ageParams = [
    `txtBuscar=${encodedQuery}`,
    ...(resolvedProvince ? [`provincia=${encodeURIComponent(resolvedProvince)}`] : [])
  ].join("&");

  const ageRecommended = Boolean(
    effectiveSector && PUBLIC_EMPLOYMENT_PRIORITY_SECTORS.has(effectiveSector)
  );

  const links: PortalSearchLink[] = [
    {
      portal: "InfoJobs",
      portalId: "infojobs",
      url: `https://www.infojobs.net/jobsearch/search-results/list.xhtml?${infoJobsParams}`,
      recommended: true,
      notes: "Portal líder en España para comercio, pymes, farmacias, hostelería, administración y técnicos."
    },
    {
      portal: "Indeed España",
      portalId: "indeed_es",
      url: `https://es.indeed.com/jobs?${indeedParams}`,
      recommended: true,
      notes: "Agregador con amplia cobertura local en municipios y pymes de toda España ordenado por fecha."
    },
    {
      portal: "LinkedIn Jobs (España)",
      portalId: "linkedin_es",
      url: `https://www.linkedin.com/jobs/search/?${linkedInParams}`,
      recommended: true,
      notes: "Ideal para perfiles de tecnología, ADE/finanzas, abogacía, consultoría y mandos intermedios."
    },
    {
      portal: "Empleo Público AGE (administracion.gob.es)",
      portalId: "age_empleo_publico",
      url: `https://administracion.gob.es/pagFront/empleoBecas/empleo/buscadorEmpleo.htm?${ageParams}`,
      recommended: ageRecommended,
      notes: ageRecommended
        ? "Muy recomendable para este sector: recoge convocatorias oficiales, bolsas interinas y oposiciones en España."
        : "Buscador oficial de empleo público de la Administración General del Estado y administraciones autonómicas."
    }
  ];

  if (effectiveSector === "educacion_formacion") {
    links.push(
      {
        portal: "Colegios.es (Empleo Profesores)",
        portalId: "colegios_es",
        url: `https://colegios.es/empleoprofesores/?s=${encodedQuery}`,
        recommended: true,
        notes: "Portal especializado en ofertas de docentes y orientadores para colegios privados, concertados y religiosos en toda España."
      },
      {
        portal: "Escuelas Católicas de Madrid (Talento)",
        portalId: "ecmadrid_talento",
        url: "https://www.ecmadrid.org/servicios/talento/",
        recommended: true,
        notes: "Bolsa oficial de empleo y talento docente de Escuelas Católicas de Madrid (colegios concertados y privados)."
      }
    );
  }

  // Referencia salarial mínima según Convenio Colectivo BOE aplicable
  let salaryRef = effectiveSector
    ? estimateSalaryFromConvention(
        {
          title: effectiveQuery,
          sector: effectiveSector,
          province: resolvedProvince
        },
        conventions
      )
    : undefined;

  if (!salaryRef) {
    const directMatches = conventions.lookup({ query: effectiveQuery, province: resolvedProvince });
    const firstAgreement = directMatches[0]?.agreement;
    if (firstAgreement) {
      salaryRef = estimateSalaryFromConvention(
        {
          title: effectiveQuery,
          sector: firstAgreement.sector,
          province: resolvedProvince
        },
        conventions
      );
    }
  }

  const salaryConventionReference = salaryRef
    ? {
        source: "convenio_boe" as const,
        conventionId: salaryRef.conventionId,
        conventionName: salaryRef.conventionName,
        boeReference: salaryRef.boeReference,
        boeUrl: conventions.getById(salaryRef.conventionId)?.boeUrl ?? null,
        categoryCode: salaryRef.categoryCode,
        categoryName: salaryRef.categoryName,
        annualGrossMinEur: salaryRef.annualGrossMinEur,
        monthlyGrossMinEur: salaryRef.monthlyGrossMinEur,
        paymentsPerYear: salaryRef.paymentsPerYear,
        year: salaryRef.year,
        confidence: salaryRef.confidence,
        disclaimer:
          "Referencia salarial mínima base según Convenio Colectivo oficial (BOE) para jornada completa. No representa un salario publicado por los portales enlazados ni incluye pluses provinciales, antigüedad, nocturnidad o mejoras voluntarias."
      }
    : null;

  return {
    usedProfile: Boolean(activeProfile),
    ...(activeProfile ? { profileId: activeProfile.id } : {}),
    effectiveFilters: {
      query: effectiveQuery,
      location: locationForPortals,
      resolvedMunicipality: resolvedGeo?.municipality,
      resolvedProvince,
      maxRadiusKm: activeProfile?.location?.maxRadiusKm,
      sector: effectiveSector,
      workplaceModes: activeProfile?.workplaceModes ?? [],
      minAnnualGrossEur: activeProfile?.minAnnualGrossEur
    },
    links,
    salaryConventionReference
  };
}
