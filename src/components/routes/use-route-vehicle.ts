import { useEffect, useState } from "react";

import {
  DEFAULT_ROUTE_VEHICLE,
  parseVehicle,
  serializeVehicle,
  VEHICLE_STORAGE_KEY,
  type RouteVehicle,
} from "@/domain/routes/vehicle";

function readStored(): RouteVehicle | null {
  try {
    return parseVehicle(window.localStorage.getItem(VEHICLE_STORAGE_KEY));
  } catch {
    // Almacenamiento bloqueado (modo privado estricto): se usa el predeterminado.
    return null;
  }
}

/**
 * Vehículo del planificador, guardado solo en este navegador. El HTML estático
 * se genera con el vehículo predeterminado y se sustituye por el guardado al
 * montar, sin desajustes de hidratación.
 */
export function useRouteVehicle() {
  const [vehicle, setVehicle] = useState<RouteVehicle>(DEFAULT_ROUTE_VEHICLE);

  useEffect(() => {
    const stored = readStored();
    // Sincronización única con un sistema externo (localStorage) al montar.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (stored) setVehicle(stored);
  }, []);

  function save(next: RouteVehicle) {
    setVehicle(next);
    try {
      window.localStorage.setItem(VEHICLE_STORAGE_KEY, serializeVehicle(next));
    } catch {
      // Sin almacenamiento, el vehículo vale solo para esta visita.
    }
  }

  // Aplica un vehículo solo a esta visita, sin sustituir el guardado: lo que
  // llega desde el mapa no debe borrar el vehículo que la persona configuró.
  const applyForVisit = setVehicle;

  return [vehicle, save, applyForVisit] as const;
}
