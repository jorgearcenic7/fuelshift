import { useEffect, useMemo, useState } from "react";
import {
  PLANNER_STORAGE_KEY,
  type PlannerPreferences,
} from "@/domain/routes/planner-preferences";
import { VEHICLE_STORAGE_KEY } from "@/domain/routes/vehicle";
import {
  DEFAULT_VEHICLE_PROFILES,
  duplicateVehicleProfile,
  parseVehicleProfiles,
  preferencesOf,
  removeVehicleProfile,
  saveVehicleProfile,
  selectVehicleProfile,
  selectedProfile,
  serializeVehicleProfiles,
  setSelectedDepartureLevel,
  setSelectedFillTank,
  type VehicleProfile,
  type VehicleProfiles,
} from "@/domain/routes/vehicle-profiles";

let fallbackCounter = 0;
/**
 * Id local corto. `randomUUID` solo existe en contextos seguros; fuera de
 * ellos basta un contador, porque el dominio evita las colisiones.
 */
export function localProfileId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return uuid.slice(0, 8);
  fallbackCounter += 1;
  return `p${fallbackCounter}`;
}

type StorageState = "ok" | "blocked";
/** Acceso diferido: en algunos navegadores leer `localStorage` ya lanza. */
type StorageAccess = () => Pick<Storage, "getItem" | "setItem">;

export function readStoredProfiles(access: StorageAccess): {
  profiles: VehicleProfiles;
  storage: StorageState;
  /** Registro de una versión posterior de FuelShift. */
  future: boolean;
} {
  try {
    const storage = access();
    const { profiles, status } = parseVehicleProfiles(
      storage.getItem(PLANNER_STORAGE_KEY),
      storage.getItem(VEHICLE_STORAGE_KEY),
    );
    return { profiles, storage: "ok", future: status === "future" };
  } catch {
    return {
      profiles: DEFAULT_VEHICLE_PROFILES,
      storage: "blocked",
      future: false,
    };
  }
}

/**
 * Un registro de versión futura solo se sustituye con una acción explícita
 * (guardar, duplicar o eliminar): elegir perfil o cambiar el nivel al salir
 * valen para esta visita sin borrar lo que escribió la versión posterior.
 */
export function writeStoredProfiles(
  access: StorageAccess,
  profiles: VehicleProfiles,
  { explicit, future }: { explicit: boolean; future: boolean },
): "written" | "kept" | "blocked" {
  const serialized = serializeVehicleProfiles(profiles);
  if (future && !explicit) return "kept";
  try {
    access().setItem(PLANNER_STORAGE_KEY, serialized);
    return "written";
  } catch {
    return "blocked";
  }
}

export interface VehicleProfilesController {
  /** Ya se consultó el almacenamiento del navegador. */
  loaded: boolean;
  /** `blocked`: no se puede leer o escribir; todo vale solo para esta visita. */
  storage: StorageState;
  /**
   * Lo guardado es de una versión posterior de FuelShift: se usa el perfil
   * predeterminado y guardar, duplicar o eliminar lo sustituirá.
   */
  future: boolean;
  profiles: readonly VehicleProfile[];
  selected: VehicleProfile;
  /** Derivado del seleccionado, para el planificador. */
  preferences: PlannerPreferences;
  /** Cada acción devuelve las preferencias resultantes. */
  select(id: string): PlannerPreferences;
  saveProfile(profile: VehicleProfile): PlannerPreferences;
  duplicate(id: string): PlannerPreferences;
  remove(id: string): PlannerPreferences;
  setDepartureLevel(percent: number): PlannerPreferences;
  setFillTank(fillTank: boolean): PlannerPreferences;
}

interface Store {
  profiles: VehicleProfiles;
  loaded: boolean;
  storage: StorageState;
  future: boolean;
}

const browserStorage: StorageAccess = () => localStorage;

export function useVehicleProfiles(): VehicleProfilesController {
  const [store, setStore] = useState<Store>({
    profiles: DEFAULT_VEHICLE_PROFILES,
    loaded: false,
    storage: "ok",
    future: false,
  });

  useEffect(() => {
    const { profiles, storage, future } = readStoredProfiles(browserStorage);
    // Sincronización única con el almacenamiento del navegador. Hasta aquí
    // los perfiles son los predeterminados del HTML estático y nunca se
    // escriben encima de los guardados.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStore({ profiles, loaded: true, storage, future });
  }, []);

  const selected = selectedProfile(store.profiles);
  const preferences = useMemo(() => preferencesOf(selected), [selected]);

  function commit(next: VehicleProfiles, explicit: boolean) {
    if (next === store.profiles) return preferences;
    let { storage, future } = store;
    if (store.loaded && storage === "ok") {
      const result = writeStoredProfiles(browserStorage, next, {
        explicit,
        future,
      });
      if (result === "written") future = false;
      if (result === "blocked") storage = "blocked";
    }
    setStore({ ...store, profiles: next, storage, future });
    return preferencesOf(selectedProfile(next));
  }

  return {
    loaded: store.loaded,
    storage: store.storage,
    future: store.future,
    profiles: store.profiles.profiles,
    selected,
    preferences,
    select: (id) => commit(selectVehicleProfile(store.profiles, id), false),
    saveProfile: (profile) =>
      commit(saveVehicleProfile(store.profiles, profile, localProfileId), true),
    duplicate: (id) =>
      commit(duplicateVehicleProfile(store.profiles, id, localProfileId), true),
    remove: (id) => commit(removeVehicleProfile(store.profiles, id), true),
    setDepartureLevel: (percent) =>
      commit(setSelectedDepartureLevel(store.profiles, percent), false),
    setFillTank: (fillTank) =>
      commit(setSelectedFillTank(store.profiles, fillTank), false),
  };
}
