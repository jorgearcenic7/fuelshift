import { describe, expect, it } from "vitest";

import { describeInfeasibility } from "@/domain/routes/trip-view";
import type { Station } from "@/domain/stations";
import { closedOnArrival, stopArrivals } from "./opening";
import { planTrip } from "./planner";
import { fakeRoad, roadStation } from "./test-road";

const DAY = "L-D: 06:00-22:00";
const at = (text: string) => Date.parse(`${text}+01:00`);
const withHours = (station: Station, hours: string | null): Station => ({
  ...station,
  opening_hours: hours,
});

async function plan(list: Station[], departAt: number | null, fuel = 15) {
  const road = fakeRoad(600);
  const result = await planTrip(road.provider, {
    stations: road.register(list),
    origin: road.origin,
    destination: road.destination,
    vehicle: {
      fuel: "diesel_a",
      tankCapacity: 50,
      consumptionPer100Km: 6,
      reserve: 5,
      arrivalReserve: 5,
      refuelSeconds: 240,
      maxStops: null,
      minPurchase: 10,
    },
    conditions: { initialFuel: fuel },
    pricesRetrievedAt: "2027-01-01T08:00:00Z",
    now: at("2027-01-01T12:00:00"),
    departAt,
  });
  return { road, result };
}

/** La barata cierra de noche; la cara abre siempre. */
const pair = () =>
  [60, 90, 120, 300, 400, 500].flatMap((km) => [
    withHours(roadStation(`dia-${km}`, km, 1.2), DAY),
    withHours(roadStation(`siempre-${km}`, km + 1, 1.5), "L-D: 24H"),
  ]);

describe("closedOnArrival", () => {
  const station = withHours(roadStation("A", 10, 1.4), DAY);
  it("cuenta la hora de llegada, no la de salida", () => {
    // Abierta al salir a las 21:00, cerrada al llegar a las 23:00.
    expect(closedOnArrival(station, at("2027-01-01T21:00:00"), 7200)).toBe(
      true,
    );
    // Cerrada al salir a las 5:00, abierta al llegar a las 7:00.
    expect(closedOnArrival(station, at("2027-01-01T05:00:00"), 7200)).toBe(
      false,
    );
  });
  it("descarta la que está a punto de cerrar", () => {
    expect(closedOnArrival(station, at("2027-01-01T21:50:00"), 0)).toBe(true);
    expect(closedOnArrival(station, at("2027-01-01T21:30:00"), 0)).toBe(false);
  });
  it("admite un horario que no se reconoce", () => {
    expect(
      closedOnArrival(withHours(station, null), at("2027-01-01T03:00:00"), 0),
    ).toBe(false);
  });
  it("usa la hora de Canarias en Canarias", () => {
    const canary = { ...station, provinceId: "35" };
    expect(closedOnArrival(canary, at("2027-01-01T22:20:00"), 0)).toBe(false);
  });
});

describe("planificar con hora de salida", () => {
  it("de noche solo propone gasolineras abiertas a la llegada", async () => {
    const departAt = at("2027-01-01T23:00:00");
    const { road, result } = await plan(pair(), departAt);
    if (result.status !== "ok") throw new Error(result.status);
    expect(result.plan.session.closedStations).toBeGreaterThan(0);
    for (const { itinerary } of result.plan.front)
      for (const arrival of stopArrivals(itinerary, departAt))
        expect(arrival.state).toBe("open");
    // Las mismas consultas que sin horario: la ruta y una de tramos.
    expect(road.calls).toMatchObject({ route: 1, legs: 1, routeThrough: 0 });
  });

  it("de día sigue eligiendo la barata", async () => {
    const { result } = await plan(pair(), at("2027-01-01T09:00:00"));
    if (result.status !== "ok") throw new Error(result.status);
    const ids = result.plan.front.flatMap(({ itinerary }) =>
      itinerary.stops.map((stop) => stop.stationId),
    );
    expect(ids.some((id) => id.startsWith("dia-"))).toBe(true);
  });

  it("si todas están cerradas lo dice y no gasta la consulta de tramos", async () => {
    const closed = pair().map((station) =>
      withHours(station, "L-D: 08:00-09:00"),
    );
    const { result } = await plan(closed, at("2027-01-01T22:00:00"));
    if (result.status !== "infeasible") throw new Error(result.status);
    expect(result.closedStations).toBe(closed.length);
    expect(
      describeInfeasibility(result.reasons, result.closedStations).message,
    ).toContain("Hay 12 gasolineras del recorrido cerradas");
  });
});

describe("stopArrivals", () => {
  it("avisa si con los descansos ya estaría cerrada", () => {
    const station = withHours(roadStation("A", 10, 1.4), DAY);
    const stop = { station, refuelSeconds: 300 } as never;
    const leg = { durationSeconds: 3 * 3600 } as never;
    const [arrival] = stopArrivals(
      {
        stops: [stop],
        legs: [leg, leg],
        rests: [{ kind: "road", leg: 0, drivenSeconds: 0, drivenMeters: 0 }],
      },
      at("2027-01-01T18:50:00"),
    );
    expect(arrival).toMatchObject({
      time: at("2027-01-01T21:50:00"),
      state: "closing",
    });
  });
});
