import { describe, expect, it } from "vitest";

import type { Station } from "@/domain/stations";

import {
  buildLocalPlaces,
  localMatchOnEnter,
  RecentCache,
  remoteQueryKey,
  searchLocalPlaces,
  wantsAutomaticRemote,
} from "./place-search";

function station(
  municipality: string,
  provinceName: string,
  latitude: number,
  longitude: number,
): Station {
  return {
    municipality,
    provinceName,
    location: { latitude, longitude },
  } as unknown as Station;
}

const STATIONS = [
  station("Gijón", "ASTURIAS", 43.53, -5.66),
  station("Gijón", "ASTURIAS", 43.54, -5.67),
  station("Gijón", "ASTURIAS", 43.55, -5.7),
  station("Girona", "GIRONA", 41.98, 2.82),
  station("Oviedo", "ASTURIAS", 43.36, -5.85),
  station("Ávila", "ÁVILA", 40.65, -4.7),
  station("PALMAS DE GRAN CANARIA (LAS)", "PALMAS (LAS)", 28.1, -15.43),
  station("Getafe", "MADRID", 40.3, -3.73),
  station("Villanueva de Gállego", "ZARAGOZA", 41.77, -0.82),
];

const PLACES = buildLocalPlaces(STATIONS);

describe("municipios locales", () => {
  it("agrupa por municipio y provincia con un punto real", () => {
    const gijon = PLACES.find((place) => place.name === "Gijón");
    expect(gijon).toMatchObject({ label: "Gijón, Asturias", count: 3 });
    // Una gasolinera real: la más próxima a la media de sus coordenadas.
    expect(gijon?.location).toEqual({ latitude: 43.54, longitude: -5.67 });
    expect(PLACES.map((place) => place.label)).toContain(
      "Las Palmas de Gran Canaria, Las Palmas",
    );
  });

  it("sugiere Gijón al escribir «Gi», primero el de más gasolineras", () => {
    expect(searchLocalPlaces(PLACES, "Gi").map((place) => place.name)).toEqual([
      "Gijón",
      "Girona",
    ]);
    expect(searchLocalPlaces(PLACES, "G")).toEqual([]);
  });

  it("ignora tildes, mayúsculas y espacios y admite la provincia", () => {
    expect(searchLocalPlaces(PLACES, "  AVILA ")[0]?.name).toBe("Ávila");
    expect(searchLocalPlaces(PLACES, "gijon   asturias")[0]?.name).toBe(
      "Gijón",
    );
    // La provincia sola lista sus municipios después de los nombres.
    expect(
      searchLocalPlaces(PLACES, "asturias").map((place) => place.name),
    ).toEqual(["Gijón", "Oviedo"]);
    expect(searchLocalPlaces(PLACES, "gallego")[0]?.name).toBe(
      "Villanueva de Gállego",
    );
  });

  it("respeta el límite de resultados", () => {
    expect(searchLocalPlaces(PLACES, "a", 2)).toEqual([]);
    expect(searchLocalPlaces(PLACES, "an", 1)).toHaveLength(1);
  });
});

describe("consultas automáticas al servicio externo", () => {
  it("no consulta si un municipio ya resuelve lo escrito", () => {
    const local = searchLocalPlaces(PLACES, "Gij");
    expect(wantsAutomaticRemote("Gij", local)).toBe(false);
    expect(
      wantsAutomaticRemote("Gijón", searchLocalPlaces(PLACES, "Gijón")),
    ).toBe(false);
  });

  it("tampoco consulta con «municipio, provincia»", () => {
    for (const text of ["Gijón, Asturias", "gijon asturias"])
      expect(wantsAutomaticRemote(text, searchLocalPlaces(PLACES, text))).toBe(
        false,
      );
  });

  it("consulta una dirección que no es un municipio", () => {
    const text = "Calle Uría 10, Oviedo";
    expect(wantsAutomaticRemote(text, searchLocalPlaces(PLACES, text))).toBe(
      true,
    );
  });

  it("no consulta textos que el Worker rechazaría", () => {
    expect(wantsAutomaticRemote("Gi", [])).toBe(false);
    expect(wantsAutomaticRemote("calle <script>", [])).toBe(false);
    expect(wantsAutomaticRemote("x".repeat(81), [])).toBe(false);
  });

  it("normaliza la clave de caché y deduplicación", () => {
    expect(remoteQueryKey("  Calle   MAYOR 3 ")).toBe("calle mayor 3");
    expect(remoteQueryKey("Calle Mayor 3")).toBe("calle mayor 3");
    expect(remoteQueryKey("ab")).toBeNull();
  });
});

describe("RecentCache", () => {
  it("descarta la entrada más antigua al llenarse", () => {
    const cache = new RecentCache<number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.get("a");
    cache.set("c", 3);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("b")).toBe(2);
    expect(cache.get("c")).toBe(3);
  });

  it("al reescribir una clave la renueva", () => {
    const cache = new RecentCache<number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("a", 10);
    cache.set("c", 3);
    expect(cache.get("a")).toBe(10);
    expect(cache.get("b")).toBeUndefined();
  });
});

describe("Intro con la lista diferida", () => {
  const places = buildLocalPlaces([
    station("Valencia", "VALENCIA / VALÈNCIA", 39.47, -0.38),
    station("Valencia", "VALENCIA / VALÈNCIA", 39.48, -0.37),
    station("Valencia de Don Juan", "LEÓN", 42.29, -5.52),
    station("Gijón", "ASTURIAS", 43.54, -5.67),
  ]);

  it("decide con el texto actual, no con los resultados de uno anterior", () => {
    // Al escribir deprisa, la lista visible aún puede ser la de «Valencia».
    // Decidir con ella (como hacía Intro) elegía su primera opción, Valencia,
    // para el texto «Valencia de Don Juan».
    const stale = searchLocalPlaces(places, "Valencia");
    expect(stale[0].name).toBe("Valencia");
    expect(wantsAutomaticRemote("Valencia de Don Juan", stale)).toBe(false);
    // Intro usa el texto actual: elige el municipio correcto sin consultar.
    expect(localMatchOnEnter(places, "Valencia de Don Juan")?.label).toBe(
      "Valencia de Don Juan, León",
    );
  });

  it("deja la consulta externa para lo que ningún municipio resuelve", () => {
    expect(localMatchOnEnter(places, "Calle Mayor 3, Gijón")).toBeNull();
    expect(localMatchOnEnter(null, "Gijón")).toBeNull();
    expect(localMatchOnEnter(places, "gijon")?.name).toBe("Gijón");
  });
});
