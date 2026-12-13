import {
  assertElectricConditions,
  type ElectricVehicle,
} from "@/domain/electric-trip-plan/vehicle";
import {
  resolvePersonalTariff,
  type PersonalTariff,
} from "@/domain/electric-trip-plan/tariffs";
import type { ElectricTripConditions } from "@/domain/trip-plan/engines";
import { DEFAULT_ROUTE_VEHICLE, type RouteVehicle } from "./vehicle";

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

/**
 * Clave de los vehículos del planificador. La versión 1 guardaba estas
 * preferencias; la versión 2 guarda perfiles (`vehicle-profiles.ts`).
 */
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
