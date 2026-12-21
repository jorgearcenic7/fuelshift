import { describe, expect, it } from "vitest";
import { planElectricTrip } from "@/domain/electric-trip-plan/planner";
import { selectElectricStrategies } from "@/domain/electric-trip-plan/optimizer";
import {
  connector,
  vehicle,
  tariff,
} from "@/domain/electric-trip-plan/test-fixtures";
import { energyForDistanceKwh } from "@/domain/electric-trip-plan/vehicle";
import { fakeRoad, pointAt } from "@/domain/trip-plan/test-road";
import {
  batteryProfile,
  describeEconomicChoice,
  describeElectricFailure,
  describeElectricValidation,
  electricEnergyCost,
  electricPlanToGeoJSON,
  electricStopDistances,
  electricStopLocations,
  electricTimeBreakdown,
  type ElectricValidationAttempt,
} from "./electric-view";

export async function electricViewFixture(withTariff = false, direct = false) {
  const result = await planElectricTrip(
    fakeRoad(90, { withRouteThrough: true }).provider,
    {
      origin: pointAt(0),
      destination: pointAt(90),
      sites: [
        { id: "S1", location: pointAt(10, 0.5), connectors: [connector()] },
      ],
      vehicle: vehicle({ usableCapacityKwh: 20, chargeSeconds10To80: 600 }),
      conditions: { initialStateOfCharge: direct ? 1 : 0.3, includeAc: false },
      tariffs: withTariff ? [tariff()] : [],
      generation: "fixture-generation",
      retrievedAt: "2026-12-07T10:00:00Z",
    },
  );
  if (!("plan" in result) || !result.plan.strategies.fastest)
    throw new Error(JSON.stringify(result));
  return { plan: result.plan, selected: result.plan.strategies.fastest };
}

describe("presentación eléctrica sin reinterpretar litros", () => {
  it("proyecta llegada y salida en porcentaje y conserva distancias y reserva", async () => {
    const { plan, selected } = await electricViewFixture();
    const profile = batteryProfile(plan, selected);
    expect(profile.map((p) => p.event)).toEqual([
      "origin",
      "arrival",
      "departure",
      "destination",
    ]);
    expect(profile[0].fuel).toBe(30);
    expect(profile[1].distanceMeters).toBe(profile[2].distanceMeters);
    expect(profile[2].fuel).toBeGreaterThan(profile[1].fuel);
    expect(profile.at(-1)?.distanceMeters).toBe(selected.distanceMeters);
    expect(profile.at(-1)?.fuel).toBe(selected.finalSoc * 100);
    expect(
      profile.every((p) => p.fuel >= 10 && p.fuel <= 100 && p.rangeMeters >= 0),
    ).toBe(true);
  });
  it("usa ruta base sin inventar trazado por la recarga y numera identidad propia", async () => {
    const { plan, selected } = await electricViewFixture();
    const collection = electricPlanToGeoJSON(plan, selected);
    expect(collection.features[0]).toMatchObject({
      properties: { kind: "route", confirmed: false },
      geometry: {
        coordinates: plan.session.route.geometry.map((p) => [
          p.longitude,
          p.latitude,
        ]),
      },
    });
    expect(collection.features.at(-1)).toMatchObject({
      properties: { kind: "stop", stationId: "S1", position: 1, small: false },
    });
    expect(plan.strategies.economic).toBeNull();
    expect(selected.purchasedCostEuros).toBeNull();
  });
  it("viaje directo mantiene batería consumida, compra cero y geometría confirmada", async () => {
    const { plan, selected } = await electricViewFixture(false, true);
    expect(selected.stops).toHaveLength(0);
    expect(selected.initialEnergyUsedKwh).toBeGreaterThan(0);
    expect(batteryProfile(plan, selected)).toHaveLength(2);
    expect(
      electricPlanToGeoJSON(plan, selected).features[0].properties,
    ).toMatchObject({ confirmed: true });
  });
});

