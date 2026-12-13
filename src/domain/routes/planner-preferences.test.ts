import { describe, expect, it } from "vitest";
import { vehicle as electricVehicle } from "@/domain/electric-trip-plan/test-fixtures";
import {
  validElectricProfile,
  type ElectricProfile,
} from "./planner-preferences";

const profile = (): ElectricProfile => ({
  vehicle: electricVehicle(),
  conditions: { initialStateOfCharge: 0.8, includeAc: false },
  tariffs: [],
});

describe("validación del perfil eléctrico", () => {
  it("acepta un perfil completo", () => {
    expect(validElectricProfile(profile())).toBe(true);
  });
  it("rechaza unidades y porcentajes mal convertidos, reserva superior y AC exclusivo apagado", () => {
    expect(
      validElectricProfile({
        ...profile(),
        conditions: { initialStateOfCharge: 80, includeAc: false },
      }),
    ).toBe(false);
    expect(
      validElectricProfile({
        ...profile(),
        conditions: { initialStateOfCharge: 0, includeAc: false },
      }),
    ).toBe(false);
    expect(
      validElectricProfile({
        ...profile(),
        vehicle: { ...profile().vehicle, acOnly: true, dcMaxPowerKw: null },
      }),
    ).toBe(false);
  });
  it("admite AC exclusivo activado, pero no deduce ese modo de potencia DC ausente", () => {
    const ac = profile();
    ac.vehicle = {
      ...ac.vehicle,
      acOnly: true,
      dcMaxPowerKw: null,
      chargeSeconds10To80: null,
      chargeTimeSource: null,
    };
    ac.conditions.includeAc = true;
    expect(validElectricProfile(ac)).toBe(true);
    const noDc = profile();
    noDc.vehicle.dcMaxPowerKw = null;
    expect(validElectricProfile(noDc)).toBe(true);
    expect(noDc.conditions.includeAc).toBe(false);
  });
  it("rechaza tarifas corruptas y no interpreta lo desconocido como cero", () => {
    const electric = profile();
    electric.tariffs = [
      {
        id: "local",
        scope: { kind: "general" },
        source: "Contrato propio",
        currency: "EUR",
        energyUnit: "kWh",
        pricePerKwh: null,
        sessionFeeEuros: null,
        taxes: "unknown",
        otherCharges: "unknown",
        restrictions: "none",
      },
    ];
    expect(validElectricProfile(electric)).toBe(true);
    expect(electric.tariffs[0].pricePerKwh).toBeNull();
    electric.tariffs[0].pricePerKwh = -1;
    expect(validElectricProfile(electric)).toBe(false);
  });
  it("rechaza registros sin forma de perfil sin lanzar", () => {
    for (const value of [null, {}, { vehicle: {} }, "texto"])
      expect(validElectricProfile(value as unknown as ElectricProfile)).toBe(
        false,
      );
  });
});
