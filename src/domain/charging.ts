// Puntos de recarga del catálogo oficial RIPREE (MITECO). Lógica pura del mapa
// energético: resumen del índice nacional, filtros, búsqueda y textos. El
// detalle de cada emplazamiento llega bajo demanda del archivo provincial.
// No hay precios ni disponibilidad: RIPREE no los publica y REVE sigue
// desactivado (ADR 0009). La interfaz lo dice en lugar de inventarlos.
//
// Potencias incoherentes (ADR 0010): el pipeline marca los conectores DC cuya
// potencia declarada supera tensión × intensidad. Se muestran con su valor
// oficial y un aviso, pero no cuentan para lo que afirma FuelShift: el filtro
// de potencia mínima y el orden por potencia solo usan potencias coherentes.
//
// Contrato 1.2.0 (ADR 0011, D3): cada conector o grupo trae además un estado
// de tres valores. Los datos 1.1.0 solo traen el booleano y se adaptan en
// memoria sin suponer coherencia: true → inconsistent, false → unverified.

import { compareSpanish } from "@/domain/collation";
import { matchesTokens, normalizeQuery, queryTokens } from "@/domain/search";
import { distanceInKm, type Coordinates } from "@/domain/stations";

export type PowerType =
  | "AC_1_PHASE"
  | "AC_2_PHASE"
  | "AC_2_PHASE_SPLIT"
  | "AC_3_PHASE"
  | "DC";

export type ChargingCurrent = "AC" | "DC";

/**
 * Resultado de la comprobación de potencia del pipeline:
 * - consistent: DC con tensión e intensidad, P ≤ 1,1 × V × A / 1000;
 * - inconsistent: la potencia declarada supera ese límite;
 * - unverified: no se puede comprobar (AC, falta V o A, intensidad cero o dato
 *   1.1.0 sin marca).
 * No dice nada de disponibilidad ni de la potencia real entregada.
 */
export type PowerConsistency = "consistent" | "inconsistent" | "unverified";

export const POWER_CONSISTENCY_STATES: readonly PowerConsistency[] = [
  "consistent",
  "inconsistent",
  "unverified",
];

/**
 * Adaptación en memoria del booleano 1.1.0. `false` solo significa «no
 * marcado como incoherente», así que nunca se interpreta como coherente.
 */
export function legacyPowerConsistency(
  inconsistent: boolean,
): PowerConsistency {
  return inconsistent ? "inconsistent" : "unverified";
}

/** Conectores de un emplazamiento con el mismo estándar, corriente y potencia. */
export interface ConnectorGroup {
  standard: string;
  powerType: PowerType;
  /** Potencia declarada en RIPREE, sin corregir. */
  powerKw: number;
  count: number | null;
  /** La potencia declarada supera tensión × intensidad (señal del pipeline). */
  inconsistent: boolean;
  /** Estado de tres valores; en datos 1.1.0, adaptado desde `inconsistent`. */
  consistency: PowerConsistency;
}

/** Lo que el índice nacional sabe de cada emplazamiento. */
export interface ChargingSiteSummary {
  id: string;
  /** Clave única en el mapa, distinta de los identificadores de gasolineras. */
  key: string;
  provinceId: string;
  location: Coordinates;
  name: string | null;
  operator: string;
  municipality: string;
  address: string | null;
  evseCount: number | null;
  connectorCount: number | null;
  groups: readonly ConnectorGroup[];
  /** Máxima potencia declarada, tal como la publica RIPREE. */
  maxPowerKw: number;
  /**
   * Máxima potencia declarada entre los conectores no marcados como
   * incoherentes (0 si ninguno). Semántica heredada del mapa: incluye los
   * «sin verificar». El planificador eléctrico no debe usarla como potencia
   * comprobada; para eso está `ConnectorGroup.consistency`.
   */
  coherentMaxPowerKw: number;
  /** La máxima declarada solo la alcanzan conectores incoherentes. */
  powerInconsistent: boolean;
  /**
   * Nombre, operador, dirección, municipio y provincia, sin normalizar:
   * se normaliza al buscar por primera vez.
   */
  searchText: string;
}

/** Prefijo de las claves de recarga en el mapa y en la selección. */
export const CHARGING_KEY_PREFIX = "c:";

export const chargingKey = (siteId: string) =>
  `${CHARGING_KEY_PREFIX}${siteId}`;

export function isChargingKey(key: string | null): key is string {
  return key !== null && key.startsWith(CHARGING_KEY_PREFIX);
}

export const siteIdFromKey = (key: string) =>
  key.slice(CHARGING_KEY_PREFIX.length);