describe("mensajes ligados al estado real de cada alternativa", () => {
  it("reconoce el mismo coste aunque los desempates elijan claves distintas", async () => {
    const { plan, selected } = await electricViewFixture(true);
    const moreStops = {
      ...selected,
      key: "a-minimo",
      purchasedCostEuros: 30,
      stops: [...selected.stops, ...selected.stops],
    };
    const fewerStops = {
      ...selected,
      key: "b-economica",
      purchasedCostEuros: 30,
    };
    const strategies = selectElectricStrategies([moreStops, fewerStops], true);
    expect(strategies.cheapest?.key).toBe("a-minimo");
    expect(strategies.economic?.key).toBe("b-economica");
    const note = describeEconomicChoice({
      ...plan,
      strategies,
      cheapest: strategies.cheapest,
    });
    expect(note).toContain("Ambas opciones cuestan lo mismo");
    expect(note).not.toContain("€ menos");
    expect(note).toContain("2 recargas");
  });
  const attempt = (
    patch: Partial<ElectricValidationAttempt>,
  ): ElectricValidationAttempt => ({
    key: "A",
    strategy: "fastest",
    status: "validated",
    ...patch,
  });

  it("solo anuncia la confirmación sobre la alternativa confirmada", async () => {
    const { selected } = await electricViewFixture();
    const confirmed = {
      ...selected,
      key: "A",
      validation: "validated" as const,
    };
    const estimated = {
      ...selected,
      key: "B",
      validation: "estimated" as const,
    };
    expect(
      describeElectricValidation(attempt({}), confirmed, "fastest"),
    ).toContain("Ruta real confirmada");
    // Regresión: al pasar a otra estrategia con otra alternativa estimada.
    expect(
      describeElectricValidation(attempt({}), estimated, "economic"),
    ).toBeNull();
    // Ni siquiera con la misma clave si su estado no lo acredita.
    expect(
      describeElectricValidation(
        attempt({}),
        { ...estimated, key: "A" },
        "fastest",
      ),
    ).toBeNull();
    // La misma alternativa compartida por otra estrategia sí está confirmada.
    expect(
      describeElectricValidation(attempt({}), confirmed, "balanced"),
    ).toContain("Ruta real confirmada");
    // Otra clave con el mismo trazado confirmado (otro objetivo de carga en
    // las mismas estaciones): su estado real es confirmada y se dice.
    expect(
      describeElectricValidation(
        attempt({}),
        { ...confirmed, key: "A-otra-carga" },
        "economic",
      ),
    ).toContain("Ruta real confirmada");
    expect(describeElectricValidation(null, confirmed, "fastest")).toBeNull();
  });

  it("mantiene los demás resultados en su estrategia y diferencia los límites", async () => {
    const { selected } = await electricViewFixture();
    const other = { ...selected, key: "B" };
    const describe = (
      patch: Partial<ElectricValidationAttempt>,
      strategy = "fastest" as const,
    ) => describeElectricValidation(attempt(patch), other, strategy);
    expect(describe({ status: "invalidated" })).toContain("recalculado");
    expect(
      describeElectricValidation(
        attempt({ status: "invalidated" }),
        other,
        "economic",
      ),
    ).toBeNull();
    expect(
      describe({ status: "budget-exhausted", reason: "validations" }),
    ).toContain("Ya has usado las confirmaciones");
    expect(
      describe({ status: "budget-exhausted", reason: "credits" }),
    ).toContain("consultas suficientes");
    expect(
      describe({ status: "not-evaluated", reason: "inputs-changed" }),
    ).toContain("cambiaron");
    expect(describe({ status: "not-evaluated", reason: "x" })).toContain(
      "Sigue siendo una estimación",
    );
    expect(describe({ status: "error", errorKind: "rate-limited" })).toContain(
      "Límite temporal de búsquedas",
    );
    expect(
      describe({ status: "error", errorKind: "quota-exceeded" }),
    ).toContain("Cuota diaria agotada");
    expect(describe({ status: "error", errorKind: "timeout" })).toContain(
      "Se mantiene la estimación",
    );
    expect(describe({ status: "error", errorKind: "aborted" })).toBeNull();
  });

  it("titula el fallo del cálculo según el límite alcanzado", () => {
    expect(describeElectricFailure("quota-exceeded", "x").title).toBe(
      "Cuota diaria agotada",
    );
    expect(describeElectricFailure("rate-limited", "x").title).toBe(
      "Límite temporal de búsquedas",
    );
    expect(describeElectricFailure("plan-budget", "x").title).toBe(
      "Límite de consultas del cálculo",
    );
    // Otros fallos conservan su propio mensaje; sin tipo, también.
    expect(describeElectricFailure("invalid-request", "HTTP 503")).toEqual({
      title: "No se pudo calcular",
      message: "HTTP 503",
    });
    expect(describeElectricFailure(undefined, "HTTP 503").message).toBe(
      "HTTP 503",
    );
  });

  it("explica el margen económico y muestra el mínimo estricto si es otra opción", async () => {
    const { plan } = await electricViewFixture(true);
    const economic = {
      ...plan.strategies.fastest!,
      key: "rapida",
      durationSeconds: 6 * 3600 + 27 * 60,
      purchasedCostEuros: 30.38,
    };
    const cheapest = {
      ...economic,
      key: "estricta",
      durationSeconds: 7 * 3600 + 8 * 60,
      stops: Array(4).fill(economic.stops[0]),
      purchasedCostEuros: 30.37,
    };
    const note = describeEconomicChoice({
      ...plan,
      strategies: { ...plan.strategies, economic },
      cheapest,
    })!;
    expect(note).toContain("0,50");
    expect(note).toMatch(/30,37\s€/);
    expect(note).toMatch(/0,01\s€ menos/);
    expect(note).toContain("4 recargas");
    expect(note).toContain("7 h 08 min");
    expect(
      describeEconomicChoice({
        ...plan,
        strategies: { ...plan.strategies, economic: cheapest },
        cheapest,
      }),
    ).toContain("Es también la más barata");
    // Regresión de las capturas: una diferencia inferior a medio céntimo no
    // se presenta como «0,00 € menos».
    const tiny = describeEconomicChoice({
      ...plan,
      strategies: {
        ...plan.strategies,
        economic: { ...economic, purchasedCostEuros: 30.7412 },
      },
      cheapest: { ...cheapest, purchasedCostEuros: 30.7398 },
    })!;
    expect(tiny).toMatch(/menos de 0,01\s€ menos/);
    expect(tiny).not.toMatch(/0,00\s€/);
    expect(
      describeEconomicChoice({
        ...plan,
        strategies: { ...plan.strategies, economic: null },
        cheapest: null,
      }),
    ).toBeNull();
  });
});

