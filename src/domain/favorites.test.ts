import { describe, expect, it } from "vitest";

import {
  FAVORITES_KEY,
  isInstallationKey,
  MAX_FAVORITES,
  parseFavorites,
  serializeFavorites,
} from "./favorites";

describe("claves de favoritos", () => {
  it("acepta ids de gasolinera y claves de cargador válidas", () => {
    expect(FAVORITES_KEY).toBe("fuelshift.favoritos");
    for (const key of ["520", "1", "1234567890", "c:ES0001AB12", "c:a.b_c-9"])
      expect(isInstallationKey(key)).toBe(true);
    expect(isInstallationKey(`c:${"A".repeat(64)}`)).toBe(true);
    // El contrato admite ids que no siguen eMI3: espacios, `*`, letras con tilde.
    for (const key of ["c:ES*IBE*E123", "c:ES 01", "c:ñ"])
      expect(isInstallationKey(key)).toBe(true);
  });

  it("rechaza formatos ajenos", () => {
    for (const key of [
      "",
      "12345678901",
      "52a",
      " 520",
      "-1",
      "c:",
      `c:${"A".repeat(65)}`,
      "c:ES\u000001",
      "c:AB\n12",
      "c:\u007f",
      "C:ES01",
      "x:ES01",
      520,
      null,
      undefined,
      {},
    ])
      expect(isInstallationKey(key)).toBe(false);
  });
});

describe("parseFavorites", () => {
  it("lee el formato guardado conservando el orden", () => {
    expect(parseFavorites('{"v":1,"ids":["c:AB12","520","7"]}')).toEqual([
      "c:AB12",
      "520",
      "7",
    ]);
  });

  it("nunca lanza con datos rotos o de otra versión", () => {
    for (const raw of [
      null,
      "",
      "{",
      "null",
      "[]",
      '"520"',
      "42",
      '{"ids":["520"]}',
      '{"v":2,"ids":["520"]}',
      '{"v":"1","ids":["520"]}',
      '{"v":1,"ids":"520"}',
      '{"v":1}',
    ])
      expect(parseFavorites(raw)).toEqual([]);
  });

  it("descarta tipos inválidos y duplicados", () => {
    expect(
      parseFavorites(
        JSON.stringify({
          v: 1,
          ids: ["520", 520, null, "520", "c:X", "c:X", "malo", { id: "1" }],
        }),
      ),
    ).toEqual(["520", "c:X"]);
  });

  it("limita a los primeros MAX_FAVORITES", () => {
    const ids = Array.from(
      { length: MAX_FAVORITES + 20 },
      (_, i) => `${i + 1}`,
    );
    const parsed = parseFavorites(JSON.stringify({ v: 1, ids }));
    expect(parsed).toHaveLength(MAX_FAVORITES);
    expect(parsed[0]).toBe("1");
    expect(parsed.at(-1)).toBe(`${MAX_FAVORITES}`);
  });
});

describe("serializeFavorites", () => {
  it("solo guarda versión y claves válidas, sin otros datos", () => {
    const raw = serializeFavorites(["c:AB", "520", "520", "malo"]);
    expect(raw).toBe('{"v":1,"ids":["c:AB","520"]}');
    expect(parseFavorites(raw)).toEqual(["c:AB", "520"]);
  });

  it("no supera el límite", () => {
    const ids = Array.from({ length: MAX_FAVORITES + 5 }, (_, i) => `${i + 1}`);
    expect(parseFavorites(serializeFavorites(ids))).toHaveLength(MAX_FAVORITES);
  });
});
