export const SECTORS = [
  "comercio_retail",
  "hosteleria_turismo",
  "administracion_finanzas",
  "juridico_legal",
  "educacion_formacion",
  "logistica_transporte",
  "sanidad_cuidados",
  "industria_mantenimiento",
  "atencion_cliente",
  "construccion_oficios",
  "tecnologia_digital",
  "limpieza_seguridad",
  "comercial_ventas",
  "agroalimentario",
  "otros"
] as const;

export type Sector = (typeof SECTORS)[number];

export const WORK_SCHEDULES = [
  "completa",
  "parcial",
  "intensiva",
  "fines_de_semana",
  "turnos"
] as const;

export type WorkSchedule = (typeof WORK_SCHEDULES)[number];

export const CONTRACT_TYPES = [
  "indefinido",
  "temporal",
  "fijo_discontinuo",
  "sustitucion",
  "practicas"
] as const;

export type ContractType = (typeof CONTRACT_TYPES)[number];

export const WORKPLACE_MODES = ["presencial", "hibrido", "remoto"] as const;

export type WorkplaceMode = (typeof WORKPLACE_MODES)[number];

export const NON_TECH_REQUIREMENTS = [
  "carnet_b",
  "carnet_c_ce",
  "carnet_autobus_d",
  "carnet_adr",
  "carnet_carretillero",
  "vehiculo_propio",
  "manipulador_alimentos",
  "master_profesorado",
  "certificado_delitos_sexuales",
  "idiomas",
  "disponibilidad_inmediata",
  "disponibilidad_turnos",
  "tpv_caja",
  "prl_basico",
  "colegiacion_sanitaria",
  "colegiacion_abogacia",
  "tpc_construccion",
  "tip_seguridad",
  "carnet_fitosanitarios"
] as const;

export type NonTechRequirement = (typeof NON_TECH_REQUIREMENTS)[number];

export const APPLICATION_CHANNELS = [
  "ats_web",
  "email_directo",
  "portal_externo"
] as const;

export type ApplicationChannel = (typeof APPLICATION_CHANNELS)[number];

export interface ProvinceInfo {
  code: string;
  name: string;
  aliases: readonly string[];
  autonomousCommunity: string;
}

/**
 * Las 50 provincias de España más Ceuta y Melilla, indexadas por su código
 * INE de 2 dígitos (que coincide con los 2 primeros dígitos del código postal).
 */
