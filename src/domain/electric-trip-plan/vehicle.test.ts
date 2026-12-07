import { describe, expect, it } from "vitest";
import {
  assertElectricConditions,
  assertElectricVehicle,
  availableRangeKm,
  createElectricVehicle,
  energyForDistanceKwh,
  travelEnergy,
} from "./index";
import { vehicle } from "./test-fixtures";

describe("vehículo y batería útil", () => {
  it("aplica unidades de batería, autonomía y reserva sin pérdidas de recarga", () => {
    const v = vehicle();
    expect(v.taperAtFull).toBe(0.25);
    expect(energyForDistanceKwh(v, 100)).toBe(20);
    expect(availableRangeKm(v, 0.8)).toBeCloseTo(210);
    expect(travelEnergy(v, 0.8, 200)).toEqual({
      feasible: true,
      consumedKwh: 40,
      remainingKwh: 8,
      arrivalStateOfCharge: 8 / 60,
    });
    expect(travelEnergy(v, 0.8, 250)).toEqual({
      feasible: false,
      consumedKwh: 50,
      missingKwh: 8,
    });
    expect(availableRangeKm(v, 0.05)).toBe(0);
  });
  it("admite SOC 0/1 y reserva completa sin energía ficticia", () => {
    const v = vehicle({ reserveStateOfCharge: 0 });
    expect(travelEnergy(v, 0, 0)).toMatchObject({
      feasible: true,
      remainingKwh: 0,
    });
    expect(availableRangeKm(v, 1)).toBe(300);
    expect(availableRangeKm(vehicle({ reserveStateOfCharge: 1 }), 1)).toBe(0);
    expect(travelEnergy(vehicle(), 0, 0)).toEqual({
      feasible: false,
      consumedKwh: 0,
      missingKwh: 6,
    });
    expect(() =>
      assertElectricConditions(vehicle(), {
        initialStateOfCharge: 0,
        includeAc: false,
      }),
    ).toThrow();
    expect(() =>
      assertElectricConditions(v, {
        initialStateOfCharge: 0,
        includeAc: false,
      }),
    ).not.toThrow();
  });
  it("la autonomía anunciada respeta la reserva al volver a convertirla en energía", () => {
    for (const usableCapacityKwh of [30, 60, 78.4, 120])
      for (const consumptionKwhPer100Km of [10, 17.3, 25])
        for (const reserveStateOfCharge of [0, 0.1, 0.2])
          for (const soc of [0.4, 0.8, 1]) {
            const v = vehicle({
              usableCapacityKwh,
              consumptionKwhPer100Km,
              reserveStateOfCharge,
            });
            const km = availableRangeKm(v, soc);
            const result = travelEnergy(v, soc, km);
            expect(result.feasible).toBe(true);
            if (result.feasible)
              expect(result.remainingKwh).toBeGreaterThanOrEqual(
                usableCapacityKwh * reserveStateOfCharge,
              );
            expect(travelEnergy(v, soc, km + 0.000001).feasible).toBe(false);
          }
  });
  it.each([NaN, Infinity, -Infinity, 0, -1])(
    "rechaza capacidad/consumo/potencia/tiempo inválidos: %s",
    (bad) => {
      for (const field of [
        "usableCapacityKwh",
        "consumptionKwhPer100Km",
        "dcMaxPowerKw",
        "acMaxPowerKw",
        "chargeSeconds10To80",
      ] as const)
        expect(() => vehicle({ [field]: bad })).toThrow(RangeError);
    },
  );
  it.each([NaN, Infinity, -0.01, 1.01])(
    "rechaza SOC y reserva inválidos: %s",
    (bad) => {
      expect(() => vehicle({ reserveStateOfCharge: bad })).toThrow();
      expect(() => availableRangeKm(vehicle(), bad)).toThrow();
      expect(() =>
        assertElectricConditions(vehicle(), {
          initialStateOfCharge: bad,
          includeAc: false,
        }),
      ).toThrow();
    },
  );
  it("valida τ, conectores, procedencia, corriente y lado de potencia", () => {
    for (const bad of [0, -1, 1.01, NaN, Infinity])
      expect(() => vehicle({ taperAtFull: bad })).toThrow();
    expect(() => vehicle({ chargeTimeSource: "" })).toThrow();
    expect(() =>
      vehicle({ chargeSeconds10To80: null, chargeTimeSource: "Ficha" }),
    ).toThrow();
    expect(() => vehicle({ connectorStandards: [] })).toThrow();
    expect(() => vehicle({ connectorStandards: [""] })).toThrow();
    expect(() => vehicle({ acOnly: true })).toThrow();
    expect(() => vehicle({ acOnly: true, dcMaxPowerKw: null })).toThrow();
    expect(() =>
      vehicle({ powerReferenceSide: "battery-output" as "vehicle-input" }),
    ).toThrow();
    expect(() => vehicle({ acOnly: "yes" as unknown as boolean })).toThrow();
    expect(() =>
      assertElectricConditions(vehicle(), {
        initialStateOfCharge: 0.5,
        includeAc: 1 as unknown as boolean,
      }),
    ).toThrow();
    expect(() => energyForDistanceKwh(vehicle(), -1)).toThrow();
    expect(() => energyForDistanceKwh(vehicle(), Infinity)).toThrow();
    expect(() =>
      vehicle({ usableCapacityKwh: "60 kWh" as unknown as number }),
    ).toThrow();
  });
  it("no inventa potencias ausentes y copia la lista de conectores", () => {
    const v = vehicle({ dcMaxPowerKw: null, acMaxPowerKw: null });
    expect(() => assertElectricVehicle(v)).not.toThrow();
    const standards = ["CCS"];
    const result = createElectricVehicle({
      ...v,
      connectorStandards: standards,
    });
    standards.push("otro");
    expect(result.connectorStandards).toEqual(["CCS"]);
  });
  it("rechaza resultados no finitos por desbordamiento", () => {
    expect(() =>
      energyForDistanceKwh(
        vehicle({ consumptionKwhPer100Km: Number.MAX_VALUE }),
        Number.MAX_VALUE,
      ),
    ).toThrow();
    expect(() =>
      availableRangeKm(
        vehicle({ consumptionKwhPer100Km: Number.MIN_VALUE }),
        1,
      ),
    ).toThrow();
  });
});
