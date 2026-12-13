import { describe, expect, it } from "vitest";

import {
  buildShareUrl,
  parseShareTarget,
  resolveSharedInstallation,
  shareQuery,
} from "./share-link";

describe("shareQuery y buildShareUrl", () => {
  it("construye la consulta de cada tipo", () => {
    expect(shareQuery("520")).toBe("?gasolinera=520");
    expect(shareQuery("c:ES0001AB12")).toBe("?cargador=ES0001AB12");
    expect(shareQuery("malo")).toBeNull();
    expect(shareQuery("c:")).toBeNull();
  });

  it("enlaza a la raíz sin ruta, consulta ni fragmento ajenos", () => {
    expect(buildShareUrl("https://fuelshift.example", "520")).toBe(
      "https://fuelshift.example/?gasolinera=520",
    );
    // Aunque llegue una URL completa, solo se conserva el origen.
    expect(
      buildShareUrl(
        "https://fuelshift.example/rutas/?lat=40.4&q=Madrid#mapa",
        "c:AB12",
      ),
    ).toBe("https://fuelshift.example/?cargador=AB12");
    expect(buildShareUrl("http://localhost:3000", "7")).toBe(
      "http://localhost:3000/?gasolinera=7",
    );
  });

  it("devuelve null con origen o clave inválidos", () => {
    expect(buildShareUrl("no es una url", "520")).toBeNull();
    expect(buildShareUrl("javascript:alert(1)", "520")).toBeNull();
    expect(buildShareUrl("https://fuelshift.example", "52a")).toBeNull();
  });

  it("ida y vuelta con parseShareTarget", () => {
    for (const key of ["520", "c:ES0001AB12"]) {
      const url = new URL(buildShareUrl("https://f.example", key)!);
      const target = parseShareTarget(url.search);
      expect(target).toMatchObject({ kind: "installation", key });
    }
  });
});

describe("parseShareTarget", () => {
  it("sin parámetros propios no hay destino", () => {
    expect(parseShareTarget("")).toEqual({ kind: "none" });
    expect(parseShareTarget("?")).toEqual({ kind: "none" });
    expect(parseShareTarget("?utm_source=x&fuel=95")).toEqual({
      kind: "none",
    });
    // Los nombres distinguen mayúsculas.
    expect(parseShareTarget("?Gasolinera=520")).toEqual({ kind: "none" });
  });

  it("acepta gasolineras y cargadores válidos e ignora otros parámetros", () => {
    expect(parseShareTarget("?gasolinera=520&utm_source=x")).toEqual({
      kind: "installation",
      key: "520",
      type: "fuel",
    });
    expect(parseShareTarget("cargador=ES0001AB12CD3456EF78")).toEqual({
      kind: "installation",
      key: "c:ES0001AB12CD3456EF78",
      type: "charging",
    });
  });

  it("rechaza formatos inválidos y valores vacíos", () => {
    for (const search of [
      "?gasolinera=",
      "?gasolinera",
      "?cargador=",
      "?gasolinera=52a",
      "?gasolinera=12345678901",
      "?gasolinera=-1",
      "?gasolinera=+520",
      `?cargador=${"A".repeat(65)}`,
      "?cargador=%00AB",
      "?cargador=AB%0A12",
      "?cargador=%7F",
      "?gasolinera=%FF",
    ])
      expect(parseShareTarget(search)).toEqual({ kind: "invalid" });
  });

  it("codifica ids RIPREE con signos y los recupera intactos", () => {
    // El contrato admite ids que no siguen eMI3; nunca se insertan como HTML.
    for (const id of ["ES*IBE*E123", "ES 01", "<script>", "c:AB12", "Ñandú"]) {
      const query = shareQuery(`c:${id}`);
      expect(query).not.toBeNull();
      expect(query).not.toMatch(/[ <>]/);
      expect(parseShareTarget(query!)).toEqual({
        kind: "installation",
        key: `c:${id}`,
        type: "charging",
      });
    }
  });

  it("acepta dígitos codificados porque equivalen al mismo valor", () => {
    expect(parseShareTarget("?gasolinera=%35%32%30")).toMatchObject({
      key: "520",
    });
  });

  it("rechaza ambos parámetros o repetidos", () => {
    for (const search of [
      "?gasolinera=520&cargador=AB12",
      "?gasolinera=520&gasolinera=520",
      "?gasolinera=520&gasolinera=7",
      "?cargador=AB12&cargador=CD34",
      "?gasolinera=&gasolinera=520",
    ])
      expect(parseShareTarget(search)).toEqual({ kind: "invalid" });
  });
});

describe("resolveSharedInstallation", () => {
  const complete = { sourceFailed: false, partial: false };

  it("abre la instalación encontrada aunque falten provincias", () => {
    expect(
      resolveSharedInstallation("fuel", {
        found: true,
        sourceFailed: false,
        partial: true,
      }),
    ).toEqual({ kind: "open" });
  });

  it("solo da por desaparecida una instalación con los datos completos", () => {
    expect(
      resolveSharedInstallation("fuel", { found: false, ...complete }),
    ).toEqual({
      kind: "missing",
      message:
        "La gasolinera del enlace ya no aparece en los datos publicados.",
    });
    expect(
      resolveSharedInstallation("charging", { found: false, ...complete }),
    ).toMatchObject({ kind: "missing" });
  });

  it("conserva el enlace para reintentar si la carga falló, total o parcial", () => {
    // Regresión: un fallo temporal retiraba el identificador de la URL.
    for (const [type, state] of [
      ["fuel", { sourceFailed: true, partial: false }],
      ["fuel", { sourceFailed: false, partial: true }],
      ["charging", { sourceFailed: true, partial: false }],
    ] as const) {
      const resolution = resolveSharedInstallation(type, {
        found: false,
        ...state,
      });
      expect(resolution.kind).toBe("retry");
      expect(resolution).toMatchObject({
        message: expect.stringContaining("Recarga la página"),
      });
      expect(resolution).not.toMatchObject({
        message: expect.stringContaining("ya no aparece"),
      });
    }
  });

  it("las provincias fallidas no afectan a los cargadores", () => {
    expect(
      resolveSharedInstallation("charging", {
        found: false,
        sourceFailed: false,
        partial: true,
      }),
    ).toMatchObject({ kind: "missing" });
  });
});