export function currentOf(powerType: PowerType): ChargingCurrent {
  return powerType === "DC" ? "DC" : "AC";
}

/** Nombres habituales de los estándares OCPI; el código si no se conoce. */
export const STANDARD_LABELS: Readonly<Record<string, string>> = {
  IEC_62196_T2: "Tipo 2",
  IEC_62196_T2_COMBO: "CCS2",
  CHADEMO: "CHAdeMO",
  IEC_62196_T1: "Tipo 1",
  IEC_62196_T1_COMBO: "CCS1",
  IEC_62196_T3A: "Tipo 3A",
  IEC_62196_T3C: "Tipo 3C",
  DOMESTIC_A: "Doméstico A",
  DOMESTIC_E: "Doméstico E",
  DOMESTIC_F: "Schuko",
  DOMESTIC_L: "Doméstico L",
  IEC_60309_2_single_16: "CEE 16 A monofásico",
  IEC_60309_2_three_16: "CEE 16 A trifásico",
  IEC_60309_2_three_32: "CEE 32 A trifásico",
  IEC_60309_2_three_64: "CEE 64 A trifásico",
  TESLA_S: "Tesla",
  TESLA_R: "Tesla Roadster",
};

export function standardLabel(code: string): string {
  return STANDARD_LABELS[code] ?? code.replaceAll("_", " ");
}

export const POWER_TYPE_LABELS: Readonly<Record<PowerType, string>> = {
  AC_1_PHASE: "AC monofásica",
  AC_2_PHASE: "AC bifásica",
  AC_2_PHASE_SPLIT: "AC bifásica",
  AC_3_PHASE: "AC trifásica",
  DC: "DC",
};

/** Umbrales del filtro de potencia mínima, en kW. */
export const POWER_THRESHOLDS = [22, 50, 150] as const;

/**
 * Clase de potencia para el color del marcador: 0 hasta 49 kW (recarga en
 * AC o DC lenta), 1 rápida (50–149 kW) y 2 ultrarrápida (150 kW o más).
 */
export function powerClass(kw: number): 0 | 1 | 2 {
  if (kw >= 150) return 2;
  if (kw >= 50) return 1;
  return 0;
}

export interface ChargingFilters {
  search: string;
  operator: string;
  /** Código OCPI del estándar, o "" para cualquiera. */
  standard: string;
  current: "any" | ChargingCurrent;
  minPowerKw: number | null;
}

export const DEFAULT_CHARGING_FILTERS: ChargingFilters = {
  search: "",
  operator: "",
  standard: "",
  current: "any",
  minPowerKw: null,
};

/** Filtros propios de la recarga activos (la búsqueda es común y no cuenta). */
export function activeChargingFilterCount(filters: ChargingFilters): number {
  return [
    filters.operator !== "",
    filters.standard !== "",
    filters.current !== "any",
    filters.minPowerKw !== null,
  ].filter(Boolean).length;
}

/**
 * Potencias de un emplazamiento a partir de sus grupos de conectores, con la
 * semántica heredada del mapa: «coherente» es «no marcado como incoherente».
 */
export function sitePower(groups: readonly ConnectorGroup[]): {
  maxPowerKw: number;
  coherentMaxPowerKw: number;
  powerInconsistent: boolean;
} {
  let maxPowerKw = 0;
  let coherentMaxPowerKw = 0;
  for (const group of groups) {
    maxPowerKw = Math.max(maxPowerKw, group.powerKw);
    if (!group.inconsistent) {
      coherentMaxPowerKw = Math.max(coherentMaxPowerKw, group.powerKw);
    }
  }
  return {
    maxPowerKw,
    coherentMaxPowerKw,
    powerInconsistent: maxPowerKw > coherentMaxPowerKw,
  };
}

/**
 * Estándar, corriente y potencia deben cumplirse en un mismo grupo de
 * conectores: un CCS2 de 50 kW y un Tipo 2 de 22 kW no satisfacen «Tipo 2 de
 * 50 kW». Una potencia incoherente no satisface la potencia mínima: el
 * conector existe, pero su potencia no es fiable.
 */
export function matchesConnectorFilters(
  site: ChargingSiteSummary,
  filters: ChargingFilters,
): boolean {
  if (
    filters.standard === "" &&
    filters.current === "any" &&
    filters.minPowerKw === null
  ) {
    return true;
  }
  return site.groups.some(
    (group) =>
      (filters.standard === "" || group.standard === filters.standard) &&
      (filters.current === "any" ||
        currentOf(group.powerType) === filters.current) &&
      (filters.minPowerKw === null ||
        (!group.inconsistent && group.powerKw >= filters.minPowerKw)),
  );
}

