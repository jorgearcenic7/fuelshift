// Adaptador de los datos de recarga publicados en /data/recarga/ (contrato
// charging-* 1.1.0 o 1.2.0). Al abrir el mapa solo se descarga el índice nacional
// (≈0,5 MB comprimido); el detalle de una provincia se pide al abrir una ficha
// y se guarda en una caché pequeña. Índice y detalles deben ser de la misma
// generación: si no, se avisa en lugar de mezclar dos publicaciones.
//
// Cada versión se lee con su propia forma (5 o 6 elementos por grupo). Los
// datos 1.1.0 se adaptan solo en memoria: true → inconsistent, false →
// unverified (ADR 0011, D3). Lo que se pinta en el mapa no cambia.

import {
  chargingKey,
  legacyPowerConsistency,
  POWER_CONSISTENCY_STATES,
  sitePower,
  type ChargingReveDetail,
  type ChargingReveTariff,
  type ChargingConnectorDetail,
  type ChargingEvseDetail,
  type ChargingSiteDetail,
  type ChargingSiteSummary,
  type ConnectorGroup,
  type PowerConsistency,
  type PowerType,
} from "@/domain/charging";

import { takeEarlyJson } from "./early-data";
import { DataContractError } from "./miteco";

/** Versiones del contrato que acepta la web (las mismas que el publicador). */
const CHARGING_SCHEMA_VERSIONS = ["1.1.0", "1.2.0"] as const;
export type ChargingSchemaVersion = (typeof CHARGING_SCHEMA_VERSIONS)[number];
const CHARGING_DATA_ROOT = "/data/recarga/";
const POWER_TYPES = new Set<PowerType>([
  "AC_1_PHASE",
  "AC_2_PHASE",
  "AC_2_PHASE_SPLIT",
  "AC_3_PHASE",
  "DC",
]);

/** La web se publicó sin datos de recarga (404): el mapa sigue con carburantes. */
export class ChargingDataUnavailableError extends Error {
  constructor() {
    super("Los datos de recarga todavía no están publicados.");
    this.name = "ChargingDataUnavailableError";
  }
}

/** El detalle provincial es de otra publicación que el índice cargado. */
export class ChargingGenerationMismatchError extends Error {
  constructor(
    readonly expected: string,
    readonly received: string,
  ) {
    super("Los datos de recarga se han actualizado mientras navegabas.");
    this.name = "ChargingGenerationMismatchError";
  }
}

export interface ChargingProvinceRef {
  id: string;
  name: string;
  file: string;
  siteCount: number;
}

interface CommonChargingIndex {
  generation: string;
  sites: ChargingSiteSummary[];
  provinces: ReadonlyMap<string, ChargingProvinceRef>;
}

export type ChargingIndex = CommonChargingIndex & (
  | { schemaVersion: ChargingSchemaVersion; retrievedAt: string; discovery?: undefined }
  | { schemaVersion: "dgt-discovery-1.0.0"; retrievedAt: null; discovery: { reportedAt: string } }
);

export const CHARGING_DISCOVERY_ENABLED =
  process.env.NEXT_PUBLIC_ENABLE_DGT_DISCOVERY === "true";


function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new DataContractError(`Índice de recarga: ${message}`);
}

function stringList(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    fail(`${label} no es una lista de textos.`);
  }
  return value as string[];
}

const isSchemaVersion = (value: unknown): value is ChargingSchemaVersion =>
  (CHARGING_SCHEMA_VERSIONS as readonly unknown[]).includes(value);

const isPowerConsistency = (value: unknown): value is PowerConsistency =>
  (POWER_CONSISTENCY_STATES as readonly unknown[]).includes(value);

const isGeneration = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{20}$/.test(value);

const nullableText = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

/**
 * Convierte el índice posicional en resúmenes. Valida lo imprescindible para
 * no pintar datos corruptos: versión, generación, tipos y referencias a los
 * diccionarios. La validación completa la hace el pipeline con JSON Schema.
 */
