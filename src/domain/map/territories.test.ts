import { describe, expect, it } from "vitest";

import { spainRegion, type SpainRegion } from "@/domain/refuel/routing-api";

import {
  MAP_ZOOM_LIMITS,
  SPAIN_INITIAL_BOUNDS,
  TERRITORIES,
  territoryBounds,
  type TerritoryId,
} from "./territories";

const centre = (id: TerritoryId) => {
  const [[west, south], [east, north]] = territoryBounds(id);
  return { longitude: (west + east) / 2, latitude: (south + north) / 2 };
};

describe("encuadres de los territorios", () => {
  it("tiene un encuadre válido para cada territorio", () => {
    expect(TERRITORIES.map((territory) => territory.id)).toEqual([
      "peninsula",
      "baleares",
      "canarias",
      "ceuta",
      "melilla",
    ]);
    for (const { bounds } of TERRITORIES) {
      const [[west, south], [east, north]] = bounds;
      expect(west).toBeLessThan(east);
      expect(south).toBeLessThan(north);
    }
  });

  it("centra cada encuadre en el territorio que admite el servicio de rutas", () => {
    const expected: Record<TerritoryId, SpainRegion> = {
      peninsula: "peninsula",
      baleares: "baleares",
      canarias: "canarias",
      ceuta: "ceuta",
      melilla: "melilla",
    };
    for (const territory of TERRITORIES) {
      expect(spainRegion(centre(territory.id))).toBe(expected[territory.id]);
    }
  });

  it("el encuadre inicial incluye Galicia, Cabo de Gata y Menorca", () => {
    const [[west, south], [east, north]] = SPAIN_INITIAL_BOUNDS;
    const inside = (longitude: number, latitude: number) =>
      longitude >= west &&
      longitude <= east &&
      latitude >= south &&
      latitude <= north;
    expect(inside(-9.3, 42.9)).toBe(true); // Fisterra
    expect(inside(-2.19, 36.72)).toBe(true); // Cabo de Gata
    expect(inside(4.33, 39.89)).toBe(true); // Maó
  });

  it("permite alejarse más allá de España", () => {
    expect(MAP_ZOOM_LIMITS.minZoom).toBeLessThanOrEqual(3);
    expect(MAP_ZOOM_LIMITS.maxZoom).toBeGreaterThanOrEqual(17);
  });
});
