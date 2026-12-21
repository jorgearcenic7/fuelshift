import { describe, expect, it } from "vitest";

import {
  assertMatrixRequest,
  coarsenCoordinates,
  isValidCoordinates,
  isValidTimeline,
  RoutingError,
  toRoadLeg,
} from "./road-routing";

const madrid = { latitude: 40.4168, longitude: -3.7038 };

describe("coordenadas", () => {
  it("acepta WGS84 y rechaza rangos imposibles, NaN y (0, 0)", () => {
    expect(isValidCoordinates(madrid)).toBe(true);
    expect(isValidCoordinates({ latitude: 91, longitude: 0 })).toBe(false);
    expect(isValidCoordinates({ latitude: 0, longitude: 181 })).toBe(false);
    expect(isValidCoordinates({ latitude: Number.NaN, longitude: 1 })).toBe(
      false,
    );
    expect(isValidCoordinates({ latitude: 0, longitude: 0 })).toBe(false);
  });

  it("reduce la precisión de la ubicación enviada a cuatro decimales", () => {
    expect(
      coarsenCoordinates({ latitude: 40.416_812_3, longitude: -3.703_789_9 }),
    ).toEqual({ latitude: 40.4168, longitude: -3.7038 });
  });
});

describe("validación de matrices", () => {
  it("exige orígenes, destinos, celdas dentro del límite y coordenadas válidas", () => {
    const check = (sources: (typeof madrid)[], targets: (typeof madrid)[]) => {
      try {
        assertMatrixRequest({ sources, targets }, 2, "geoapify");
        return null;
      } catch (error) {
        return error instanceof RoutingError ? error.kind : "otro";
      }
    };
    expect(check([madrid], [madrid, madrid])).toBeNull();
    expect(check([], [madrid])).toBe("invalid-request");
    expect(check([madrid], [madrid, madrid, madrid])).toBe("invalid-request");
    expect(check([madrid], [{ latitude: 0, longitude: 0 }])).toBe(
      "invalid-request",
    );
  });

  it("convierte una celda sin valores finitos y no negativos en ruta inexistente", () => {
    expect(toRoadLeg(1200, 90)).toEqual({
      distanceMeters: 1200,
      durationSeconds: 90,
    });
    expect(toRoadLeg(null, 90)).toBeNull();
    expect(toRoadLeg(1200, undefined)).toBeNull();
    expect(toRoadLeg(-1, 90)).toBeNull();
    expect(toRoadLeg(Infinity, 90)).toBeNull();
  });
});

describe("perfil de tiempo del trazado (ADR 0016)", () => {
  const point = (index: number, seconds: number) => ({ index, seconds });

  it("acepta un perfil completo, ordenado y dentro del trazado", () => {
    expect(isValidTimeline([point(0, 0), point(2, 60), point(4, 90)], 5)).toBe(
      true,
    );
    // Un paso sin longitud repite índice.
    expect(isValidTimeline([point(0, 0), point(0, 5), point(1, 9)], 2)).toBe(
      true,
    );
  });

  it.each([
    ["no es una lista", null, 3],
    ["un solo punto", [point(0, 0)], 3],
    ["no empieza en 0", [point(1, 0), point(2, 5)], 3],
    ["no empieza con 0 s", [point(0, 1), point(2, 5)], 3],
    ["no llega al final", [point(0, 0), point(1, 5)], 3],
    ["retrocede en el trazado", [point(0, 0), point(2, 5), point(1, 6)], 3],
    ["retrocede en el tiempo", [point(0, 0), point(1, 5), point(2, 4)], 3],
    ["índice fuera", [point(0, 0), point(3, 5)], 3],
    ["índice no entero", [point(0, 0), point(1.5, 5), point(2, 6)], 3],
    ["tiempo negativo", [point(0, 0), point(2, -1)], 3],
    ["tiempo no finito", [point(0, 0), point(2, Infinity)], 3],
    ["elemento no válido", [point(0, 0), "x", point(1, 1)], 2],
  ])("rechaza un perfil %s", (_, timeline, length) => {
    expect(isValidTimeline(timeline, length)).toBe(false);
  });
});
