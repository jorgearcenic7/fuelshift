import { describe, expect, it } from "vitest";
import {
  acChargeSeconds,
  calibratedDcReferenceKw,
  dcChargeSeconds,
  dcPowerKw,
} from "./index";

const base = {
  capacityKwh: 60,
  fromSoc: 0.1,
  toSoc: 0.8,
  vehicleMaxKw: 200,
  connectorKw: 200,
  referenceKw: 100,
};

describe("curvas AC/DC independientes", () => {
  it("es continua en 80 %, cumple P(1)=τP_ref y admite τ=1", () => {
    for (const tau of [0.01, 0.25, 0.8, 1 - 1e-12, 1]) {
      expect(dcPowerKw(100, 0, tau)).toBe(100);
      expect(dcPowerKw(100, 0.8, tau)).toBe(100);
      expect(dcPowerKw(100, 0.8 + 1e-10, tau)).toBeCloseTo(100, 6);
      expect(dcPowerKw(100, 1, tau)).toBeCloseTo(tau * 100, 10);
    }
  });
  it("calibra inversamente 60 kWh/1800 s sin aplicar dos veces η", () => {
    const referenceKw = calibratedDcReferenceKw(60, 1800);
    expect(referenceKw).toBeCloseTo(93.3333333333);
    expect(dcChargeSeconds({ ...base, referenceKw })).toBeCloseTo(1800, 10);
    for (const capacityKwh of [1, 40, 100])
      for (const seconds of [60, 1200, 3600])
        expect(
          dcChargeSeconds({
            ...base,
            capacityKwh,
            referenceKw: calibratedDcReferenceKw(capacityKwh, seconds),
            vehicleMaxKw: 100000,
            connectorKw: 100000,
          }),
        ).toBeCloseTo(seconds, 9);
  });
  it("integra meseta, cruce con límites y rampa frente a cuadratura independiente", () => {
    for (const tau of [0.01, 0.25, 0.9, 1])
      for (const cap of [5, 25, 50, 90, 150]) {
        const input = { ...base, fromSoc: 0, toSoc: 1, vehicleMaxKw: cap, tau };
        let sum = 0;
        const steps = 200000;
        for (let i = 0; i < steps; i++) {
          const s = (i + 0.5) / steps;
          const factor = s <= 0.8 ? 1 : 1 - ((1 - tau) * (s - 0.8)) / 0.2;
          sum += 1 / Math.min(100 * factor, cap, 200);
        }
        const expected = (((3600 * 60) / 0.9) * sum) / steps;
        expect(dcChargeSeconds(input) / expected).toBeCloseTo(1, 6);
      }
  });
  it("incluye SOC 0/1, intervalo vacío, límites completos y pendiente nula", () => {
    expect(dcChargeSeconds({ ...base, fromSoc: 0, toSoc: 1, tau: 1 })).toBe(
      2400,
    );
    expect(dcChargeSeconds({ ...base, fromSoc: 0.9, toSoc: 0.9 })).toBe(0);
    expect(
      dcChargeSeconds({ ...base, fromSoc: 0, toSoc: 1, connectorKw: 10 }),
    ).toBe(24000);
    expect(dcChargeSeconds({ ...base, fromSoc: 0.8, toSoc: 1 })).toBeCloseTo(
      ((((3600 * 60) / 0.9) * 0.2) / 75) * Math.log(4),
    );
    expect(
      dcChargeSeconds({ ...base, fromSoc: 0, toSoc: 1, tau: 1 - 1e-14 }),
    ).toBeCloseTo(2400, 8);
    expect(
      Number.isFinite(
        dcChargeSeconds({ ...base, toSoc: 1, tau: Number.MIN_VALUE }),
      ),
    ).toBe(true);
  });
  it("es monótona con energía y respeta límites de vehículo y conector", () => {
    let previous = 0;
    for (let i = 1; i <= 100; i++) {
      const seconds = dcChargeSeconds({ ...base, fromSoc: 0, toSoc: i / 100 });
      expect(seconds).toBeGreaterThan(previous);
      previous = seconds;
    }
    for (const connectorKw of [10, 40, 100]) {
      const a = dcChargeSeconds({ ...base, connectorKw });
      expect(a).toBeGreaterThanOrEqual(dcChargeSeconds(base));
      expect(dcChargeSeconds({ ...base, vehicleMaxKw: connectorKw })).toBe(a);
    }
  });
  it("la integral es aditiva al dividir una sesión en meseta, cruce o rampa", () => {
    for (const tau of [0.25, 1])
      for (const connectorKw of [10, 50, 100, 150])
        for (const split of [0.2, 0.8, 0.9, 0.96]) {
          const input = { ...base, toSoc: 1, connectorKw, tau };
          const parts =
            dcChargeSeconds({ ...input, toSoc: split }) +
            dcChargeSeconds({ ...input, fromSoc: split });
          expect(parts).toBeCloseTo(dcChargeSeconds(input), 9);
          expect(dcChargeSeconds({ ...input, fromSoc: split })).toBeLessThan(
            dcChargeSeconds(input),
          );
        }
  });
  it("AC constante no depende de τ ni de un tiempo 10–80 DC", () => {
    expect(
      acChargeSeconds({
        ...base,
        fromSoc: 0,
        toSoc: 1,
        vehicleMaxKw: 11,
        connectorKw: 22,
      }),
    ).toBeCloseTo((60 / 0.9 / 11) * 3600);
    expect(acChargeSeconds({ ...base, fromSoc: 0.3, toSoc: 0.3 })).toBe(0);
  });
  it.each([NaN, Infinity, -1, 0])("rechaza magnitudes inválidas %s", (bad) => {
    for (const field of [
      "capacityKwh",
      "vehicleMaxKw",
      "connectorKw",
      "referenceKw",
    ] as const)
      expect(() => dcChargeSeconds({ ...base, [field]: bad })).toThrow();
    expect(() => calibratedDcReferenceKw(60, bad)).toThrow();
    expect(() => calibratedDcReferenceKw(bad, 1800)).toThrow();
    expect(() => dcPowerKw(bad, 0.5)).toThrow();
    expect(() => dcChargeSeconds({ ...base, tau: bad })).toThrow();
  });
  it("rechaza intervalos, τ y resultados que no puede representar", () => {
    for (const interval of [
      { fromSoc: -0.1 },
      { toSoc: 1.1 },
      { fromSoc: 0.9 },
      { toSoc: NaN },
    ]) {
      expect(() => dcChargeSeconds({ ...base, ...interval })).toThrow();
      expect(() => acChargeSeconds({ ...base, ...interval })).toThrow();
    }
    expect(() => dcChargeSeconds({ ...base, tau: 1.1 })).toThrow();
    expect(() => dcPowerKw(100, 1.1)).toThrow();
    expect(() => calibratedDcReferenceKw(Number.MAX_VALUE, 1)).toThrow();
    expect(() =>
      dcChargeSeconds({
        ...base,
        capacityKwh: Number.MIN_VALUE,
        connectorKw: Number.MAX_VALUE,
        vehicleMaxKw: Number.MAX_VALUE,
        referenceKw: Number.MAX_VALUE,
      }),
    ).toThrow();
    expect(() =>
      acChargeSeconds({
        ...base,
        capacityKwh: Number.MIN_VALUE,
        connectorKw: Number.MAX_VALUE,
        vehicleMaxKw: Number.MAX_VALUE,
      }),
    ).toThrow();
  });
});
