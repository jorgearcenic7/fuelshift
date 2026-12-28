import { describe, expect, it } from "vitest";
import { quantityUnit } from "@/domain/refuel/economics";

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
  DEFAULT_ROUTE_VEHICLE,
  findInvalidVehicleFields,
  parseVehicle,
  ROUTE_FUELS,
  serializeVehicle,
  toTripConditions,
  toTripVehicle,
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
      tankCapacity: 60,
      consumptionPer100Km: 5.4,
      reserve: 6,
      initialPercent: 30,
      fillTank: true,
    };
    expect(parseVehicle(serializeVehicle(vehicle))).toEqual(vehicle);
  });

  it("lee sin llenado los vehículos guardados antes de existir la opción", () => {
    const { fillTank, ...stored } = JSON.parse(
      serializeVehicle(DEFAULT_ROUTE_VEHICLE),
    );
    expect(fillTank).toBe(false);
    expect(parseVehicle(JSON.stringify(stored))).toEqual(DEFAULT_ROUTE_VEHICLE);
  });

  it("migra la versión 1 conservando combustible y consumo", () => {
    const legacy = JSON.stringify({
      version: 1,
      fuel: "diesel_a",
      quantity: 40,
      consumptionPer100Km: 5.2,
    });
    expect(parseVehicle(legacy)).toEqual({
      ...DEFAULT_ROUTE_VEHICLE,
      fuel: "diesel_a",
      consumptionPer100Km: 5.2,
    });
  });

  it("descarta registros ilegibles, ajenos, fuera de rango o incoherentes", () => {
    const valid = JSON.parse(serializeVehicle(DEFAULT_ROUTE_VEHICLE));
    for (const raw of [
      null,
      "",
      "{",
      "[]",
      JSON.stringify({ ...valid, version: 3 }),
      JSON.stringify({ ...valid, fuel: "adblue" }),
      JSON.stringify({ ...valid, fuel: "toString" }),
      JSON.stringify({ ...valid, tankCapacity: 0 }),
      JSON.stringify({ ...valid, tankCapacity: "50" }),
      JSON.stringify({ ...valid, consumptionPer100Km: 99 }),
      JSON.stringify({ ...valid, reserve: 50 }),
      JSON.stringify({ ...valid, initialPercent: 120 }),
    ]) {
      expect(parseVehicle(raw)).toBeNull();
    }
  });

  it("mantiene el formato guardado y lee como combustión lo que no declara energía", () => {
    // Los bytes guardados no cambian: una pestaña con la versión anterior
    // sigue leyendo lo que escribe esta.
    expect(serializeVehicle(DEFAULT_ROUTE_VEHICLE)).toBe(
      '{"version":2,"fuel":"gasoline_95_e5","tankCapacity":50,' +
        '"consumptionPer100Km":6.5,"reserve":5,"initialPercent":50,' +
        '"fillTank":false,"avoidSmallStops":true}',
    );
    const stored = JSON.parse(serializeVehicle(DEFAULT_ROUTE_VEHICLE));
    expect(stored).not.toHaveProperty("kind");
    expect(parseVehicle(JSON.stringify(stored))).toEqual(DEFAULT_ROUTE_VEHICLE);
    expect(
      parseVehicle(JSON.stringify({ ...stored, kind: "combustion" })),
    ).toEqual(DEFAULT_ROUTE_VEHICLE);
  });

  it("no reinterpreta como combustión un registro de otra energía", () => {
    const stored = JSON.parse(serializeVehicle(DEFAULT_ROUTE_VEHICLE));
    for (const kind of ["electric", "", null, 1]) {
      // Aunque traiga campos de combustión válidos, no se convierten litros
      // en batería ni al revés.
      expect(parseVehicle(JSON.stringify({ ...stored, kind }))).toBeNull();
    }
    expect(
      parseVehicle(
        JSON.stringify({
          version: 1,
          kind: "electric",
          fuel: "diesel_a",
          usableCapacityKwh: 60,
          consumptionPer100Km: 16,
        }),
      ),
    ).toBeNull();
  });

  it("señala la reserva igual o mayor que el depósito", () => {
    expect(
      findInvalidVehicleFields({ ...DEFAULT_ROUTE_VEHICLE, reserve: 50 }),
    ).toEqual(["reserve"]);
    expect(findInvalidVehicleFields(DEFAULT_ROUTE_VEHICLE)).toEqual([]);
  });

  it("traduce el vehículo al modelo del optimizador", () => {
    const vehicle = { ...DEFAULT_ROUTE_VEHICLE, initialPercent: 25 };
    expect(toTripVehicle(vehicle)).toMatchObject({
      tankCapacity: 50,
      reserve: 5,
      arrivalReserve: 5,
      refuelSeconds: 240,
      refuelUnitsPerMinute: 35,
      maxStops: null,
    });
    expect(toTripConditions(vehicle)).toEqual({ initialFuel: 12.5 });
  });

  it("solo aplica el caudal en litros; en kilos la parada es fija (ADR 0016)", () => {
    const gas = ROUTE_FUELS.find((fuel) => quantityUnit(fuel) === "kg")!;
    expect(gas).toBeDefined();
    expect(
      toTripVehicle({ ...DEFAULT_ROUTE_VEHICLE, fuel: gas }),
    ).toMatchObject({
      refuelSeconds: 300,
      refuelUnitsPerMinute: null,
    });
  });

  it("ofrece solo combustibles de automoción", () => {
    expect(ROUTE_FUELS).toContain("diesel_a");
    expect(ROUTE_FUELS).not.toContain("adblue");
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