export function parseChargingIndex(raw: unknown): ChargingIndex {
  if (!isRecord(raw)) fail("no es un objeto.");
  if (!isSchemaVersion(raw.schema_version)) {
    fail(`versión ${String(raw.schema_version)} no admitida.`);
  }
  const schemaVersion = raw.schema_version;
  const groupLength = schemaVersion === "1.1.0" ? 5 : 6;
  if (!isGeneration(raw.generation)) fail("generación inválida.");
  if (typeof raw.retrieved_at !== "string") fail("falta retrieved_at.");
  const operators = stringList(raw.operators, "operators");
  const municipalities = stringList(raw.municipalities, "municipalities");
  const standards = stringList(raw.standards, "standards");
  const powerTypes = stringList(raw.power_types, "power_types");
  if (powerTypes.some((type) => !POWER_TYPES.has(type as PowerType))) {
    fail("tipo de corriente desconocido.");
  }
  if (!Array.isArray(raw.provinces)) fail("provinces no es una lista.");
  const provinces = new Map<string, ChargingProvinceRef>();
  for (const entry of raw.provinces) {
    if (
      !isRecord(entry) ||
      typeof entry.id !== "string" ||
      !/^\d{2}$/.test(entry.id) ||
      typeof entry.file !== "string" ||
      !/^provinces\/\d{2}\.json$/.test(entry.file) ||
      typeof entry.name !== "string" ||
      typeof entry.site_count !== "number"
    ) {
      fail("provincia inválida.");
    }
    provinces.set(entry.id, {
      id: entry.id,
      name: entry.name,
      file: entry.file,
      siteCount: entry.site_count,
    });
  }
  if (!Array.isArray(raw.sites) || raw.sites.length !== raw.site_count) {
    fail("el recuento de emplazamientos no coincide.");
  }

  const sites: ChargingSiteSummary[] = new Array(raw.sites.length);
  raw.sites.forEach((row: unknown, position: number) => {
    if (!Array.isArray(row) || row.length !== 10) fail("registro mal formado.");
    const [id, provinceId, latitude, longitude, name, op, mun, address, evses, rawGroups] =
      row as unknown[];
    if (
      typeof id !== "string" ||
      typeof provinceId !== "string" ||
      !provinces.has(provinceId) ||
      typeof latitude !== "number" ||
      typeof longitude !== "number" ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180 ||
      typeof op !== "number" ||
      operators[op] === undefined ||
      typeof mun !== "number" ||
      municipalities[mun] === undefined ||
      typeof evses !== "number" ||
      !Array.isArray(rawGroups) ||
      rawGroups.length === 0
    ) {
      fail(`registro ${position} inválido.`);
    }
    let connectorCount = 0;
    const groups: ConnectorGroup[] = rawGroups.map((group: unknown) => {
      if (!Array.isArray(group) || group.length !== groupLength) {
        fail("grupo de conectores mal formado.");
      }
      const [standard, powerType, powerKw, count, inconsistent, state] = group as unknown[];
      // 1.2.0: el estado debe coincidir con la marca 0/1 del mismo grupo.
      const consistency =
        schemaVersion === "1.1.0" ? legacyPowerConsistency(inconsistent === 1) : state;
      if (
        typeof standard !== "number" ||
        standards[standard] === undefined ||
        typeof powerType !== "number" ||
        powerTypes[powerType] === undefined ||
        typeof powerKw !== "number" ||
        !(powerKw > 0) ||
        typeof count !== "number" ||
        count < 1 ||
        (inconsistent !== 0 && inconsistent !== 1) ||
        !isPowerConsistency(consistency) ||
        (consistency === "inconsistent") !== (inconsistent === 1)
      ) {
        fail(`conector inválido en ${id}.`);
      }
      connectorCount += count;
      return {
        standard: standards[standard]!,
        powerType: powerTypes[powerType] as PowerType,
        powerKw,
        count,
        inconsistent: inconsistent === 1,
        consistency,
      };
    });
    const siteName = nullableText(name);
    const siteAddress = nullableText(address);
    const operator = operators[op]!;
    const municipality = municipalities[mun]!;
    sites[position] = {
      id,
      key: chargingKey(id),
      provinceId,
      location: { latitude, longitude },
      name: siteName,
      operator,
      municipality,
      address: siteAddress,
      evseCount: evses,
      connectorCount,
      groups,
      ...sitePower(groups),
      searchText: [
        siteName,
        operator,
        siteAddress,
        municipality,
        provinces.get(provinceId)?.name,
      ]
        .filter(Boolean)
        .join(" "),
    };
  });

  return {
    schemaVersion,
    generation: raw.generation,
    retrievedAt: raw.retrieved_at,
    sites,
    provinces,
  };
}

