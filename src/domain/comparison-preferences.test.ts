import { describe, expect, it } from "vitest";
import { vehicle } from "./electric-trip-plan/test-fixtures";
import { calculateEnergyComparison, EXAMPLE_INPUTS } from "./energy-comparison";
import { DEFAULT_ROUTE_VEHICLE } from "./routes/vehicle";
import {
  acceptsComparisonValue,
  comparisonConsumption,
  comparisonNumber,
  DEFAULT_COMPARISON,
  getScenarioPrice,
  parseComparisonPreferences,
} from "./comparison-preferences";

describe("escenarios y preferencias del comparador", () => {
  const tariffs = { homePrice: "0,20", publicPrice: "0.60", homeShare: "75" };

  it("pondera los precios por energía y reutiliza el cálculo existente", () => {
    const { price, invalid } = getScenarioPrice("mixed", tariffs);
    expect(invalid).toEqual([]);
    expect(price).toBeCloseTo(0.3);
    const result = calculateEnergyComparison({
      ...EXAMPLE_INPUTS,
      electricPrice: price,
    });
    expect(result?.electric.annualEuros).toBeCloseTo(612);
    expect(result?.electric.periodEuros).toBeCloseTo(3060);
    expect(
      getScenarioPrice("mixed", { ...tariffs, homeShare: "0" }).price,
    ).toBeCloseTo(0.6);
    expect(
      getScenarioPrice("mixed", { ...tariffs, homeShare: "100" }).price,
    ).toBeCloseTo(0.2);
  });

  it("pide únicamente los precios necesarios y no confunde vacío con gratis", () => {
    expect(
      getScenarioPrice("home", { ...tariffs, publicPrice: "" }).price,
    ).toBe(0.2);
    expect(
      getScenarioPrice("public", { ...tariffs, homePrice: "" }).price,
    ).toBe(0.6);
    expect(getScenarioPrice("single", tariffs).invalid).toEqual([]);
    expect(
      getScenarioPrice("home", { ...tariffs, homePrice: "" }).invalid,
    ).toEqual(["homePrice"]);
    expect(getScenarioPrice("home", { ...tariffs, homePrice: "0" }).price).toBe(
      0,
    );
    expect(
      getScenarioPrice("mixed", { ...tariffs, homeShare: "101" }).price,
    ).toBeNaN();
    expect(
      getScenarioPrice("mixed", { ...tariffs, homeShare: "0", homePrice: "" })
        .price,
    ).toBe(0.6);
    expect(
      getScenarioPrice("mixed", {
        ...tariffs,
        homeShare: "100",
        publicPrice: "",
      }).price,
    ).toBe(0.2);
    expect(
      getScenarioPrice("mixed", {
        homeShare: "0.02",
        homePrice: "5",
        publicPrice: "5",
      }).price,
    ).toBe(5);
    expect(comparisonNumber(".25")).toBe(0.25);
    expect(comparisonNumber("1e2")).toBeNaN();
    expect(acceptsComparisonValue("years", "2.5")).toBe(false);
  });

  it("hidrata solo preferencias permitidas y preserva versiones posteriores", () => {
    expect(parseComparisonPreferences(null)).toBe(DEFAULT_COMPARISON);
    expect(parseComparisonPreferences("{")).toBe(DEFAULT_COMPARISON);
    expect(parseComparisonPreferences("[]")).toBe(DEFAULT_COMPARISON);
    expect(
      parseComparisonPreferences(JSON.stringify({ version: 2 })),
    ).toBeNull();
    expect(
      parseComparisonPreferences(
        JSON.stringify({
          version: 1,
          advanced: true,
          mode: "mixed",
          edits: { ...tariffs, gasolinePrice: "0", bogus: "0.2" },
        }),
      ),
    ).toEqual({ version: 1, advanced: true, mode: "mixed", edits: tariffs });
  });

  it("copia solo el consumo de vehículos comparables, sin reinterpretar otros combustibles", () => {
    const combustion = { id: "c", kind: "combustion", name: "Coche" } as const;
    expect(
      comparisonConsumption({
        ...combustion,
        combustion: DEFAULT_ROUTE_VEHICLE,
      }),
    ).toEqual({
      field: "gasolineConsumption",
      value: DEFAULT_ROUTE_VEHICLE.consumptionPer100Km,
    });
    expect(
      comparisonConsumption({
        ...combustion,
        combustion: {
          ...DEFAULT_ROUTE_VEHICLE,
          fuel: "diesel_a",
          consumptionPer100Km: 5.8,
        },
      }),
    ).toEqual({ field: "dieselConsumption", value: 5.8 });
    expect(
      comparisonConsumption({
        ...combustion,
        combustion: {
          ...DEFAULT_ROUTE_VEHICLE,
          fuel: "liquefied_petroleum_gas",
        },
      }),
    ).toBeNull();
    expect(
      comparisonConsumption({
        id: "e",
        kind: "electric",
        name: "Eléctrico",
        electric: {
          vehicle: vehicle({ consumptionKwhPer100Km: 19 }),
          conditions: { initialStateOfCharge: 0.8, includeAc: false },
          tariffs: [],
        },
      }),
    ).toEqual({ field: "electricConsumption", value: 19 });
  });
});
