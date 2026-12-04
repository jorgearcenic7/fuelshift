// Adaptador de los datos de recarga publicados en /data/recarga/ (contrato
// charging-* 1.1.0). Al abrir el mapa solo se descarga el índice nacional
// (≈0,5 MB comprimido); el detalle de una provincia se pide al abrir una ficha
// y se guarda en una caché pequeña. Índice y detalles deben ser de la misma
// generación: si no, se avisa en lugar de mezclar dos publicaciones.

import {
  chargingKey,
  sitePower,
  type ChargingConnectorDetail,
  type ChargingEvseDetail,
  type ChargingSiteDetail,
  type ChargingSiteSummary,
  type ConnectorGroup,
  type PowerType,
} from "@/domain/charging";
import { normalizeSearch } from "@/domain/stations";

import { DataContractError } from "./miteco";

export const CHARGING_SCHEMA_VERSION = "1.1.0";
export const CHARGING_DATA_ROOT = "/data/recarga/";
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

export interface ChargingIndex {
  generation: string;
  retrievedAt: string;
  sites: ChargingSiteSummary[];
  provinces: ReadonlyMap<string, ChargingProvinceRef>;
}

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
  if (raw.schema_version !== CHARGING_SCHEMA_VERSION) {
    fail(`versión ${String(raw.schema_version)} no admitida.`);
  }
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
      if (!Array.isArray(group) || group.length !== 5) fail("grupo de conectores mal formado.");
      const [standard, powerType, powerKw, count, inconsistent] = group as unknown[];
      if (
        typeof standard !== "number" ||
        standards[standard] === undefined ||
        typeof powerType !== "number" ||
        powerTypes[powerType] === undefined ||
        typeof powerKw !== "number" ||
        !(powerKw > 0) ||
        typeof count !== "number" ||
        count < 1 ||
        (inconsistent !== 0 && inconsistent !== 1)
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
      searchText: normalizeSearch(
        [siteName, operator, siteAddress, municipality].filter(Boolean).join(" "),
      ),
    };
  });

  return {
    generation: raw.generation,
    retrievedAt: raw.retrieved_at,
    sites,
    provinces,
  };
}

function decimal(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function parseConnector(raw: unknown): ChargingConnectorDetail {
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
  return {
    id: raw.id,
    standard: raw.standard,
    format: raw.format === "CABLE" ? "CABLE" : "SOCKET",
    powerType: raw.power_type as PowerType,
    maxPowerKw: power,
    maxVoltageV: typeof raw.max_voltage_v === "number" ? raw.max_voltage_v : null,
    maxAmperageA: decimal(raw.max_amperage_a),
    powerInconsistent: raw.power_inconsistent,
  };
}

function parseEvse(raw: unknown): ChargingEvseDetail {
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
    connectors: raw.connectors.map(parseConnector),
    updatedAtLocal: raw.updated_at_local,
  };
}

function parseSite(raw: unknown): ChargingSiteDetail {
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
    evses: raw.evses.map(parseEvse),
  };
}

export interface ChargingProvinceDetails {
  generation: string;
  provinceId: string;
  sites: ReadonlyMap<string, ChargingSiteDetail>;
}

export function parseChargingProvince(raw: unknown): ChargingProvinceDetails {
  if (
    !isRecord(raw) ||
    raw.schema_version !== CHARGING_SCHEMA_VERSION ||
    !isGeneration(raw.generation) ||
    !isRecord(raw.province) ||
    typeof raw.province.id !== "string" ||
    !Array.isArray(raw.sites)
  ) {
    throw new DataContractError("Archivo provincial de recarga inválido.");
  }
  const sites = new Map<string, ChargingSiteDetail>();
  for (const site of raw.sites) {
    const parsed = parseSite(site);
    sites.set(parsed.id, parsed);
  }
  return { generation: raw.generation, provinceId: raw.province.id, sites };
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
  }: { dataRoot?: string; reload?: boolean; fetcher?: Fetcher } = {},
): Promise<ChargingIndex> {
  return parseChargingIndex(
    await fetchJson(
      fetcher,
      `${dataRoot}index.json`,
      signal,
      reload ? "reload" : "no-cache",
    ),
  );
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
 * - un detalle de otra generación se rechaza con ChargingGenerationMismatchError.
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

  async function load(
    index: Pick<ChargingIndex, "generation" | "provinces">,
    provinceId: string,
    signal?: AbortSignal,
  ): Promise<ChargingProvinceDetails> {
    const province = index.provinces.get(provinceId);
    if (!province) throw new DataContractError(`Provincia ${provinceId} desconocida.`);
    const key = `${index.generation}:${provinceId}`;
    const cached = cache.get(key);
    if (cached) {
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
          const details = parseChargingProvince(raw);
          if (details.generation !== index.generation) {
            throw new ChargingGenerationMismatchError(
              index.generation,
              details.generation,
            );
          }
          if (details.provinceId !== provinceId) {
            throw new DataContractError(
              `${province.file} no corresponde a la provincia ${provinceId}.`,
            );
          }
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
    if (!signal) return shared.promise;
    if (signal.aborted) {
      release(shared);
      throw new DOMException("Cancelado", "AbortError");
    }
    return new Promise<ChargingProvinceDetails>((resolve, reject) => {
      const onAbort = () => {
        release(shared);
        reject(new DOMException("Cancelado", "AbortError"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      shared.promise.then(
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
