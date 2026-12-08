import {
  assertElectricConditions,
  type ElectricVehicle,
} from "@/domain/electric-trip-plan/vehicle";
import {
  resolvePersonalTariff,
  type PersonalTariff,
} from "@/domain/electric-trip-plan/tariffs";
import type { ElectricTripConditions } from "@/domain/trip-plan/engines";
import {
  DEFAULT_ROUTE_VEHICLE,
  parseVehicle,
  serializeVehicle,
  type RouteVehicle,
} from "./vehicle";

export interface ElectricProfile {
  vehicle: ElectricVehicle;
  conditions: ElectricTripConditions;
  tariffs: PersonalTariff[];
}

export interface PlannerPreferences {
  kind: "combustion" | "electric";
  combustion: RouteVehicle;
  electric: ElectricProfile | null;
}

export const PLANNER_STORAGE_KEY = "fuelshift:planificador:vehiculos";
export const DEFAULT_PLANNER_PREFERENCES: PlannerPreferences = {
  kind: "combustion",
  combustion: DEFAULT_ROUTE_VEHICLE,
  electric: null,
};

/** Valida el registro entero antes de usarlo, sin convertir unidades heredadas. */
export function validElectricProfile(profile: ElectricProfile): boolean {
  try {
    assertElectricConditions(profile.vehicle, profile.conditions);
    if (profile.vehicle.acOnly && !profile.conditions.includeAc) return false;
    if (!Array.isArray(profile.tariffs)) return false;
    for (const tariff of profile.tariffs) {
      if (
        typeof tariff.currency !== "string" ||
        typeof tariff.energyUnit !== "string"
      )
        return false;
      const scope = tariff.scope;
      const target =
        scope.kind === "connector"
          ? { ...scope, operatorId: "validation" }
          : {
              siteId: "validation",
              evseId: "validation",
              connectorId: "validation",
              operatorId:
                scope.kind === "operator" ? scope.operatorId : "validation",
            };
      resolvePersonalTariff(target, [tariff]);
    }
    return true;
  } catch {
    return false;
  }
}

export function parsePlannerPreferences(
  raw: string | null,
  legacy: string | null = null,
): PlannerPreferences {
  const fallback: PlannerPreferences = {
    ...DEFAULT_PLANNER_PREFERENCES,
    combustion: parseVehicle(legacy) ?? DEFAULT_ROUTE_VEHICLE,
  };
  if (!raw) return fallback;
  try {
    const data = JSON.parse(raw);
    if (data.version !== 1 || !["combustion", "electric"].includes(data.kind))
      return fallback;
    // Cada perfil se valida por separado: uno dañado no arrastra al otro. Una
    // combustión inválida recurre al registro heredado o al predeterminado; un
    // perfil eléctrico inválido se descarta y se pide configurarlo de nuevo.
    const combustion =
      parseVehicle(JSON.stringify({ ...data.combustion, version: 2 })) ??
      fallback.combustion;
    const electric =
      data.electric != null && validElectricProfile(data.electric)
        ? (data.electric as ElectricProfile)
        : null;
    return { kind: data.kind, combustion, electric };
  } catch {
    return fallback;
  }
}

export function serializePlannerPreferences(
  preferences: PlannerPreferences,
): string {
  if (
    !["combustion", "electric"].includes(preferences.kind) ||
    !parseVehicle(serializeVehicle(preferences.combustion)) ||
    (preferences.electric !== null &&
      !validElectricProfile(preferences.electric))
  )
    throw new RangeError("Preferencias de vehículo inválidas");
  return JSON.stringify({ version: 1, ...preferences });
}
