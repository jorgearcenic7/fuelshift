import { describe, expect, it } from "vitest";

import { compareSpanish } from "./collation";
import { normalizeQuery } from "./search";
import {
  filterAndSortStations,
  rankByPrice,
  type Station,
  type StationResult,
} from "./stations";

// Los atajos de rendimiento deben dar exactamente lo mismo que la versión
// directa que sustituyen. Aquí se comparan con ella.

const slowNormalize = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Pseudoaleatorio con semilla: el fallo, si lo hay, se puede repetir. */
function random(seed: number) {
  return () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
}

function makeStations(count: number, seed: number): StationResult[] {
  const next = random(seed);
  const towns = [
    "Ávila",
    "Avilés",
    "Ñora",
    "Nora",
    "Madrid",
    "madrid",
    "Úbeda",
  ];
  return Array.from({ length: count }, (_, index) => ({
    id: String(index),
    municipality_id: "1",
    municipality: towns[Math.floor(next() * towns.length)]!,
    locality: null,
    postal_code: "28001",
    address: "Calle Mayor, 1",
    brand: null,
    opening_hours: null,
    location: { latitude: 36 + next() * 7, longitude: -8 + next() * 10 },
    // Pocos precios distintos: muchos empates, y alguno sin precio.
    fuels:
      next() < 0.1
        ? {}
        : { diesel_a: (1.3 + Math.floor(next() * 6) / 100).toFixed(3) },
    provinceId: "28",
    provinceName: "MADRID",
    distanceKm: next() < 0.5 ? null : Math.floor(next() * 4),
  }));
}

describe("atajos equivalentes", () => {
  it("normalizeQuery coincide con la versión Unicode completa", () => {
    const samples = [
      "",
      "   ",
      "C/ Mayor,  3",
      "AVDA. DE LA CONSTITUCIÓN, 12 (PK 3,5)",
      "E.S. «El Pilar» – Nº 4",
      "a^b`c~d_e|f",
      "ÇÑçñ ÀÉÎÕÜ ㎏ Ⅷ",
      "tab\tsalto\n",
      "İstanbul",
      ...Array.from(
        { length: 95 },
        (_, i) => `x${String.fromCharCode(32 + i)}y`,
      ),
    ];
    for (const sample of samples)
      expect(normalizeQuery(sample)).toBe(slowNormalize(sample));
  });

  it("compareSpanish ordena igual que localeCompare en español", () => {
    const words = [
      "Ñora",
      "Nora",
      "nz",
      "Ávila",
      "avila",
      "Zamora",
      "",
      "2",
      "10",
    ];
    for (const a of words)
      for (const b of words)
        expect(Math.sign(compareSpanish(a, b))).toBe(
          Math.sign(a.localeCompare(b, "es")),
        );
  });

  it("rankByPrice da los mismos puestos que ordenar todas", () => {
    const bounds = { west: -5, east: 0, south: 38, north: 42 };
    for (let seed = 1; seed <= 25; seed++) {
      const stations = makeStations(300, seed);
      const inside = stations.filter(
        ({ location: { latitude, longitude }, fuels }) =>
          fuels.diesel_a &&
          longitude >= bounds.west &&
          longitude <= bounds.east &&
          latitude >= bounds.south &&
          latitude <= bounds.north,
      );
      const sorted = [...inside].sort((left, right) => {
        const a = left.distanceKm ?? Infinity;
        const b = right.distanceKm ?? Infinity;
        return (
          Number(left.fuels.diesel_a) - Number(right.fuels.diesel_a) ||
          (a === b ? 0 : a - b) ||
          left.municipality.localeCompare(right.municipality, "es")
        );
      });
      for (const limit of [0, 1, 5, 1_000]) {
        const ranking = rankByPrice(stations, "diesel_a", limit, bounds);
        expect(ranking.total).toBe(inside.length);
        expect(ranking.entries.map(({ station }) => station.id)).toEqual(
          sorted.slice(0, limit).map(({ id }) => id),
        );
      }
    }
  });

  it("sin ubicación, filtrar devuelve siempre el mismo objeto por estación", () => {
    const stations: Station[] = makeStations(20, 3);
    const filters = {
      fuel: "diesel_a",
      search: "",
      brand: "",
      minPrice: null,
      maxPrice: null,
    } as const;
    const first = filterAndSortStations(stations, filters, "price", null);
    const again = filterAndSortStations(
      stations,
      { ...filters, search: "mayor" },
      "price",
      null,
    );
    expect(again).toHaveLength(first.length);
    again.forEach((station, index) => expect(station).toBe(first[index]));
  });
});
