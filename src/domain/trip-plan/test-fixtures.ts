import type { PlanningEdge, PlanningGraph } from "./graph";
import type { FuelModel } from "./optimizer";

/**
 * Datos simulados para pruebas del optimizador: nunca se muestran en la web.
 * Las estaciones se sitúan sobre una carretera recta de `lengthKm`; `x` es la
 * posición del acceso, `out` y `back` los kilómetros de ida y vuelta desde la
 * carretera. Así los tramos cumplen la desigualdad triangular, igual que el
 * modelo de corredor.
 */
export interface LineStation {
  id: string;
  x: number;
  out: number;
  back: number;
  price: number;
}

/** Generador pseudoaleatorio reproducible (mulberry32). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Carretera a 100 km/h (36 s/km) y accesos a 60 km/h (60 s/km). */
const ROAD_SECONDS_PER_KM = 36;
const ACCESS_SECONDS_PER_KM = 60;

const edge = (roadKm: number, accessKm: number): PlanningEdge => ({
  distanceMeters: (roadKm + accessKm) * 1000,
  durationSeconds:
    roadKm * ROAD_SECONDS_PER_KM + accessKm * ACCESS_SECONDS_PER_KM,
  source: "provider",
});

export function lineGraph(
  lengthKm: number,
  stations: readonly LineStation[],
): PlanningGraph {
  const sorted = [...stations].sort(
    (a, b) => a.x - b.x || (a.id < b.id ? -1 : 1),
  );
  return {
    nodes: sorted.map(({ id, price }) => ({ id, price })),
    direct: edge(lengthKm, 0),
    fromOrigin: sorted.map((s) => edge(s.x, s.out)),
    toDestination: sorted.map((s) => edge(lengthKm - s.x, s.back)),
    between: sorted.map((a, i) =>
      sorted.map((b, j) => (j > i ? edge(b.x - a.x, a.back + b.out) : null)),
    ),
  };
}

export function fuelModel(overrides: Partial<FuelModel> = {}): FuelModel {
  return {
    tankCapacity: 50,
    reserve: 5,
    arrivalReserve: 5,
    // 10 L/100 km: 1 L cada 10 km, para que los datos de prueba sean enteros.
    consumptionPer100Km: 10,
    initialFuel: 50,
    refuelSeconds: 300,
    maxStops: null,
    ...overrides,
  };
}