export function parseChargingDiscovery(raw: unknown): ChargingIndex {
  if (!isRecord(raw) || raw.source !== "dgt-datex-ii" || raw.schema_version !== "1.0.0" ||
    !isGeneration(raw.generation) || typeof raw.reported_at !== "string" ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?Z$/.test(raw.reported_at) ||
    !Number.isFinite(Date.parse(raw.reported_at)) || !isRecord(raw.provinces) ||
    Object.keys(raw.provinces).length > 52 || !Array.isArray(raw.sites) ||
    raw.sites.length < 1 || raw.sites.length > 30_000) fail("vista DGT inválida.");
  const provinces = new Map<string, ChargingProvinceRef>();
  for (const [id, name] of Object.entries(raw.provinces)) {
    if (!/^\d{2}$/.test(id) || typeof name !== "string" || !name.trim()) fail("provincia DGT inválida.");
    provinces.set(id, { id, name, file: "", siteCount: 0 });
  }
  const seen = new Set<string>();
  const sites = raw.sites.map((row: unknown): ChargingSiteSummary => {
    if (!isRecord(row) || typeof row.id !== "string" || !/^[^\u0000-\u001f\u007f]{1,64}$/.test(row.id) ||
      seen.has(row.id) || typeof row.province_id !== "string" ||
      typeof row.latitude !== "number" || !Number.isFinite(row.latitude) || Math.abs(row.latitude) > 90 ||
      typeof row.longitude !== "number" || !Number.isFinite(row.longitude) || Math.abs(row.longitude) > 180 ||
      (row.latitude === 0 && row.longitude === 0) ||
      typeof row.name !== "string" || !row.name.trim() || !Array.isArray(row.groups) || row.groups.length > 512) fail("emplazamiento DGT inválido o duplicado.");
    const province = provinces.get(row.province_id);
    if (!province) fail("provincia DGT desconocida.");
    province.siteCount++;
    seen.add(row.id);
    for (const key of ["operator", "municipality", "address"]) {
      if (row[key] !== null && (typeof row[key] !== "string" || !String(row[key]).trim())) fail("texto DGT inválido.");
    }
    const groupsSeen = new Set<string>();
    const groups = row.groups.map((group: unknown): ConnectorGroup => {
      if (!isRecord(group) || typeof group.standard !== "string" || !/^[A-Za-z0-9_]{1,32}$/.test(group.standard) ||
        !["AC_1_PHASE", "AC_3_PHASE", "DC"].includes(String(group.power_type)) ||
        typeof group.max_power_kw !== "number" || !Number.isFinite(group.max_power_kw) ||
        group.max_power_kw <= 0 || group.max_power_kw > 4000) fail("firma DGT inválida.");
      const key = `${group.standard}:${String(group.power_type)}:${group.max_power_kw}`;
      if (groupsSeen.has(key)) fail("firma DGT duplicada.");
      groupsSeen.add(key);
      return { standard: group.standard, powerType: group.power_type as PowerType,
        powerKw: group.max_power_kw, count: null, inconsistent: false, consistency: "unverified" };
    });
    const operator = nullableText(row.operator) ?? "";
    const municipality = nullableText(row.municipality) ?? "";
    const address = nullableText(row.address);
    return { id: row.id, key: chargingKey(row.id), provinceId: row.province_id,
      location: { latitude: row.latitude, longitude: row.longitude }, name: row.name,
      operator, municipality, address, evseCount: null, connectorCount: null, groups,
      ...sitePower(groups), searchText: [row.name, operator, municipality, address, province.name].filter(Boolean).join(" ") };
  });
  return { schemaVersion: "dgt-discovery-1.0.0", generation: raw.generation, retrievedAt: null,
    discovery: { reportedAt: raw.reported_at }, sites, provinces };
}