export const SPANISH_PROVINCES: readonly ProvinceInfo[] = [
  { code: "01", name: "Álava", aliases: ["Araba", "Alava"], autonomousCommunity: "País Vasco" },
  { code: "02", name: "Albacete", aliases: [], autonomousCommunity: "Castilla-La Mancha" },
  { code: "03", name: "Alicante", aliases: ["Alacant"], autonomousCommunity: "Comunidad Valenciana" },
  { code: "04", name: "Almería", aliases: ["Almeria"], autonomousCommunity: "Andalucía" },
  { code: "05", name: "Ávila", aliases: ["Avila"], autonomousCommunity: "Castilla y León" },
  { code: "06", name: "Badajoz", aliases: [], autonomousCommunity: "Extremadura" },
  { code: "07", name: "Illes Balears", aliases: ["Baleares", "Islas Baleares", "Mallorca"], autonomousCommunity: "Illes Balears" },
  { code: "08", name: "Barcelona", aliases: [], autonomousCommunity: "Cataluña" },
  { code: "09", name: "Burgos", aliases: [], autonomousCommunity: "Castilla y León" },
  { code: "10", name: "Cáceres", aliases: ["Caceres"], autonomousCommunity: "Extremadura" },
  { code: "11", name: "Cádiz", aliases: ["Cadiz"], autonomousCommunity: "Andalucía" },
  { code: "12", name: "Castellón", aliases: ["Castello", "Castellón de la Plana"], autonomousCommunity: "Comunidad Valenciana" },
  { code: "13", name: "Ciudad Real", aliases: [], autonomousCommunity: "Castilla-La Mancha" },
  { code: "14", name: "Córdoba", aliases: ["Cordoba"], autonomousCommunity: "Andalucía" },
  { code: "15", name: "A Coruña", aliases: ["La Coruña", "Coruña"], autonomousCommunity: "Galicia" },
  { code: "16", name: "Cuenca", aliases: [], autonomousCommunity: "Castilla-La Mancha" },
  { code: "17", name: "Girona", aliases: ["Gerona"], autonomousCommunity: "Cataluña" },
  { code: "18", name: "Granada", aliases: [], autonomousCommunity: "Andalucía" },
  { code: "19", name: "Guadalajara", aliases: [], autonomousCommunity: "Castilla-La Mancha" },
  { code: "20", name: "Gipuzkoa", aliases: ["Guipúzcoa", "Guipuzcoa"], autonomousCommunity: "País Vasco" },
  { code: "21", name: "Huelva", aliases: [], autonomousCommunity: "Andalucía" },
  { code: "22", name: "Huesca", aliases: [], autonomousCommunity: "Aragón" },
  { code: "23", name: "Jaén", aliases: ["Jaen"], autonomousCommunity: "Andalucía" },
  { code: "24", name: "León", aliases: ["Leon"], autonomousCommunity: "Castilla y León" },
  { code: "25", name: "Lleida", aliases: ["Lérida", "Lerida"], autonomousCommunity: "Cataluña" },
  { code: "26", name: "La Rioja", aliases: ["Rioja"], autonomousCommunity: "La Rioja" },
  { code: "27", name: "Lugo", aliases: [], autonomousCommunity: "Galicia" },
  { code: "28", name: "Madrid", aliases: ["Comunidad de Madrid"], autonomousCommunity: "Comunidad de Madrid" },
  { code: "29", name: "Málaga", aliases: ["Malaga"], autonomousCommunity: "Andalucía" },
  { code: "30", name: "Murcia", aliases: ["Región de Murcia"], autonomousCommunity: "Región de Murcia" },
  { code: "31", name: "Navarra", aliases: ["Nafarroa"], autonomousCommunity: "Navarra" },
  { code: "32", name: "Ourense", aliases: ["Orense"], autonomousCommunity: "Galicia" },
  { code: "33", name: "Asturias", aliases: ["Principado de Asturias"], autonomousCommunity: "Asturias" },
  { code: "34", name: "Palencia", aliases: [], autonomousCommunity: "Castilla y León" },
  { code: "35", name: "Las Palmas", aliases: ["Gran Canaria", "Lanzarote", "Fuerteventura"], autonomousCommunity: "Canarias" },
  { code: "36", name: "Pontevedra", aliases: [], autonomousCommunity: "Galicia" },
  { code: "37", name: "Salamanca", aliases: [], autonomousCommunity: "Castilla y León" },
  { code: "38", name: "Santa Cruz de Tenerife", aliases: ["Tenerife", "S.C. Tenerife"], autonomousCommunity: "Canarias" },
  { code: "39", name: "Cantabria", aliases: [], autonomousCommunity: "Cantabria" },
  { code: "40", name: "Segovia", aliases: [], autonomousCommunity: "Castilla y León" },
  { code: "41", name: "Sevilla", aliases: [], autonomousCommunity: "Andalucía" },
  { code: "42", name: "Soria", aliases: [], autonomousCommunity: "Castilla y León" },
  { code: "43", name: "Tarragona", aliases: [], autonomousCommunity: "Cataluña" },
  { code: "44", name: "Teruel", aliases: [], autonomousCommunity: "Aragón" },
  { code: "45", name: "Toledo", aliases: [], autonomousCommunity: "Castilla-La Mancha" },
  { code: "46", name: "Valencia", aliases: ["València"], autonomousCommunity: "Comunidad Valenciana" },
  { code: "47", name: "Valladolid", aliases: [], autonomousCommunity: "Castilla y León" },
  { code: "48", name: "Bizkaia", aliases: ["Vizcaya", "Biscay"], autonomousCommunity: "País Vasco" },
  { code: "49", name: "Zamora", aliases: [], autonomousCommunity: "Castilla y León" },
  { code: "50", name: "Zaragoza", aliases: [], autonomousCommunity: "Aragón" },
  { code: "51", name: "Ceuta", aliases: [], autonomousCommunity: "Ceuta" },
  { code: "52", name: "Melilla", aliases: [], autonomousCommunity: "Melilla" }
] as const;

export const PROVINCE_BY_CODE = new Map<string, ProvinceInfo>(
  SPANISH_PROVINCES.map((p) => [p.code, p])
);
