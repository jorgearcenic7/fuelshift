import { quantityUnit } from "@/domain/refuel/economics";
import { FUEL_LABELS } from "@/domain/stations";
import { formatCount } from "@/lib/format";
import {
  validElectricProfile,
  type ElectricProfile,
  type PlannerPreferences,
} from "./planner-preferences";
import {
  DEFAULT_ROUTE_VEHICLE,
  LEGACY_VEHICLE_FIELDS,
  parseVehicle,
  type RouteVehicle,
} from "./vehicle";

/**
 * Perfiles locales de vehículo del planificador. Se guardan solo en este
 * navegador, en la misma clave que las preferencias anteriores
 * (`PLANNER_STORAGE_KEY`), con `version: 2`. Cada perfil es de combustión o
 * eléctrico y conserva su nivel al salir, que se edita en el buscador.
 *
 * Las reglas de cada vehículo no se repiten aquí: combustión pasa por
 * `parseVehicle` y electricidad por `validElectricProfile`.
 */

interface ProfileIdentity {
  /** Identificador local aleatorio y corto; no identifica a la persona. */
  id: string;
  /** Nombre elegido por la persona, ya recortado (1–40 caracteres). */
  name: string;
}

export interface CombustionVehicleProfile extends ProfileIdentity {
  kind: "combustion";
  combustion: RouteVehicle;
}

export interface ElectricVehicleProfile extends ProfileIdentity {
  kind: "electric";
  electric: ElectricProfile;
}

export type VehicleProfile = CombustionVehicleProfile | ElectricVehicleProfile;

export interface VehicleProfiles {
  selectedId: string;
  profiles: readonly VehicleProfile[];
}

/**
 * Cómo se interpretó lo guardado: `future` es un registro de una versión
 * posterior de FuelShift, que no se sobrescribe sin una acción explícita.
 */
export type StoredProfilesStatus =
  | "empty"
  | "current"
  | "migrated"
  | "corrupt"
  | "future";

const VEHICLE_PROFILES_VERSION = 2;
export const MAX_VEHICLE_PROFILES = 10;
export const PROFILE_NAME_MAX_LENGTH = 40;
export const DEFAULT_COMBUSTION_NAME = "Mi coche";
export const DEFAULT_ELECTRIC_NAME = "Mi eléctrico";
/** Fijos para que el HTML estático y la migración sean deterministas. */
export const DEFAULT_PROFILE_ID = "mi-coche";
const MIGRATED_ELECTRIC_ID = "mi-electrico";
/** Batería al salir de un perfil eléctrico nuevo (fracción de 0 a 1). */
export const DEFAULT_ELECTRIC_DEPARTURE = 0.8;

const PROFILE_ID = /^[\w-]{1,40}$/;

function defaultVehicleProfiles(
  combustion: RouteVehicle = DEFAULT_ROUTE_VEHICLE,
): VehicleProfiles {
  return {
    selectedId: DEFAULT_PROFILE_ID,
    profiles: [
      {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_COMBUSTION_NAME,
        kind: "combustion",
        combustion,
      },
    ],
  };
}

export const DEFAULT_VEHICLE_PROFILES = defaultVehicleProfiles();

/**
 * Recorta y une los espacios (incluidos saltos de línea y caracteres de
 * control); null si queda vacío o supera el máximo.
 */
export function normalizeProfileName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const clean = name.replace(/[\s\p{Cc}]+/gu, " ").trim();
  return clean.length >= 1 && clean.length <= PROFILE_NAME_MAX_LENGTH
    ? clean
    : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanCombustion(value: unknown): RouteVehicle | null {
  if (!isRecord(value)) return null;
  return parseVehicle(JSON.stringify({ ...value, version: 2 }));
}

function cleanElectric(value: unknown): ElectricProfile | null {
  if (!isRecord(value)) return null;
  const { vehicle, conditions, tariffs } = value as unknown as ElectricProfile;
  const profile = { vehicle, conditions, tariffs };
  return validElectricProfile(profile) ? profile : null;
}