function decimal(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function parseConnector(
  raw: unknown,
  schemaVersion: ChargingSchemaVersion,
): ChargingConnectorDetail {
  if (!isRecord(raw) || typeof raw.id !== "string" || typeof raw.standard !== "string") {
    throw new DataContractError("Conector de recarga inválido.");
  }
  const power = decimal(raw.max_power_kw);
  if (
    power === null ||
    !POWER_TYPES.has(raw.power_type as PowerType) ||
    typeof raw.power_inconsistent !== "boolean"
  ) {
    throw new DataContractError("Conector de recarga sin potencia o corriente.");
  }
  const powerConsistency =
    schemaVersion === "1.1.0"
      ? legacyPowerConsistency(raw.power_inconsistent)
      : raw.power_consistency;
  if (
    !isPowerConsistency(powerConsistency) ||
    (powerConsistency === "inconsistent") !== raw.power_inconsistent
  ) {
    throw new DataContractError("Conector de recarga con estado de potencia inválido.");
  }
  return {
    id: raw.id,
    standard: raw.standard,
    format: raw.format === "CABLE" ? "CABLE" : "SOCKET",
    powerType: raw.power_type as PowerType,
    maxPowerKw: power,
    maxVoltageV: typeof raw.max_voltage_v === "number" ? raw.max_voltage_v : null,
    maxAmperageA: decimal(raw.max_amperage_a),
    powerInconsistent: raw.power_inconsistent,
    powerConsistency,
  };
}

const REVE_TARIFF_STATUSES = new Set([
  "reported", "none_reported", "expired", "ambiguous", "unknown",
]);
const REVE_PRICE_DIMENSIONS = new Set([
  "ENERGY", "FLAT", "TIME", "PARKING_TIME", "CONGESTION_TIME",
]);

function parseRevePrice(raw: unknown): { exclVat: string; inclVat: string | null } | null {
  if (raw === null) return null;
  if (!isRecord(raw) || typeof raw.excl_vat !== "string") {
    throw new DataContractError("Importe REVE inválido.");
  }
  return {
    exclVat: raw.excl_vat,
    inclVat: typeof raw.incl_vat === "string" ? raw.incl_vat : null,
  };
}

function parseReveTariff(raw: unknown): ChargingReveTariff {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    typeof raw.currency !== "string" ||
    typeof raw.updated_at !== "string" ||
    !Array.isArray(raw.elements)
  ) {
    throw new DataContractError("Tarifa REVE inválida.");
  }
  return {
    id: raw.id,
    currency: raw.currency,
    type: typeof raw.type === "string" ? raw.type : null,
    startAt: typeof raw.start_at === "string" ? raw.start_at : null,
    endAt: typeof raw.end_at === "string" ? raw.end_at : null,
    updatedAt: raw.updated_at,
    minPrice: parseRevePrice(raw.min_price),
    maxPrice: parseRevePrice(raw.max_price),
    elements: raw.elements.map((element: unknown) => {
      if (!isRecord(element) || !Array.isArray(element.price_components)) {
        throw new DataContractError("Elementos de tarifa REVE inválidos.");
      }
      const restrictions = element.restrictions;
      if (restrictions !== null && !isRecord(restrictions)) {
        throw new DataContractError("Restricciones REVE inválidas.");
      }
      return {
        restrictions: restrictions as Record<string, unknown> | null,
        priceComponents: element.price_components.map((component: unknown) => {
          if (
            !isRecord(component) ||
            !REVE_PRICE_DIMENSIONS.has(String(component.type)) ||
            typeof component.price_excluding_vat !== "string" ||
            (component.vat_percent !== null && typeof component.vat_percent !== "string") ||
            !Number.isInteger(component.step_size)
          ) {
            throw new DataContractError("Componente de precio REVE inválido.");
          }
          return {
            type: component.type as "ENERGY" | "FLAT" | "TIME" | "PARKING_TIME" | "CONGESTION_TIME",
            priceExcludingVat: component.price_excluding_vat,
            vatPercent: component.vat_percent as string | null,
            stepSize: component.step_size as number,
          };
        }),
      };
    }),
  };
}

