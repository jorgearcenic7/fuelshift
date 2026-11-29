import { describe, expect, it } from "vitest";

import { rankRefuelOptions } from "@/domain/refuel/economics";
import { computeMapPadding, samePadding } from "./map-padding";
import {
  isTripPlace,
  placeLabel,
  samePlace,
  shortPlaceLabel,
  type TripPlace,
} from "./places";
import {
  cycleSnap,
  FLICK_VELOCITY,
  resolveSnap,
  snapForKey,
  translateFor,
  type SnapHeights,
} from "./sheet-snap";
import {
  parseHandoff,
  serializeHandoff,
  TRIP_HANDOFF_MAX_AGE_MS,
  type TripHandoff,
} from "./trip-handoff";
import { summarizeTrip } from "./trip-summary";
import {
  DEFAULT_ROUTE_VEHICLE,
  parseVehicle,
  ROUTE_FUELS,
  serializeVehicle,
} from "./vehicle";

const madrid: TripPlace = {
  kind: "address",
  label: "Madrid, España",
  location: { latitude: 40.4168, longitude: -3.7038 },
};
const barcelona: TripPlace = {
  kind: "address",
  label: "Barcelona, España",
  location: { latitude: 41.3874, longitude: 2.1686 },
};

describe("lugares del viaje", () => {
  it("valida dirección y ubicación actual", () => {
    expect(isTripPlace(madrid)).toBe(true);
    expect(
      isTripPlace({ kind: "current-location", location: madrid.location }),
    ).toBe(true);
    expect(isTripPlace({ ...madrid, label: " " })).toBe(false);
    expect(isTripPlace({ ...madrid, label: "x".repeat(201) })).toBe(false);
    expect(
      isTripPlace({ ...madrid, location: { latitude: 0, longitude: 0 } }),
    ).toBe(false);
    expect(
      isTripPlace({ ...madrid, location: { latitude: 91, longitude: 0 } }),
    ).toBe(false);
    expect(isTripPlace({ kind: "otro", location: madrid.location })).toBe(
      false,
    );
    expect(isTripPlace(null)).toBe(false);
  });

  it("nombra la ubicación actual sin mostrar coordenadas", () => {
    expect(placeLabel(madrid)).toBe("Madrid, España");
    expect(
      placeLabel({ kind: "current-location", location: madrid.location }),
    ).toBe("Mi ubicación");
  });

  it("acorta la dirección a su primera parte", () => {
    expect(shortPlaceLabel(madrid)).toBe("Madrid");
    expect(
      shortPlaceLabel({ kind: "current-location", location: madrid.location }),
    ).toBe("Mi ubicación");
    expect(shortPlaceLabel({ ...madrid, label: ", sin nombre" })).toBe(
      ", sin nombre",
    );
  });

  it("detecta salida y destino en el mismo punto", () => {
    expect(samePlace(madrid, { ...madrid, label: "Otro nombre" })).toBe(true);
    expect(samePlace(madrid, barcelona)).toBe(false);
    // A menos de unos 11 m, tras el redondeo que se envía, es el mismo punto.
    expect(
      samePlace(madrid, {
        ...madrid,
        location: { latitude: 40.41682, longitude: -3.70378 },
      }),
    ).toBe(true);
  });
});

describe("vehículo guardado", () => {
  it("conserva un vehículo válido", () => {
    const vehicle = {
      fuel: "diesel_a" as const,
      quantity: 55,
      consumptionPer100Km: 5.4,
    };
    expect(parseVehicle(serializeVehicle(vehicle))).toEqual(vehicle);
  });

  it("descarta registros ilegibles, ajenos o fuera de rango", () => {
    const valid = JSON.parse(serializeVehicle(DEFAULT_ROUTE_VEHICLE));
    for (const raw of [
      null,
      "",
      "{",
      "[]",
      JSON.stringify({ ...valid, version: 2 }),
      JSON.stringify({ ...valid, fuel: "adblue" }),
      JSON.stringify({ ...valid, fuel: "toString" }),
      JSON.stringify({ ...valid, quantity: 0 }),
      JSON.stringify({ ...valid, quantity: "40" }),
      JSON.stringify({ ...valid, consumptionPer100Km: 99 }),
    ]) {
      expect(parseVehicle(raw)).toBeNull();
    }
  });

  it("ofrece solo combustibles de automoción", () => {
    expect(ROUTE_FUELS).toContain("diesel_a");
    expect(ROUTE_FUELS).not.toContain("adblue");
  });
});

describe("contexto desde el mapa", () => {
  const handoff: TripHandoff = {
    vehicle: DEFAULT_ROUTE_VEHICLE,
    origin: madrid as Extract<TripPlace, { kind: "address" }>,
    destination: barcelona as Extract<TripPlace, { kind: "address" }>,
  };

  it("se lee igual que se escribió", () => {
    const raw = serializeHandoff(handoff, 1000);
    expect(parseHandoff(raw, 1000 + 5000)).toEqual(handoff);
  });

  it("admite salida o destino sin elegir", () => {
    const raw = serializeHandoff(
      { ...handoff, origin: null, destination: null },
      0,
    );
    expect(parseHandoff(raw, 1)).toMatchObject({
      origin: null,
      destination: null,
    });
  });

  it("caduca y rechaza fechas futuras", () => {
    const raw = serializeHandoff(handoff, 1000);
    expect(parseHandoff(raw, 1000 + TRIP_HANDOFF_MAX_AGE_MS + 1)).toBeNull();
    expect(parseHandoff(raw, 999)).toBeNull();
  });

  it("no acepta la ubicación actual ni campos manipulados", () => {
    const base = JSON.parse(serializeHandoff(handoff, 0));
    for (const changed of [
      {
        ...base,
        origin: { kind: "current-location", location: madrid.location },
      },
      {
        ...base,
        destination: { kind: "address", label: "", location: madrid.location },
      },
      { ...base, vehicle: { ...base.vehicle, fuel: "adblue" } },
      { ...base, version: 2 },
      { ...base, createdAt: "0" },
    ]) {
      expect(parseHandoff(JSON.stringify(changed), 1)).toBeNull();
    }
    expect(parseHandoff("no-json", 1)).toBeNull();
    expect(parseHandoff(null, 1)).toBeNull();
  });

  it("no conserva propiedades ajenas al contrato", () => {
    const base = JSON.parse(serializeHandoff(handoff, 0));
    base.origin.extra = "<script>";
    const parsed = parseHandoff(JSON.stringify(base), 1);
    expect(parsed?.origin).toEqual(madrid);
  });
});