/** Perfil limpio (solo campos conocidos) o null si algo no es válido. */
function cleanProfile(value: unknown): VehicleProfile | null {
  if (!isRecord(value)) return null;
  const id = value.id;
  const name = normalizeProfileName(value.name);
  if (typeof id !== "string" || !PROFILE_ID.test(id) || !name) return null;
  if (value.kind === "combustion") {
    const combustion = cleanCombustion(value.combustion);
    return combustion ? { id, name, kind: "combustion", combustion } : null;
  }
  if (value.kind === "electric") {
    const electric = cleanElectric(value.electric);
    return electric ? { id, name, kind: "electric", electric } : null;
  }
  return null;
}

/**
 * Versión 1 (`{version: 1, kind, combustion, electric}`) → hasta dos perfiles.
 * Cada parte se valida por separado: una combustión inválida recurre al
 * registro heredado y, si tampoco vale, se descarta; un eléctrico inválido se
 * descarta sin afectar a la combustión.
 */
function migrateVersion1(
  data: Record<string, unknown>,
  legacy: RouteVehicle | null,
): VehicleProfiles {
  const combustion = cleanCombustion(data.combustion) ?? legacy;
  const electric = cleanElectric(data.electric);
  const profiles: VehicleProfile[] = [];
  if (combustion)
    profiles.push({
      id: DEFAULT_PROFILE_ID,
      name: DEFAULT_COMBUSTION_NAME,
      kind: "combustion",
      combustion,
    });
  if (electric)
    profiles.push({
      id: MIGRATED_ELECTRIC_ID,
      name: DEFAULT_ELECTRIC_NAME,
      kind: "electric",
      electric,
    });
  if (profiles.length === 0) return defaultVehicleProfiles();
  return {
    selectedId:
      data.kind === "electric" && electric
        ? MIGRATED_ELECTRIC_ID
        : profiles[0].id,
    profiles,
  };
}

/**
 * Lee lo guardado sin romper nunca: JSON ilegible, perfiles inválidos o
 * versiones desconocidas dan el perfil predeterminado (con el registro
 * heredado `fuelshift:vehiculo` si existe y es válido). Los perfiles inválidos
 * se descartan uno a uno, los repetidos por id también y se conservan como
 * mucho `MAX_VEHICLE_PROFILES`.
 */
export function parseVehicleProfiles(
  raw: string | null,
  legacyRaw: string | null = null,
): { profiles: VehicleProfiles; status: StoredProfilesStatus } {
  const legacy = parseVehicle(legacyRaw);
  const fallback = defaultVehicleProfiles(legacy ?? DEFAULT_ROUTE_VEHICLE);
  if (!raw) return { profiles: fallback, status: "empty" };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { profiles: fallback, status: "corrupt" };
  }
  if (!isRecord(data)) return { profiles: fallback, status: "corrupt" };
  if (data.version === 1)
    return { profiles: migrateVersion1(data, legacy), status: "migrated" };
  if (typeof data.version === "number" && data.version > 2)
    return { profiles: fallback, status: "future" };
  if (
    data.version !== VEHICLE_PROFILES_VERSION ||
    !Array.isArray(data.profiles)
  )
    return { profiles: fallback, status: "corrupt" };

  const profiles: VehicleProfile[] = [];
  for (const item of data.profiles) {
    if (profiles.length === MAX_VEHICLE_PROFILES) break;
    const profile = cleanProfile(item);
    if (profile && !profiles.some(({ id }) => id === profile.id))
      profiles.push(profile);
  }
  if (profiles.length === 0) return { profiles: fallback, status: "corrupt" };
  const selectedId = profiles.some(({ id }) => id === data.selectedId)
    ? (data.selectedId as string)
    : profiles[0].id;
  return { profiles: { selectedId, profiles }, status: "current" };
}

/** Solo campos conocidos: la combustión sale de `parseVehicle`, sin su versión. */
function storedProfile(profile: VehicleProfile): VehicleProfile {
  const clean = cleanProfile(profile);
  if (!clean || clean.name !== profile.name)
    throw new RangeError("Perfil de vehículo inválido");
  return clean;
}

