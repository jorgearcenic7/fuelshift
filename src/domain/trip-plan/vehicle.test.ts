import { describe, expect, it } from "vitest";

import {
  resolveInitialFuel,
  validateTripConditions,
  validateTripVehicle,
  type TripVehicle,
} from "./vehicle";

const vehicle: TripVehicle = {
  fuel: "diesel_a",
  tankCapacity: 50,
  consumptionPer100Km: 6,
  reserve: 5,
  arrivalReserve: 8,
  refuelSeconds: 300,
  maxStops: null,
};

describe("validateTripVehicle", () => {
  it("valida el caudal del surtidor si se indica (ADR 0016)", () => {
    for (const rate of [null, undefined, 1, 35, 200]) {
      expect(
        validateTripVehicle({ ...vehicle, refuelUnitsPerMinute: rate }),
      ).toEqual([]);
    }
    for (const rate of [0, 201, Number.NaN]) {
      expect(
        validateTripVehicle({ ...vehicle, refuelUnitsPerMinute: rate }).map(
          (issue) => issue.field,
        ),
      ).toEqual(["refuelUnitsPerMinute"]);
    }
  });

  it("acepta un vehículo coherente", () => {
    expect(validateTripVehicle(vehicle)).toEqual([]);
    expect(validateTripVehicle({ ...vehicle, maxStops: 3 })).toEqual([]);
  });

  it("señala valores no finitos, fuera de rango y no enteros", () => {
    expect(
      validateTripVehicle({
        ...vehicle,
        tankCapacity: Number.NaN,
        consumptionPer100Km: 90,
        maxStops: 1.5,
      }),
    ).toEqual([
      { field: "tankCapacity", issue: "not-finite" },
      { field: "consumptionPer100Km", issue: "out-of-range" },
      { field: "maxStops", issue: "not-integer" },
    ]);
    expect(
      validateTripVehicle({ ...vehicle, fuel: "adblue" as never }),
    ).toEqual([{ field: "fuel", issue: "unsupported-fuel" }]);
  });

  it("comprueba las relaciones entre depósito y reservas", () => {
    expect(
      validateTripVehicle({
        ...vehicle,
        tankCapacity: 10,
        reserve: 10,
        arrivalReserve: 10,
      }),
    ).toEqual([{ field: "reserve", issue: "relation" }]);
    expect(validateTripVehicle({ ...vehicle, arrivalReserve: 3 })).toEqual([
      { field: "arrivalReserve", issue: "relation" },
    ]);
    expect(validateTripVehicle({ ...vehicle, arrivalReserve: 60 })).toEqual([
      { field: "arrivalReserve", issue: "relation" },
    ]);
  });
});

describe("validateTripConditions", () => {
  it("acepta combustible inicial dentro del depósito, también por debajo de la reserva", () => {
    expect(validateTripConditions({ initialFuel: 2 }, vehicle)).toEqual([]);
    expect(validateTripConditions({ initialFuel: 60 }, vehicle)).toEqual([
      { field: "initialFuel", issue: "out-of-range" },
    ]);
    expect(validateTripConditions({ initialFuel: Infinity }, vehicle)).toEqual([
      { field: "initialFuel", issue: "not-finite" },
    ]);
  });
});

describe("resolveInitialFuel", () => {
  it("convierte cantidad, porcentaje y fracción del depósito", () => {
    expect(resolveInitialFuel({ kind: "amount", value: 20 }, 50)).toBe(20);
    expect(resolveInitialFuel({ kind: "percent", value: 25 }, 60)).toBe(15);
    expect(
      resolveInitialFuel(
        { kind: "fraction", numerator: 3, denominator: 4 },
        40,
      ),
    ).toBe(30);
  });

  it("rechaza valores fuera del depósito o mal formados", () => {
    expect(resolveInitialFuel({ kind: "percent", value: 120 }, 50)).toBeNull();
    expect(resolveInitialFuel({ kind: "amount", value: -1 }, 50)).toBeNull();
    expect(
      resolveInitialFuel(
        { kind: "fraction", numerator: 1, denominator: 0 },
        50,
      ),
    ).toBeNull();
    expect(
      resolveInitialFuel(
        { kind: "fraction", numerator: 0.5, denominator: 2 },
        50,
      ),
    ).toBeNull();
    expect(resolveInitialFuel({ kind: "amount", value: 10 }, 0)).toBeNull();
  });
});