export interface ChargingResult extends ChargingSiteSummary {
  distanceKm: number | null;
}

// Sin ubicación, cada resultado es siempre el mismo objeto por emplazamiento:
// filtrar no copia 12 000 objetos ni rompe la caché de entidades del mapa.
const noDistance = new WeakMap<ChargingSiteSummary, ChargingResult>();

function withoutDistance(site: ChargingSiteSummary): ChargingResult {
  let result = noDistance.get(site);
  if (!result) {
    result = { ...site, distanceKm: null };
    noDistance.set(site, result);
  }
  return result;
}

// Se normaliza al buscar por primera vez: 12 000 textos retrasaban la apertura.
const normalizedTexts = new WeakMap<ChargingSiteSummary, string>();

function normalizedText(site: ChargingSiteSummary): string {
  let text = normalizedTexts.get(site);
  if (text === undefined) {
    text = normalizeQuery(site.searchText);
    normalizedTexts.set(site, text);
  }
  return text;
}

/** Prepara el texto de búsqueda de un tramo antes de que haga falta. */
export function warmChargingText(
  sites: readonly ChargingSiteSummary[],
  start: number,
  end: number,
): void {
  for (let index = start; index < end; index++) normalizedText(sites[index]!);
}

/**
 * Aplica búsqueda, operador y filtros de conector, sin ordenar: es lo que
 * necesitan el mapa y los recuentos. La lista ordena aparte, al mostrarse.
 */
export function matchChargingSites(
  sites: readonly ChargingSiteSummary[],
  filters: ChargingFilters,
  userLocation: Coordinates | null,
): ChargingResult[] {
  const tokens = queryTokens(filters.search);
  const results: ChargingResult[] = [];
  for (const site of sites) {
    if (filters.operator && site.operator !== filters.operator) continue;
    if (tokens.length > 0 && !matchesTokens(normalizedText(site), tokens))
      continue;
    if (!matchesConnectorFilters(site, filters)) continue;
    results.push(
      userLocation
        ? { ...site, distanceKm: distanceInKm(userLocation, site.location) }
        : withoutDistance(site),
    );
  }
  return results;
}

/**
 * Ordena por distancia si hay ubicación y, si no, por la mayor potencia
 * coherente y el nombre: una cifra dudosa no sube un emplazamiento al
 * principio de la lista. No modifica la lista recibida.
 */
export function sortChargingResults(
  results: readonly ChargingResult[],
  userLocation: Coordinates | null,
): ChargingResult[] {
  return [...results].sort((left, right) =>
    userLocation
      ? (left.distanceKm ?? Infinity) - (right.distanceKm ?? Infinity)
      : right.coherentMaxPowerKw - left.coherentMaxPowerKw ||
        compareSpanish(
          left.name ?? left.operator,
          right.name ?? right.operator,
        ),
  );
}

/** Operadores con su número de emplazamientos, del que más tiene al que menos. */
export function chargingOperators(
  sites: readonly ChargingSiteSummary[],
): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const site of sites) {
    if (!site.operator) continue;
    counts.set(site.operator, (counts.get(site.operator) ?? 0) + 1);
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || compareSpanish(a.name, b.name));
}

/** Estándares presentes, ordenados por número de conectores. */
export function chargingStandards(
  sites: readonly ChargingSiteSummary[],
): { code: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const site of sites) {
    for (const group of site.groups) {
      counts.set(
        group.standard,
        (counts.get(group.standard) ?? 0) + (group.count ?? 0),
      );
    }
  }
  return [...counts]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count);
}

/**
 * Resumen corto de los conectores: «2 × CCS2 150 kW · 1 × Tipo 2 22 kW». Una
 * potencia incoherente lleva «(incoherente)» en el propio texto, no solo color.
 */
export function describeGroups(groups: readonly ConnectorGroup[]): string {
  return [...groups]
    .sort((a, b) => b.powerKw - a.powerKw)
    .map(
      (group) =>
        `${group.count === null ? "" : `${group.count} × `}${standardLabel(group.standard)} ${formatKw(group.powerKw)}${group.inconsistent ? " (incoherente)" : ""}`,
    )
    .join(" · ");
}

/** Texto del tooltip de un cargador en el mapa. */
export function chargerTooltip(site: ChargingSiteSummary): string {
  const name = site.name ?? site.operator;
  if (!site.groups.length) return `${name} · potencia no confirmada`;
  return site.powerInconsistent
    ? `${name} · ${formatKw(site.maxPowerKw)} declarados, incoherentes con su tensión e intensidad`
    : `${name} · hasta ${formatKw(site.maxPowerKw)}`;
}

