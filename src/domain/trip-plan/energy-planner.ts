import type { Station } from "@/domain/stations";
import {
  createElectricTripPlanner,
  type ElectricPlanRequest,
} from "@/domain/electric-trip-plan/planner";
import { createTripPlanner, type TripPlanRequest } from "./planner";
import type { TripRoutingProvider } from "./orchestration";

/** Puerto único; cada motor conserva sus unidades y el coordinador común. */
export function createEnergyPlanner(provider: TripRoutingProvider) {
  const combustion = createTripPlanner(provider);
  const electric = createElectricTripPlanner(provider);
  return {
    plan(
      request:
        | ({ kind: "combustion" } & TripPlanRequest<Station>)
        | ({ kind: "electric" } & ElectricPlanRequest),
    ) {
      if (request.kind === "electric") {
        combustion.cancel();
        return electric.plan(request);
      }
      electric.cancel();
      return combustion.plan(request);
    },
    cancel() {
      combustion.cancel();
      electric.cancel();
    },
    combustion,
    electric,
  };
}