describe("tiempos y coste completo del viaje eléctrico", () => {
  it("separa conducción, desvío y recarga sin perder segundos", async () => {
    const { plan, selected } = await electricViewFixture();
    const times = electricTimeBreakdown(plan, selected);
    expect(times.drivingSeconds + times.chargingSeconds).toBeCloseTo(
      selected.durationSeconds,
      6,
    );
    expect(times.chargingSeconds).toBeCloseTo(
      times.activeChargingSeconds + times.operationalSeconds,
      6,
    );
    expect(times.operationalSeconds).toBe(180 * selected.stops.length);
    expect(times.directSeconds).toBe(plan.session.route.leg.durationSeconds);
    expect(times.extraDrivingSeconds).toBeGreaterThanOrEqual(0);
    expect(times.extraDistanceMeters).toBeCloseTo(
      Math.max(
        0,
        selected.distanceMeters - plan.session.route.leg.distanceMeters,
      ),
      6,
    );
    // 90 km: ningún descanso recomendado (ADR 0016).
    expect(times.rests).toEqual([]);
    expect(times.restSeconds).toBe(0);
  });

  it("sitúa cada parada en su estación y a su distancia", async () => {
    const { plan, selected } = await electricViewFixture();
    expect(electricStopLocations(plan, selected)).toEqual([pointAt(10, 0.5)]);
    expect(electricStopDistances(selected)).toEqual([
      selected.legs[0].distanceMeters,
    ]);
  });

  it("valora todo el consumo al coste medio por kWh almacenado de las recargas", async () => {
    const { plan, selected } = await electricViewFixture(true);
    const cost = electricEnergyCost(plan, selected);
    const legs = selected.legs.reduce(
      (total, leg) =>
        total +
        energyForDistanceKwh(
          plan.session.input.vehicle,
          leg.distanceMeters / 1000,
        ),
      0,
    );
    // El balance de batería reproduce el consumo de los tramos.
    expect(cost.balance.consumed).toBeCloseTo(legs, 6);
    expect(cost).toMatchObject({
      kind: "known",
      basis: "average-purchase-price",
    });
    if (cost.kind !== "known" || selected.purchasedCostEuros === null)
      throw new Error("sin valorar");
    const stored = selected.stops.reduce(
      (total, stop) => total + stop.session.storedKwh,
      0,
    );
    expect(cost.unitPrice).toBeCloseTo(selected.purchasedCostEuros / stored, 9);
    expect(cost.euros).toBeCloseTo(cost.balance.consumed * cost.unitPrice!, 9);
  });

  it("no valora recargas sin tarifa ni un viaje sin recargas", async () => {
    const unpriced = await electricViewFixture();
    expect(electricEnergyCost(unpriced.plan, unpriced.selected)).toMatchObject({
      kind: "unknown",
      reason: "unpriced-purchases",
    });
    const direct = await electricViewFixture(true, true);
    expect(direct.selected.stops).toHaveLength(0);
    expect(electricEnergyCost(direct.plan, direct.selected)).toMatchObject({
      kind: "unknown",
      reason: "no-purchases",
    });
  });
});
