import type {
  ElectricAlternative,
  ElectricPlan,
} from "@/domain/electric-trip-plan/planner";
import type { FuelProfilePoint } from "@/domain/trip-plan/itinerary";
import type { TripFeatureCollection, TripFeature } from "./trip-view";

/** Proyección de SOC a porcentaje para el mismo SVG usado por combustión. */
export function batteryProfile(
  plan: ElectricPlan,
  alternative: ElectricAlternative,
): FuelProfilePoint[] {
  const points: FuelProfilePoint[] = [];
  let distance = 0;
  const push = (
    soc: number,
    event: FuelProfilePoint["event"],
    stop: number | null,
  ) => {
    points.push({
      distanceMeters: distance,
      fuel: soc * 100,
      event,
      stop,
      rangeMeters:
        ((Math.max(0, soc - plan.session.input.vehicle.reserveStateOfCharge) *
          plan.session.input.vehicle.usableCapacityKwh) /
          plan.session.input.vehicle.consumptionKwhPer100Km) *
        100_000,
    });
  };
  push(plan.session.input.conditions.initialStateOfCharge, "origin", null);
  alternative.stops.forEach((stop, i) => {
    distance += alternative.legs[i].distanceMeters;
    push(stop.session.fromSoc, "arrival", i + 1);
    push(stop.session.toSoc, "departure", i + 1);
  });
  distance += alternative.legs.at(-1)?.distanceMeters ?? 0;
  push(alternative.finalSoc, "destination", null);
  return points;
}

export function electricPlanToGeoJSON(
  plan: ElectricPlan,
  selected: ElectricAlternative,
): TripFeatureCollection {
  const xy = (point: {
    latitude: number;
    longitude: number;
  }): [number, number] => [point.longitude, point.latitude];
  const features: TripFeature[] = [
    {
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: (selected.geometry ?? plan.session.route.geometry).map(xy),
      },
      properties: {
        kind: "route",
        confirmed: selected.validation === "validated",
      },
    },
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: xy(plan.session.input.origin) },
      properties: { kind: "origin" },
    },
    {
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: xy(plan.session.input.destination),
      },
      properties: { kind: "destination" },
    },
  ];
  const seen = new Set(selected.stops.map((s) => s.connector.siteId));
  for (const strategy of ["fastest", "balanced", "economic"] as const) {
    const alternative = plan.strategies[strategy];
    if (!alternative || alternative.key === selected.key) continue;
    for (const stop of alternative.stops) {
      if (seen.has(stop.connector.siteId)) continue;
      seen.add(stop.connector.siteId);
      features.push({
        type: "Feature",
        geometry: {
          type: "Point",
          coordinates: xy(
            plan.session.graph.nodes[stop.nodeIndex].site.location,
          ),
        },
        properties: {
          kind: "alt-stop",
          stationId: stop.connector.siteId,
          alternativeKey: alternative.key,
          strategy:
            strategy === "fastest"
              ? "fastest"
              : strategy === "balanced"
                ? "balanced"
                : "cheapest",
        },
      });
    }
  }
  selected.stops.forEach((stop, i) =>
    features.push({
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: xy(plan.session.graph.nodes[stop.nodeIndex].site.location),
      },
      properties: {
        kind: "stop",
        stationId: stop.connector.siteId,
        position: i + 1,
        small: false,
      },
    }),
  );
  return { type: "FeatureCollection", features };
}

export const ELECTRIC_COVERAGE_COPY: Record<string, string> = {
  "soc-discretization":
    "Objetivos de batería cada punto porcentual; balance continuo de energía.",
  "max-four-stops": "Se exploran hasta cuatro recargas.",
  "unverified-occupancy": "Disponibilidad y posibles colas sin verificar.",
  "unverified-hours": "Horarios de llegada sin verificar.",
  "frontier-limit": "Se han limitado los estados de búsqueda.",
  "node-transition-limit": "Se han limitado las transiciones por instalación.",
  "transition-limit": "Se ha alcanzado el límite de exploración.",
  "insufficient-tariffs":
    "Faltan tarifas suficientes para comparar todas las opciones.",
};