export function serializeVehicleProfiles(state: VehicleProfiles): string {
  const ids = new Set(state.profiles.map(({ id }) => id));
  if (
    state.profiles.length === 0 ||
    state.profiles.length > MAX_VEHICLE_PROFILES ||
    ids.size !== state.profiles.length ||
    !ids.has(state.selectedId)
  )
    throw new RangeError("Perfiles de vehículo inválidos");
  return JSON.stringify({
    version: VEHICLE_PROFILES_VERSION,
    selectedId: state.selectedId,
    profiles: state.profiles.map(storedProfile).map((profile) =>
      profile.kind === "combustion"
        ? {
            ...profile,
            combustion: { ...profile.combustion, ...LEGACY_VEHICLE_FIELDS },
          }
        : profile,
    ),
  });
}

export function selectedProfile(state: VehicleProfiles): VehicleProfile {
  return (
    state.profiles.find(({ id }) => id === state.selectedId) ??
    state.profiles[0] ??
    DEFAULT_VEHICLE_PROFILES.profiles[0]
  );
}

/** Lo que consume el planificador: el perfil que no es del tipo elegido no existe. */
export function preferencesOf(profile: VehicleProfile): PlannerPreferences {
  return profile.kind === "combustion"
    ? { kind: "combustion", combustion: profile.combustion, electric: null }
    : {
        kind: "electric",
        combustion: DEFAULT_ROUTE_VEHICLE,
        electric: profile.electric,
      };
}

/** Id nuevo sin colisiones; si el generador repite, recurre a un contador. */
function uniqueId(state: VehicleProfiles, newId: () => string): string {
  const used = new Set(state.profiles.map(({ id }) => id));
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = newId();
    if (PROFILE_ID.test(id) && !used.has(id)) return id;
  }
  let index = state.profiles.length + 1;
  while (used.has(`perfil-${index}`)) index += 1;
  return `perfil-${index}`;
}

/**
 * Crea o actualiza un perfil y lo deja seleccionado: el último guardado es el
 * que se usa. Un id desconocido crea un perfil con id local nuevo. Lanza
 * RangeError si el perfil no es válido o se alcanzó el máximo.
 */
export function saveVehicleProfile(
  state: VehicleProfiles,
  profile: VehicleProfile,
  newId: () => string,
): VehicleProfiles {
  const name = normalizeProfileName(profile.name);
  const exists = state.profiles.some(({ id }) => id === profile.id);
  const id = exists ? profile.id : uniqueId(state, newId);
  const clean = name ? cleanProfile({ ...profile, id, name }) : null;
  if (!clean) throw new RangeError("Perfil de vehículo inválido");
  if (exists)
    return {
      selectedId: id,
      profiles: state.profiles.map((item) => (item.id === id ? clean : item)),
    };
  if (state.profiles.length >= MAX_VEHICLE_PROFILES)
    throw new RangeError("Máximo de perfiles alcanzado");
  return { selectedId: id, profiles: [...state.profiles, clean] };
}

export function duplicateName(name: string): string {
  return `Copia de ${name}`.slice(0, PROFILE_NAME_MAX_LENGTH).trimEnd();
}

/** Copia justo detrás del original y la selecciona; sin cambios en el máximo. */
export function duplicateVehicleProfile(
  state: VehicleProfiles,
  id: string,
  newId: () => string,
): VehicleProfiles {
  const index = state.profiles.findIndex((profile) => profile.id === id);
  if (index < 0 || state.profiles.length >= MAX_VEHICLE_PROFILES) return state;
  const source = state.profiles[index];
  const copy: VehicleProfile = structuredClone({
    ...source,
    id: uniqueId(state, newId),
    name: duplicateName(source.name),
  });
  const profiles = [...state.profiles];
  profiles.splice(index + 1, 0, copy);
  return { selectedId: copy.id, profiles };
}

/**
 * Nunca deja la lista vacía: al borrar el último vuelve el predeterminado.
 * Si se borra el seleccionado, pasa a seleccionarse el que ocupa su lugar.
 */
