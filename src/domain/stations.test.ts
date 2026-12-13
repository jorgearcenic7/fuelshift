import { describe, expect, it } from "vitest";

import provinceFixture from "@/data/__fixtures__/province.test.json";
import { parseProvince } from "@/data/miteco";

import {
  describeProvinces,
  filterAndSortStations,
  formatStraightDistance,
  getBrands,
  getStationPrice,
  provincesInScope,
  rankByPrice,
  type Station,
} from "./stations";

const stations = parseProvince(provinceFixture).stations;

function withPrice(base: Station, id: string, price: string): Station {
  return { ...base, id, fuels: { ...base.fuels, diesel_a: price } };
}

describe("ranking por precio", () => {
  const candidates = [
    withPrice(stations[0], "a", "1.500"),
    withPrice(stations[1], "b", "1.400"),
    withPrice(stations[0], "c", "1.400"),
    withPrice(stations[1], "d", "1.600"),
    // Sin precio para el combustible: no participa.
    { ...stations[1], id: "e", fuels: { gasoline_95_e5: "1.300" } },
  ];

  it("ordena de menor a mayor precio y comparte puesto en los empates", () => {
    const ranking = rankByPrice(candidates, "diesel_a", 3);

    expect(ranking.total).toBe(4);
    expect(
      ranking.entries.map(({ station, position }) => [station.id, position]),
    ).toEqual([
      ["b", 1],
      ["c", 1],
      ["a", 3],
    ]);
  });

  it("limita el ranking a la zona visible del mapa", () => {
    // Solo incluye la estación de Alcalá de Henares (stations[1]).
    const bounds = { west: -3.4, south: 40.45, east: -3.3, north: 40.5 };
    const ranking = rankByPrice(candidates, "diesel_a", 5, bounds);

    expect(ranking.total).toBe(2);
    expect(ranking.entries.map(({ station }) => station.id)).toEqual([
      "b",
      "d",
    ]);
  });

  it("desempata por distancia en línea recta si la hay", () => {
    const near = { ...withPrice(stations[1], "cerca", "1.400"), distanceKm: 2 };
    const far = { ...withPrice(stations[0], "lejos", "1.400"), distanceKm: 9 };
    const unknown = {
      ...withPrice(stations[0], "sin", "1.400"),
      distanceKm: null,
    };
    const ranking = rankByPrice([unknown, far, near], "diesel_a", 3);
    expect(ranking.entries.map((entry) => entry.station.id)).toEqual([
      "cerca",
      "lejos",
      "sin",
    ]);
    expect(ranking.entries.map((entry) => entry.position)).toEqual([1, 1, 1]);
  });

  it("devuelve un ranking vacío si no hay precios en el ámbito", () => {
    expect(rankByPrice(candidates, "hydrogen", 5)).toEqual({
      entries: [],
      total: 0,
    });
  });
});