/** Texto de aviso común a lista, tooltip y ficha. */
export const INCONSISTENT_POWER_NOTE =
  "Potencia declarada mayor que su tensión × intensidad declaradas. Se muestra tal como la publica RIPREE, sin corregir.";

const kilowatts = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 });

export function formatKw(kw: number): string {
  return `${kilowatts.format(kw)} kW`;
}

// --- Detalle (archivo provincial) ---

export interface ChargingConnectorDetail {
  id: string;
  standard: string;
  format: "SOCKET" | "CABLE";
  powerType: PowerType;
  maxPowerKw: number;
  maxVoltageV: number | null;
  maxAmperageA: number | null;
  /** Señal del pipeline: potencia declarada mayor que tensión × intensidad. */
  powerInconsistent: boolean;
  /** Estado de tres valores; en datos 1.1.0, adaptado desde el booleano. */
  powerConsistency: PowerConsistency;
}

export type ChargingReveTariffStatus =
  | "reported"
  | "none_reported"
  | "expired"
  | "ambiguous"
  | "unknown";

export type ChargingReveDimension =
  | "ENERGY"
  | "FLAT"
  | "TIME"
  | "PARKING_TIME"
  | "CONGESTION_TIME";

export interface ChargingRevePrice {
  exclVat: string;
  inclVat: string | null;
}

export interface ChargingRevePriceComponent {
  type: ChargingReveDimension;
  priceExcludingVat: string;
  vatPercent: string | null;
  stepSize: number;
}

export interface ChargingReveTariff {
  id: string;
  currency: string;
  type: string | null;
  startAt: string | null;
  endAt: string | null;
  updatedAt: string;
  minPrice: ChargingRevePrice | null;
  maxPrice: ChargingRevePrice | null;
  elements: readonly {
    priceComponents: readonly ChargingRevePriceComponent[];
    restrictions: Readonly<Record<string, unknown>> | null;
  }[];
}

export interface ChargingReveAttachment {
  connector: {
    standard: string;
    powerType: PowerType;
    format: "SOCKET" | "CABLE";
    maxPowerKw: number | null;
  } | null;
  ripreeConnectorId: string | null;
  tariffs: readonly ChargingReveTariff[];
}

export interface ChargingReveDetail {
  tariffStatus: ChargingReveTariffStatus;
  tariffs: readonly ChargingReveAttachment[];
}

export interface ChargingEvseDetail {
  id: string;
  accessible: boolean | null;
  capabilities: readonly string[];
  connectors: readonly ChargingConnectorDetail[];
  /** Fecha de actualización en RIPREE, hora local sin zona declarada. */
  updatedAtLocal: string;
  /** Enriquecimiento de REVE; null si la publicación no lo incluye. */
  reve: ChargingReveDetail | null;
}

export interface OpeningPeriod {
  weekday: number;
  begin: string;
  end: string;
}

export interface ChargingSiteDetail {
  id: string;
  name: string | null;
  address: string | null;
  postalCode: string | null;
  municipality: string;
  location: Coordinates;
  operator: { code: string; name: string };
  parkingType: string | null;
  facilities: readonly string[];
  openingHours: {
    kind: "24/7" | "regular" | "unknown";
    periods: OpeningPeriod[];
  };
  evses: readonly ChargingEvseDetail[];
}

/** La vigencia se reevalúa en el navegador; una publicación estática puede caducar. */
export function reveTariffTiming(
  tariff: Pick<ChargingReveTariff, "startAt" | "endAt">,
  now: number,
): "current" | "future" | "expired" {
  if (tariff.endAt && Date.parse(tariff.endAt) <= now) return "expired";
  if (tariff.startAt && Date.parse(tariff.startAt) > now) return "future";
  return "current";
}

/** El precio de REVE es antes de IVA; nunca se presupone que es el total de la sesión. */
export function formatRevePriceComponent(
  component: ChargingRevePriceComponent,
  currency: string,
): string {
  const symbol = currency === "EUR" ? "€" : currency;
  const unit: Record<ChargingReveDimension, string> = {
    ENERGY: "/kWh",
    FLAT: " por sesión",
    TIME: "/h de carga",
    PARKING_TIME: "/h de estacionamiento",
    CONGESTION_TIME: "/h de congestión",
  };
  const vat =
    component.vatPercent === null
      ? "IVA no aplicado según REVE"
      : component.vatPercent === "0"
        ? "IVA 0 %"
        : `sin IVA · IVA ${component.vatPercent.replace(".", ",")} %`;
  return `${component.priceExcludingVat.replace(".", ",")} ${symbol}${unit[component.type]} · ${vat}`;
}