function parseReve(raw: unknown): ChargingReveDetail | null {
  if (raw === undefined || raw === null) return null;
  if (
    !isRecord(raw) ||
    !REVE_TARIFF_STATUSES.has(String(raw.tariff_status)) ||
    !Array.isArray(raw.tariffs)
  ) {
    throw new DataContractError("Enriquecimiento REVE inválido.");
  }
  return {
    tariffStatus: raw.tariff_status as ChargingReveDetail["tariffStatus"],
    tariffs: raw.tariffs.map((attachment: unknown) => {
      if (!isRecord(attachment) || !Array.isArray(attachment.tariffs)) {
        throw new DataContractError("Tarifas de conector REVE inválidas.");
      }
      const descriptor = attachment.connector;
      if (
        descriptor !== null &&
        (!isRecord(descriptor) || typeof descriptor.standard !== "string" ||
          !POWER_TYPES.has(descriptor.power_type as PowerType))
      ) {
        throw new DataContractError("Descriptor de conector REVE inválido.");
      }
      const typedDescriptor = descriptor as Record<string, unknown> | null;
      return {
        connector: typedDescriptor === null
          ? null
          : {
              standard: typedDescriptor.standard as string,
              powerType: typedDescriptor.power_type as PowerType,
              format: typedDescriptor.format === "CABLE" ? "CABLE" as const : "SOCKET" as const,
              maxPowerKw: decimal(typedDescriptor.max_power_kw),
            },
        ripreeConnectorId: typeof attachment.ripree_connector_id === "string"
          ? attachment.ripree_connector_id : null,
        tariffs: attachment.tariffs.map(parseReveTariff),
      };
    }),
  };
}

function parseEvse(raw: unknown, schemaVersion: ChargingSchemaVersion): ChargingEvseDetail {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    !Array.isArray(raw.connectors) ||
    typeof raw.updated_at_local !== "string"
  ) {
    throw new DataContractError("EVSE de recarga inválido.");
  }
  return {
    id: raw.id,
    accessible: typeof raw.accessible === "boolean" ? raw.accessible : null,
    capabilities: Array.isArray(raw.capabilities)
      ? raw.capabilities.filter((item): item is string => typeof item === "string")
      : [],
    connectors: raw.connectors.map((connector) => parseConnector(connector, schemaVersion)),
    updatedAtLocal: raw.updated_at_local,
    reve: parseReve(raw.reve),
  };
}

function parseSite(raw: unknown, schemaVersion: ChargingSchemaVersion): ChargingSiteDetail {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    !isRecord(raw.location) ||
    !isRecord(raw.operator) ||
    !isRecord(raw.opening_hours) ||
    !Array.isArray(raw.evses)
  ) {
    throw new DataContractError("Emplazamiento de recarga inválido.");
  }
  const hours = raw.opening_hours;
  const kind =
    hours.kind === "24/7" || hours.kind === "regular" ? hours.kind : "unknown";
  return {
    id: raw.id,
    name: nullableText(raw.name),
    address: nullableText(raw.address),
    postalCode: nullableText(raw.postal_code),
    municipality: String(raw.municipality ?? ""),
    location: {
      latitude: Number(raw.location.latitude),
      longitude: Number(raw.location.longitude),
    },
    operator: {
      code: String(raw.operator.code ?? ""),
      name: String(raw.operator.name ?? ""),
    },
    parkingType: nullableText(raw.parking_type),
    facilities: Array.isArray(raw.facilities)
      ? raw.facilities.filter((item): item is string => typeof item === "string")
      : [],
    openingHours: {
      kind,
      periods: Array.isArray(hours.periods)
        ? hours.periods.flatMap((period) =>
            isRecord(period) &&
            typeof period.weekday === "number" &&
            typeof period.begin === "string" &&
            typeof period.end === "string"
              ? [{ weekday: period.weekday, begin: period.begin, end: period.end }]
              : [],
          )
        : [],
    },
    evses: raw.evses.map((evse) => parseEvse(evse, schemaVersion)),
  };
}

