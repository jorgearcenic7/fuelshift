import { describe, expect, it } from "vitest";

import {
  matchesTokens,
  matchRank,
  normalizeQuery,
  provinceLabel,
  queryTokens,
  suggest,
  SuggestionCollector,
  type SuggestionSource,
} from "./search";

describe("normalización de la búsqueda", () => {
  it("ignora mayúsculas, tildes, puntuación y espacios repetidos", () => {
    expect(normalizeQuery("  Cáceres ")).toBe("caceres");
    expect(normalizeQuery("C/ Mayor,   3")).toBe("c mayor 3");
    expect(normalizeQuery("A-CORUÑA")).toBe("a coruna");
    expect(normalizeQuery("L'Hospitalet")).toBe("l hospitalet");
    expect(normalizeQuery("\t\n")).toBe("");
  });

  it("separa en palabras únicas y exige todas, en cualquier orden", () => {
    expect(queryTokens("Repsol  repsol MADRID")).toEqual(["repsol", "madrid"]);
    const text = normalizeQuery("REPSOL Calle Alcalá 1 Madrid");
    expect(matchesTokens(text, queryTokens("madrid repsol"))).toBe(true);
    expect(matchesTokens(text, queryTokens("madrid cepsa"))).toBe(false);
    expect(matchesTokens(text, [])).toBe(true);
  });
});

describe("relevancia", () => {
  it("prioriza coincidencia exacta, inicio, inicio de palabra y contenido", () => {
    expect(matchRank("Toledo", "toledo")).toBe(0);
    expect(matchRank("Toledo", "tol")).toBe(1);
    expect(matchRank("Talavera de la Reina", "reina")).toBe(2);
    expect(matchRank("Mostoles", "tole")).toBe(3);
    expect(matchRank("Toledo", "cuenca")).toBeNull();
    expect(matchRank("Toledo", "   ")).toBeNull();
  });

  it("ordena las sugerencias por relevancia, tipo y tamaño", () => {
    const sources: SuggestionSource[] = [
      {
        kind: "brand",
        label: "VALCARCE",
        normalized: normalizeQuery("VALCARCE"),
        detail: null,
        count: 3,
        bounds: null,
      },
      {
        kind: "municipality",
        label: "Valencia de Don Juan",
        normalized: normalizeQuery("Valencia de Don Juan"),
        detail: "León",
        count: 2,
        bounds: null,
      },
      {
        kind: "province",
        label: "Valencia / València",
        normalized: normalizeQuery("Valencia / València"),
        detail: null,
        count: 600,
        bounds: null,
      },
      {
        kind: "municipality",
        label: "Valencia",
        normalized: normalizeQuery("Valencia"),
        detail: "Valencia / València",
        count: 120,
        bounds: null,
      },
      {
        kind: "operator",
        label: "IBERDROLA",
        normalized: normalizeQuery("IBERDROLA"),
        detail: null,
        count: 900,
        bounds: null,
      },
    ];
    expect(suggest(sources, "valencia").map((item) => item.label)).toEqual([
      "Valencia",
      "Valencia de Don Juan",
      "Valencia / València",
    ]);
    expect(suggest(sources, "v")).toEqual([]);
    expect(suggest(sources, "val", 2)).toHaveLength(2);
  });

  it("acumula recuento y encuadre de cada lugar", () => {
    const collector = new SuggestionCollector();
    const at = (latitude: number, longitude: number) => ({
      location: { latitude, longitude },
    });
    collector.add("municipality", "Madrid", "Madrid", at(40.4, -3.7));
    collector.add("municipality", "MADRID", "Madrid", at(40.5, -3.6));
    collector.add("brand", "REPSOL", null, at(40.4, -3.7));
    collector.add("brand", "  ", null, at(40.4, -3.7));
    collector.add("brand", null, null, at(40.4, -3.7));
    const [municipality, brand] = collector.sources();
    expect(municipality).toMatchObject({
      count: 2,
      bounds: { west: -3.7, east: -3.6, south: 40.4, north: 40.5 },
    });
    expect(brand).toMatchObject({ label: "REPSOL", count: 1, bounds: null });
    expect(collector.sources()).toHaveLength(2);
    // Las marcas se agrupan por su valor exacto, el mismo que compara el filtro.
    collector.add("brand", "Repsol", null, at(40.4, -3.7));
    expect(collector.sources().map((source) => source.label)).toEqual([
      "Madrid",
      "REPSOL",
      "Repsol",
    ]);
  });
});

describe("nombres de provincia", () => {
  it.each([
    ["MADRID", "Madrid"],
    ["PALMAS (LAS)", "Las Palmas"],
    ["CORUÑA (A)", "A Coruña"],
    ["BALEARS (ILLES)", "Illes Balears"],
    ["SANTA CRUZ DE TENERIFE", "Santa Cruz de Tenerife"],
    ["CASTELLÓN / CASTELLÓ", "Castellón / Castelló"],
    ["ARABA/ÁLAVA", "Araba/Álava"],
    ["RIOJA (LA)", "La Rioja"],
  ])("%s → %s", (raw, label) => {
    expect(provinceLabel(raw)).toBe(label);
  });
});