describe("encuadre libre de paneles", () => {
  it("suma la separación a lo que tapa cada borde", () => {
    expect(
      computeMapPadding(
        { width: 1440, height: 836 },
        { top: 0, right: 60, bottom: 90, left: 380 },
      ),
    ).toEqual({ top: 24, right: 84, bottom: 114, left: 404 });
  });

  it("reduce en proporción si no queda hueco suficiente", () => {
    const padding = computeMapPadding(
      { width: 375, height: 500 },
      { top: 200, right: 0, bottom: 300, left: 0 },
      { gap: 0, minVisible: 100 },
    );
    expect(padding.top + padding.bottom).toBe(400);
    expect(padding.top).toBe(160);
    expect(500 - padding.top - padding.bottom).toBeGreaterThanOrEqual(100);
  });

  it("tolera valores no finitos, negativos y lienzos vacíos", () => {
    expect(
      computeMapPadding(
        { width: 0, height: 0 },
        { top: Number.NaN, right: -5, bottom: 10, left: 0 },
      ),
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });

  it("compara márgenes", () => {
    const a = { top: 1, right: 2, bottom: 3, left: 4 };
    expect(samePadding(a, { ...a })).toBe(true);
    expect(samePadding(a, { ...a, left: 5 })).toBe(false);
  });
});

describe("hoja inferior de tres posiciones", () => {
  const heights: SnapHeights = { peek: 120, half: 400, full: 700 };

  it("se queda en la posición más cercana al soltar despacio", () => {
    expect(resolveSnap("peek", heights, -40, 0)).toBe("peek");
    expect(resolveSnap("peek", heights, -200, 0)).toBe("half");
    expect(resolveSnap("half", heights, -250, 0)).toBe("full");
    expect(resolveSnap("full", heights, 500, 0)).toBe("peek");
  });

  it("avanza un solo nivel con un gesto rápido", () => {
    expect(resolveSnap("peek", heights, -10, -FLICK_VELOCITY)).toBe("half");
    expect(resolveSnap("half", heights, 10, FLICK_VELOCITY + 1)).toBe("peek");
    expect(resolveSnap("full", heights, 0, -2)).toBe("full");
    expect(resolveSnap("peek", heights, 0, 2)).toBe("peek");
  });

  it("se maneja con teclado y con el asa", () => {
    expect(snapForKey("peek", "ArrowUp")).toBe("half");
    expect(snapForKey("half", "ArrowDown")).toBe("peek");
    expect(snapForKey("half", "Home")).toBe("full");
    expect(snapForKey("full", "End")).toBe("peek");
    expect(snapForKey("full", "Tab")).toBeNull();
    expect(cycleSnap("peek")).toBe("half");
    expect(cycleSnap("half")).toBe("full");
    expect(cycleSnap("full")).toBe("peek");
  });

  it("calcula el desplazamiento de la hoja", () => {
    expect(translateFor(700, 120)).toBe(580);
    expect(translateFor(100, 120)).toBe(0);
  });
});

describe("resumen del viaje", () => {
  const station = (id: string) => ({ id });
  const ranking = rankRefuelOptions(
    [
      {
        station: station("cara"),
        price: 1.6,
        attributable: { distanceMeters: 0, durationSeconds: 0 },
      },
      {
        station: station("barata"),
        price: 1.4,
        attributable: { distanceMeters: 3000, durationSeconds: 240 },
      },
    ],
    { fuel: "diesel_a", quantity: 40, consumptionPer100Km: 6 },
  )!;
  const direct = { distanceMeters: 620_000, durationSeconds: 19_980 };

  it("parte de la ruta directa y suma solo el desvío de la parada", () => {
    const summary = summarizeTrip(direct, ranking, null);
    expect(summary.stop.station.id).toBe("barata");
    expect(summary.rank).toBe(1);
    expect(summary.stopIsBest).toBe(true);
    expect(summary.withStop).toEqual({
      distanceMeters: 623_000,
      durationSeconds: 20_220,
    });
    expect(summary.compared).toBe(2);
  });

  it("muestra la gasolinera elegida aunque no sea la mejor", () => {
    const summary = summarizeTrip(direct, ranking, "cara");
    expect(summary.stop.station.id).toBe("cara");
    expect(summary.rank).toBe(2);
    expect(summary.stopIsBest).toBe(false);
    expect(summary.withStop).toEqual(direct);
  });

  it("ignora una selección que ya no está en el resultado", () => {
    expect(summarizeTrip(direct, ranking, "otra").stop.station.id).toBe(
      "barata",
    );
  });
});