export interface ChargingProvinceDetails {
  schemaVersion: ChargingSchemaVersion;
  generation: string;
  provinceId: string;
  sites: ReadonlyMap<string, ChargingSiteDetail>;
}

export function parseChargingProvince(raw: unknown): ChargingProvinceDetails {
  if (
    !isRecord(raw) ||
    !isSchemaVersion(raw.schema_version) ||
    !isGeneration(raw.generation) ||
    !isRecord(raw.province) ||
    typeof raw.province.id !== "string" ||
    !Array.isArray(raw.sites)
  ) {
    throw new DataContractError("Archivo provincial de recarga inválido.");
  }
  const schemaVersion = raw.schema_version;
  const sites = new Map<string, ChargingSiteDetail>();
  for (const site of raw.sites) {
    const parsed = parseSite(site, schemaVersion);
    sites.set(parsed.id, parsed);
  }
  return { schemaVersion, generation: raw.generation, provinceId: raw.province.id, sites };
}

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

async function fetchJson(
  fetcher: Fetcher,
  url: string,
  signal: AbortSignal,
  cache: RequestCache,
): Promise<unknown> {
  const response = await fetcher(url, { signal, cache });
  if (response.status === 404) throw new ChargingDataUnavailableError();
  if (!response.ok) {
    throw new Error(`No se pudo cargar ${url} (HTTP ${response.status}).`);
  }
  return response.json();
}

/**
 * Índice nacional. `reload` ignora la copia del navegador: se usa al detectar
 * que una provincia es de una generación más nueva.
 */
export async function loadChargingIndex(
  signal: AbortSignal,
  {
    dataRoot = CHARGING_DATA_ROOT,
    reload = false,
    fetcher = fetch,
    enableDiscovery = CHARGING_DISCOVERY_ENABLED,
  }: { dataRoot?: string; reload?: boolean; fetcher?: Fetcher; enableDiscovery?: boolean } = {},
): Promise<ChargingIndex> {
  const url = `${dataRoot}index.json`;
  const early = reload
    ? undefined
    : await takeEarlyJson(url)?.catch(() => undefined);
  const raw = early ?? (await fetchJson(fetcher, url, signal, reload ? "reload" : "no-cache"));
  if (enableDiscovery && isRecord(raw) && raw.source === "dgt-datex-ii") return parseChargingDiscovery(raw);
  return parseChargingIndex(raw);
}

interface Pending {
  key: string;
  promise: Promise<ChargingProvinceDetails>;
  controller: AbortController;
  consumers: number;
}

/**
 * Detalles provinciales bajo demanda:
 * - caché de como mucho `capacity` provincias (la menos usada sale primero);
 * - peticiones iguales simultáneas se comparten;
 * - si todos los interesados cancelan, se aborta la descarga;
 * - un detalle de otra generación se rechaza con ChargingGenerationMismatchError;
 * - uno de la misma generación pero de otra versión del contrato es un error
 *   de datos: nunca se mezclan formas 1.1.0 y 1.2.0.
 *
 * Durante la migración dual (ADR 0011) un índice 1.1.0 y otro 1.2.0 pueden
 * compartir generación, así que la versión forma parte de la clave de caché y
 * de las peticiones pendientes. Además, cada resultado guardado o compartido
 * se comprueba contra el índice de quien lo pide antes de devolverlo.
 */
