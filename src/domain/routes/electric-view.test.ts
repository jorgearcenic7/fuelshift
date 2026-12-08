import { describe, expect, it } from "vitest";
import { planElectricTrip } from "@/domain/electric-trip-plan/planner";
import {
  connector,
  vehicle,
  tariff,
} from "@/domain/electric-trip-plan/test-fixtures";
import { fakeRoad, pointAt } from "@/domain/trip-plan/test-road";
import { batteryProfile, electricPlanToGeoJSON } from "./electric-view";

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
