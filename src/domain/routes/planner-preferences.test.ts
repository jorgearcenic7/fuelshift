import { describe, expect, it } from "vitest";
import { vehicle as electricVehicle } from "@/domain/electric-trip-plan/test-fixtures";
import {
  DEFAULT_PLANNER_PREFERENCES,
  parsePlannerPreferences,
  serializePlannerPreferences,
  validElectricProfile,
  type ElectricProfile,
} from "./planner-preferences";
import { DEFAULT_ROUTE_VEHICLE, serializeVehicle } from "./vehicle";

const profile = (): ElectricProfile => ({
  vehicle: electricVehicle(),
  conditions: { initialStateOfCharge: 0.8, includeAc: false },
  tariffs: [],
});

describe("preferencias del planificador único", () => {
  it("migra combustión antigua sin inventar un perfil eléctrico", () => {
    const combustion = {
      ...DEFAULT_ROUTE_VEHICLE,
      tankCapacity: 62,
      consumptionPer100Km: 7.3,
    };
    expect(parsePlannerPreferences(null, serializeVehicle(combustion))).toEqual(
      { kind: "combustion", combustion, electric: null },
    );
  });
  it("conserva ambos perfiles y no persiste coordenadas", () => {
    const preferences = {
      ...DEFAULT_PLANNER_PREFERENCES,
      kind: "electric" as const,
      electric: profile(),
    };
    const raw = serializePlannerPreferences(preferences);
    expect(parsePlannerPreferences(raw)).toEqual(preferences);
    expect(raw).not.toContain("latitude");
    expect(
      parsePlannerPreferences(
        serializePlannerPreferences({ ...preferences, kind: "combustion" }),
      ).electric,
    ).toEqual(preferences.electric);
  });
  it.each([
    null,
    "null",
    "{}",
    "invalid",
    '{"version":99}',
    '{"version":1,"kind":"electric","electric":{}}',
  ])("ignora datos corruptos sin perder combustión heredada: %s", (raw) => {
    const combustion = { ...DEFAULT_ROUTE_VEHICLE, initialPercent: 75 };
    expect(
      parsePlannerPreferences(raw, serializeVehicle(combustion)).combustion,
    ).toEqual(combustion);
  });
  it("conserva cada perfil aunque el otro resulte inválido", () => {
    const combustion = { ...DEFAULT_ROUTE_VEHICLE, tankCapacity: 55 };
    const valid = JSON.parse(
      serializePlannerPreferences({
        kind: "electric",
        combustion,
        electric: profile(),
      }),
    );
    const brokenElectric = parsePlannerPreferences(
      JSON.stringify({
        ...valid,
        electric: {
          ...valid.electric,
          conditions: { initialStateOfCharge: 80 },
        },
      }),
    );
    expect(brokenElectric).toEqual({
      kind: "electric",
      combustion,
      electric: null,
    });
    const brokenCombustion = parsePlannerPreferences(
      JSON.stringify({
        ...valid,
        combustion: { ...valid.combustion, tankCapacity: -1 },
      }),
      serializeVehicle({ ...DEFAULT_ROUTE_VEHICLE, tankCapacity: 48 }),
    );
    expect(brokenCombustion.combustion.tankCapacity).toBe(48);
    expect(brokenCombustion.electric).toEqual(profile());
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
    expect(
      parsePlannerPreferences(
        serializePlannerPreferences({
          ...DEFAULT_PLANNER_PREFERENCES,
          electric: noDc,
        }),
      ).electric?.conditions.includeAc,
    ).toBe(false);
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
    const parsed = parsePlannerPreferences(
      serializePlannerPreferences({ ...DEFAULT_PLANNER_PREFERENCES, electric }),
    );
    expect(parsed.electric?.tariffs[0].pricePerKwh).toBeNull();
    electric.tariffs[0].pricePerKwh = -1;
    expect(validElectricProfile(electric)).toBe(false);
    expect(() =>
      serializePlannerPreferences({ ...DEFAULT_PLANNER_PREFERENCES, electric }),
    ).toThrow();
  });
});
