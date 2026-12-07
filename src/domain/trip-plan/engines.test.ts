import { describe, expect, it } from "vitest";

import {
  engineAvailability,
  type CombustionPlanInput,
  type ElectricPlanInput,
  type ElectricVehicleInput,
  type PlanInput,
} from "./engines";
import type { TripVehicle } from "./vehicle";

const combustion: CombustionPlanInput = {
  kind: "combustion",
  vehicle: {
    fuel: "diesel_a",
    tankCapacity: 50,
    consumptionPer100Km: 6,
    reserve: 5,
    arrivalReserve: 5,
    refuelSeconds: 300,
    maxStops: null,
  },
  conditions: { initialFuel: 25 },
};

const electric: ElectricPlanInput = {
  kind: "electric",
  vehicle: {
    usableCapacityKwh: 60,
    consumptionKwhPer100Km: 16,
    reserveStateOfCharge: 0.1,
    connectorStandards: ["IEC_62196_T2_COMBO"],
    dcMaxPowerKw: 120,
    acMaxPowerKw: 11,
    acOnly: false,
    chargeSeconds10To80: null,
    taperAtFull: 0.25,
  },
  conditions: { initialStateOfCharge: 0.8, includeAc: false },
};

describe("motores de planificación", () => {
  it("solo ofrece el motor de combustión; el eléctrico no simula resultados", () => {
    expect(engineAvailability("combustion")).toEqual({
      kind: "combustion",
      status: "available",
    });
    expect(engineAvailability("electric")).toEqual({
      kind: "electric",
      status: "unavailable",
      reason: "engine-pending",
    });
  });

  it("cada rama conserva sus unidades y no admite las de la otra", () => {
    const describe = (input: PlanInput) =>
      input.kind === "combustion"
        ? `${input.vehicle.tankCapacity} unidades de ${input.vehicle.fuel}`
        : `${input.vehicle.usableCapacityKwh} kWh`;
    expect(describe(combustion)).toBe("50 unidades de diesel_a");
    expect(describe(electric)).toBe("60 kWh");

    // Comprobaciones de tipos (npm run typecheck): no se mezclan las ramas.
    // @ts-expect-error: un depósito en litros no es una batería en kWh.
    const battery: ElectricVehicleInput = combustion.vehicle;
    // @ts-expect-error: una batería no es un vehículo de combustión.
    const tank: TripVehicle = electric.vehicle;
    const mixed: CombustionPlanInput = {
      ...combustion,
      // @ts-expect-error: el estado de carga no es combustible inicial.
      conditions: electric.conditions,
    };
    expect([battery, tank, mixed]).toHaveLength(3);
  });
});