export function createChargingDetailStore({
  dataRoot = CHARGING_DATA_ROOT,
  capacity = 4,
  fetcher = (url, init) => fetch(url, init),
}: { dataRoot?: string; capacity?: number; fetcher?: Fetcher } = {}) {
  const cache = new Map<string, ChargingProvinceDetails>();
  const pending = new Map<string, Pending>();

  function remember(key: string, details: ChargingProvinceDetails) {
    cache.delete(key);
    cache.set(key, details);
    while (cache.size > capacity) {
      cache.delete(cache.keys().next().value!);
    }
  }

  type DetailIndex = Pick<
    ChargingIndex,
    "schemaVersion" | "generation" | "provinces"
  >;

  /** El detalle corresponde al índice de quien lo pide, o se rechaza. */
  function compatible(
    index: DetailIndex,
    provinceId: string,
    file: string,
    details: ChargingProvinceDetails,
  ): ChargingProvinceDetails {
    if (details.generation !== index.generation) {
      throw new ChargingGenerationMismatchError(index.generation, details.generation);
    }
    if (details.schemaVersion !== index.schemaVersion) {
      throw new DataContractError(
        `${file} no es de la misma versión de contrato que el índice.`,
      );
    }
    if (details.provinceId !== provinceId) {
      throw new DataContractError(`${file} no corresponde a la provincia ${provinceId}.`);
    }
    return details;
  }

  async function load(
    index: DetailIndex,
    provinceId: string,
    signal?: AbortSignal,
  ): Promise<ChargingProvinceDetails> {
    if (index.schemaVersion === "dgt-discovery-1.0.0") throw new DataContractError("El modo DGT no tiene detalle RIPREE.");
    const province = index.provinces.get(provinceId);
    if (!province) throw new DataContractError(`Provincia ${provinceId} desconocida.`);
    const key = `${index.schemaVersion}:${index.generation}:${provinceId}`;
    const cached = cache.get(key);
    if (cached) {
      compatible(index, provinceId, province.file, cached);
      remember(key, cached);
      return cached;
    }

    let entry = pending.get(key);
    if (!entry) {
      const controller = new AbortController();
      const promise = fetchJson(
        fetcher,
        `${dataRoot}${province.file}`,
        controller.signal,
        "no-cache",
      )
        .then((raw) => {
          const details = compatible(
            index,
            provinceId,
            province.file,
            parseChargingProvince(raw),
          );
          remember(key, details);
          return details;
        })
        .finally(() => {
          if (pending.get(key)?.promise === promise) pending.delete(key);
        });
      // Si todos cancelan, nadie escucha el rechazo: no es un error sin tratar.
      promise.catch(() => undefined);
      entry = { key, promise, controller, consumers: 0 };
      pending.set(key, entry);
    }

    const shared = entry;
    shared.consumers += 1;
    if (signal?.aborted) {
      release(shared);
      throw new DOMException("Cancelado", "AbortError");
    }
    // Quien se suma a una petición ajena también comprueba su resultado.
    const result = shared.promise.then((details) =>
      compatible(index, provinceId, province.file, details),
    );
    if (!signal) return result;
    return new Promise<ChargingProvinceDetails>((resolve, reject) => {
      const onAbort = () => {
        release(shared);
        reject(new DOMException("Cancelado", "AbortError"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      result.then(
        (value) => {
          signal.removeEventListener("abort", onAbort);
          resolve(value);
        },
        (error: unknown) => {
          signal.removeEventListener("abort", onAbort);
          reject(error);
        },
      );
    });
  }

  function release(entry: Pending) {
    entry.consumers -= 1;
    if (entry.consumers <= 0) {
      // Una petición nueva no debe heredar la que se está cancelando.
      if (pending.get(entry.key) === entry) pending.delete(entry.key);
      entry.controller.abort();
    }
  }

  return {
    load,
    /** Provincias en memoria, para pruebas y diagnóstico. */
    cachedProvinces: () => [...cache.keys()],
    clear: () => cache.clear(),
  };
}

export type ChargingDetailStore = ReturnType<typeof createChargingDetailStore>;