describe("consulta de estaciones", () => {
  it("conserva empates completos sin mutar ni ampliar las estaciones originales", () => {
    const candidates = [
      withPrice(stations[0], "b", "1.400"),
      withPrice(stations[0], "a", "1.400"),
      withPrice(stations[0], "c", "1.300"),
    ];
    const original = structuredClone(candidates);
    const results = filterAndSortStations(
      candidates,
      {
        fuel: "diesel_a",
        search: "",
        brand: "",
        minPrice: null,
        maxPrice: null,
      },
      "price",
      null,
    );

    expect(results).toEqual(
      [candidates[2], candidates[0], candidates[1]].map((station) => ({
        ...station,
        distanceKm: null,
      })),
    );
    expect(candidates).toEqual(original);
  });

  it("selecciona el precio del combustible exacto del contrato", () => {
    expect(getStationPrice(stations[0], "gasoline_98_e5")).toBe(1.699);
    expect(getStationPrice(stations[1], "gasoline_98_e5")).toBeNull();
  });

  it("busca sin distinguir mayúsculas ni tildes en municipio, marca y dirección", () => {
    const base = {
      fuel: "gasoline_95_e5" as const,
      brand: "",
      minPrice: null,
      maxPrice: null,
    };

    expect(
      filterAndSortStations(
        stations,
        { ...base, search: "alcala" },
        "price",
        null,
      ),
    ).toHaveLength(1);
    expect(
      filterAndSortStations(
        stations,
        { ...base, search: "marca test" },
        "price",
        null,
      )[0].id,
    ).toBe("test-101");
    expect(
      filterAndSortStations(
        stations,
        { ...base, search: "ficticia" },
        "price",
        null,
      )[0].id,
    ).toBe("test-102");
  });

  it("busca por palabras en cualquier orden, provincia y código postal", () => {
    const ids = (search: string) =>
      filterAndSortStations(
        stations,
        {
          fuel: "gasoline_95_e5",
          search,
          brand: "",
          minPrice: null,
          maxPrice: null,
        },
        "price",
        null,
      ).map((station) => station.id);

    expect(ids("  HENARES   alcalá ")).toEqual(["test-102"]);
    expect(ids("test marca")).toEqual(["test-101"]);
    expect(ids("calle de prueba, 1")).toEqual(["test-101"]);
    expect(ids("28801")).toEqual(["test-102"]);
    expect(ids("madrid")).toEqual(["test-101", "test-102"]);
    expect(ids("madrid cepsa")).toEqual([]);
  });

  it("descarta precios vacíos, nulos, negativos o no numéricos", () => {
    for (const raw of ["", " ", "0", "0.000", "-1.2", "abc", "NaN"]) {
      expect(
        getStationPrice(withPrice(stations[0], "x", raw), "diesel_a"),
      ).toBeNull();
    }
    const results = filterAndSortStations(
      [
        withPrice(stations[0], "cero", "0"),
        withPrice(stations[0], "ok", "1.2"),
      ],
      {
        fuel: "diesel_a",
        search: "",
        brand: "",
        minPrice: null,
        maxPrice: null,
      },
      "price",
      null,
    );
    expect(results.map((station) => station.id)).toEqual(["ok"]);
  });

  it("filtra por marca y rango y ordena por precio", () => {
    const results = filterAndSortStations(
      stations,
      {
        fuel: "gasoline_95_e5",
        search: "",
        brand: "MARCA TEST",
        minPrice: 1.4,
        maxPrice: 1.5,
      },
      "price",
      null,
    );

    expect(results.map((station) => station.id)).toEqual(["test-101"]);
    expect(getBrands(stations, "gasoline_95_e5")).toEqual(["MARCA TEST"]);
  });

  it("aplica el rango de precio con límites inclusivos", () => {
    const priced = [
      withPrice(stations[0], "a", "1.300"),
      withPrice(stations[0], "b", "1.400"),
      withPrice(stations[0], "c", "1.500"),
    ];
    const ids = (minPrice: number | null, maxPrice: number | null) =>
      filterAndSortStations(
        priced,
        { fuel: "diesel_a", search: "", brand: "", minPrice, maxPrice },
        "price",
        null,
      ).map((station) => station.id);

    expect(ids(1.4, null)).toEqual(["b", "c"]);
    expect(ids(null, 1.4)).toEqual(["a", "b"]);
    expect(ids(1.4, 1.4)).toEqual(["b"]);
  });

  it("desempata por municipio cuando coincide el precio", () => {
    const tied = [
      withPrice(stations[0], "madrid", "1.400"),
      withPrice(stations[1], "alcala", "1.400"),
    ];
    const results = filterAndSortStations(
      tied,
      {
        fuel: "diesel_a",
        search: "",
        brand: "",
        minPrice: null,
        maxPrice: null,
      },
      "price",
      null,
    );

    expect(results.map((station) => station.id)).toEqual(["alcala", "madrid"]);
  });

  it("excluye estaciones sin precio para el combustible elegido", () => {
    const results = filterAndSortStations(
      stations,
      {
        fuel: "gasoline_98_e5",
        search: "",
        brand: "",
        minPrice: null,
        maxPrice: null,
      },
      "price",
      null,
    );

    expect(results.map((station) => station.id)).toEqual(["test-101"]);
  });

  it("mantiene el orden por precio si se pide distancia sin ubicación", () => {
    const results = filterAndSortStations(
      stations,
      {
        fuel: "diesel_a",
        search: "",
        brand: "",
        minPrice: null,
        maxPrice: null,
      },
      "distance",
      null,
    );

    expect(results.map((station) => station.id)).toEqual([
      "test-101",
      "test-102",
    ]);
    expect(results[0].distanceKm).toBeNull();
  });

  it("ordena por distancia solo cuando existe ubicación consentida", () => {
    const filters = {
      fuel: "diesel_a" as const,
      search: "",
      brand: "",
      minPrice: null,
      maxPrice: null,
    };
    const results = filterAndSortStations(stations, filters, "distance", {
      latitude: 40.48,
      longitude: -3.36,
    });

    expect(results.map((station) => station.id)).toEqual([
      "test-102",
      "test-101",
    ]);
    expect(results[0].distanceKm).toBeLessThan(results[1].distanceKm!);
  });
});

describe("ámbito y distancia del ranking", () => {
  it("lista las provincias de la zona visible o de todos los resultados", () => {
    const toledo = {
      ...stations[1],
      id: "t",
      provinceName: "Toledo",
      location: { latitude: 39.86, longitude: -4.02 },
    };
    const all = [...stations, toledo];
    expect(provincesInScope(all, null)).toEqual(["MADRID", "Toledo"]);
    expect(
      provincesInScope(all, {
        west: -3.8,
        east: -3.3,
        south: 40.3,
        north: 40.6,
      }),
    ).toEqual(["MADRID"]);
    expect(
      provincesInScope(all, { west: 0, east: 1, south: 0, north: 1 }),
    ).toEqual([]);
  });

  it("describe el ámbito sin listas interminables", () => {
    expect(describeProvinces([], 52)).toBeNull();
    expect(describeProvinces(["Madrid"], 52)).toBe("Madrid");
    expect(describeProvinces(["Madrid", "Toledo"], 52)).toBe("Madrid y Toledo");
    expect(describeProvinces(["Ávila", "Madrid", "Toledo"], 52)).toBe(
      "Ávila, Madrid y Toledo",
    );
    expect(describeProvinces(["a", "b", "c", "d"], 52)).toBe("4 provincias");
    expect(describeProvinces(["a", "b"], 2)).toBe("toda España");
    expect(describeProvinces(["a", "b"], null)).toBe("a y b");
  });

  it("formatea la distancia en línea recta con coma decimal", () => {
    expect(formatStraightDistance(0.004)).toBe("10 m");
    expect(formatStraightDistance(0.846)).toBe("850 m");
    expect(formatStraightDistance(3.24)).toBe("3,2 km");
    expect(formatStraightDistance(41.4)).toBe("41 km");
    expect(formatStraightDistance(1234.6)).toBe("1235 km");
  });
});
