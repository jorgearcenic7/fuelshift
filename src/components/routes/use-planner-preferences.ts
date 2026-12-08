import { useEffect, useState } from "react";
import {
  DEFAULT_PLANNER_PREFERENCES,
  parsePlannerPreferences,
  PLANNER_STORAGE_KEY,
  serializePlannerPreferences,
  type PlannerPreferences,
} from "@/domain/routes/planner-preferences";
import { VEHICLE_STORAGE_KEY } from "@/domain/routes/vehicle";

export function usePlannerPreferences() {
  const [preferences, setPreferences] = useState(DEFAULT_PLANNER_PREFERENCES);
  // Indica que ya se consultó el almacenamiento. Hasta entonces los perfiles
  // son los predeterminados del HTML estático y no deben sobrescribir los
  // guardados.
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    try {
      const stored = parsePlannerPreferences(
        localStorage.getItem(PLANNER_STORAGE_KEY),
        localStorage.getItem(VEHICLE_STORAGE_KEY),
      );
      // Sincronización única con el almacenamiento del navegador.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPreferences(stored);
    } catch {
      /* Almacenamiento bloqueado: se conserva el perfil de esta visita. */
    }
    setLoaded(true);
  }, []);
  function save(next: PlannerPreferences) {
    const serialized = serializePlannerPreferences(next);
    setPreferences(next);
    try {
      localStorage.setItem(PLANNER_STORAGE_KEY, serialized);
    } catch {
      /* Sin almacenamiento, el perfil vale para esta visita. */
    }
  }
  return [preferences, save, loaded] as const;
}