const REVE_RESTRICTION_NAMES: Record<string, string> = {
  start_time: "Desde las",
  end_time: "Hasta las",
  start_date: "Desde el",
  end_date: "Hasta el",
  min_kwh: "Energía mínima (kWh)",
  max_kwh: "Energía máxima (kWh)",
  min_current: "Corriente mínima (A)",
  max_current: "Corriente máxima (A)",
  min_power: "Potencia mínima (kW)",
  max_power: "Potencia máxima (kW)",
  min_duration: "Duración mínima (s)",
  max_duration: "Duración máxima (s)",
  day_of_week: "Días",
  reservation: "Reserva",
  min_vehicle_soc: "Batería mínima (%)",
  min_congestion_threshold: "Umbral de congestión mínimo (%)",
  min_congestion: "Congestión mínima (%)",
  max_congestion: "Congestión máxima (%)",
};
const REVE_DAYS: Record<string, string> = {
  MONDAY: "lunes",
  TUESDAY: "martes",
  WEDNESDAY: "miércoles",
  THURSDAY: "jueves",
  FRIDAY: "viernes",
  SATURDAY: "sábado",
  SUNDAY: "domingo",
};

/** No se omiten restricciones: pueden cambiar cuándo se aplica un precio. */
export function describeReveRestrictions(
  restrictions: Readonly<Record<string, unknown>>,
): string {
  return Object.entries(restrictions)
    .map(([key, value]) => {
      const shown = Array.isArray(value)
        ? value
            .map((part) => REVE_DAYS[String(part)] ?? String(part))
            .join(", ")
        : String(value).replace(".", ",");
      return `${REVE_RESTRICTION_NAMES[key] ?? key}: ${shown}`;
    })
    .join(" · ");
}

/** Solo se destaca un €/kWh si no hay tarifas, recargos o restricciones alternativos. */
export function simpleReveEnergyPrice(
  detail: ChargingSiteDetail,
  now: number,
): { component: ChargingRevePriceComponent; updatedAt: string } | null {
  if (detail.evses.length !== 1) return null;
  const [evse] = detail.evses;
  if (evse?.connectors.length !== 1) return null;
  const reve = evse.reve;
  if (reve?.tariffStatus !== "reported" || reve.tariffs.length !== 1) {
    return null;
  }
  const [attachment] = reve.tariffs;
  if (
    attachment?.tariffs.length !== 1 ||
    attachment.ripreeConnectorId !== evse.connectors[0]?.id
  ) {
    return null;
  }
  const [tariff] = attachment.tariffs;
  if (
    !tariff ||
    tariff.currency !== "EUR" ||
    (tariff.type !== null &&
      tariff.type !== "REGULAR" &&
      tariff.type !== "AD_HOC_PAYMENT") ||
    tariff.minPrice ||
    tariff.maxPrice ||
    reveTariffTiming(tariff, now) !== "current" ||
    tariff.elements.length !== 1
  ) {
    return null;
  }
  const [element] = tariff.elements;
  if (element?.restrictions || element?.priceComponents.length !== 1) {
    return null;
  }
  const [component] = element.priceComponents;
  return component?.type === "ENERGY"
    ? { component, updatedAt: tariff.updatedAt }
    : null;
}

const WEEKDAYS = [
  "lunes",
  "martes",
  "miércoles",
  "jueves",
  "viernes",
  "sábado",
  "domingo",
];

/** Horario legible: «Abierto 24 horas», tramos por día o «No informado». */
export function describeOpeningHours(
  hours: ChargingSiteDetail["openingHours"],
): string[] {
  if (hours.kind === "24/7") return ["Abierto 24 horas, todos los días"];
  if (hours.kind === "unknown" || hours.periods.length === 0) {
    return ["Horario no informado"];
  }
  const byDay = new Map<number, string[]>();
  for (const period of hours.periods) {
    const list = byDay.get(period.weekday) ?? [];
    list.push(`${period.begin}–${period.end}`);
    byDay.set(period.weekday, list);
  }
  return [...byDay]
    .sort(([a], [b]) => a - b)
    .map(([day, ranges]) => {
      const name = WEEKDAYS[day - 1] ?? `día ${day}`;
      return `${name[0]!.toLocaleUpperCase("es")}${name.slice(1)}: ${ranges.join(", ")}`;
    });
}

/** Última actualización de RIPREE entre los EVSE del emplazamiento. */
export function latestUpdate(site: ChargingSiteDetail): string | null {
  return site.evses.reduce<string | null>(
    (latest, evse) =>
      latest === null || evse.updatedAtLocal > latest
        ? evse.updatedAtLocal
        : latest,
    null,
  );
}