export function removeVehicleProfile(
  state: VehicleProfiles,
  id: string,
): VehicleProfiles {
  const index = state.profiles.findIndex((profile) => profile.id === id);
  if (index < 0) return state;
  const profiles = state.profiles.filter((profile) => profile.id !== id);
  if (profiles.length === 0) return defaultVehicleProfiles();
  return {
    selectedId:
      state.selectedId === id
        ? profiles[Math.min(index, profiles.length - 1)].id
        : state.selectedId,
    profiles,
  };
}

export function selectVehicleProfile(
  state: VehicleProfiles,
  id: string,
): VehicleProfiles {
  return state.profiles.some((profile) => profile.id === id) &&
    state.selectedId !== id
    ? { ...state, selectedId: id }
    : state;
}

/** Cambia la forma de repostar del perfil de combustión seleccionado. */
export function setSelectedFillTank(
  state: VehicleProfiles,
  fillTank: boolean,
): VehicleProfiles {
  const selected = selectedProfile(state);
  if (
    selected.kind !== "combustion" ||
    selected.combustion.fillTank === fillTank
  )
    return state;
  return {
    ...state,
    profiles: state.profiles.map((profile) =>
      profile.id === selected.id && profile.kind === "combustion"
        ? { ...profile, combustion: { ...profile.combustion, fillTank } }
        : profile,
    ),
  };
}

/** Nivel al salir en porcentaje (0–100) del depósito o de la batería. */
export function departureLevel(profile: VehicleProfile): number {
  return profile.kind === "combustion"
    ? profile.combustion.initialPercent
    : Math.round(profile.electric.conditions.initialStateOfCharge * 10000) /
        100;
}

/**
 * Límites del nivel al salir. Un eléctrico no puede salir por debajo de su
 * reserva (`assertElectricConditions`); combustión admite cualquier nivel.
 */
export function departureLevelRange(profile: VehicleProfile): {
  min: number;
  max: number;
} {
  return {
    min:
      profile.kind === "electric"
        ? Math.ceil(profile.electric.vehicle.reserveStateOfCharge * 100 - 1e-9)
        : 0,
    max: 100,
  };
}

/**
 * Cambia el nivel al salir del perfil seleccionado. Se redondea a entero y se
 * limita a `departureLevelRange`: el buscador ofrece solo ese intervalo, así
 * que el límite protege de entradas imposibles sin aceptar un perfil inválido.
 * Un valor no finito no cambia nada.
 */
export function setSelectedDepartureLevel(
  state: VehicleProfiles,
  percent: number,
): VehicleProfiles {
  if (!Number.isFinite(percent)) return state;
  const profile = selectedProfile(state);
  const { min, max } = departureLevelRange(profile);
  const level = Math.min(max, Math.max(min, Math.round(percent)));
  if (level === departureLevel(profile)) return state;
  const updated: VehicleProfile =
    profile.kind === "combustion"
      ? {
          ...profile,
          combustion: { ...profile.combustion, initialPercent: level },
        }
      : {
          ...profile,
          electric: {
            ...profile.electric,
            conditions: {
              ...profile.electric.conditions,
              initialStateOfCharge: level / 100,
            },
          },
        };
  return {
    ...state,
    profiles: state.profiles.map((item) =>
      item.id === profile.id ? updated : item,
    ),
  };
}

/**
 * Resumen comprensible del perfil: nombre, energía y cifras del vehículo. El
 * nivel al salir no se incluye porque lo muestra el buscador.
 */
export function profileSummary(profile: VehicleProfile): {
  title: string;
  energy: string;
  figures: string;
} {
  if (profile.kind === "electric") {
    const { usableCapacityKwh, consumptionKwhPer100Km } =
      profile.electric.vehicle;
    return {
      title: profile.name,
      energy: "Eléctrico",
      figures: `${formatCount(usableCapacityKwh)} kWh · ${formatCount(consumptionKwhPer100Km)} kWh/100 km`,
    };
  }
  const { fuel, tankCapacity, consumptionPer100Km } = profile.combustion;
  const unit = quantityUnit(fuel);
  return {
    title: profile.name,
    energy: FUEL_LABELS[fuel],
    figures: `${formatCount(tankCapacity)} ${unit} · ${formatCount(consumptionPer100Km)} ${unit}/100 km`,
  };
}
