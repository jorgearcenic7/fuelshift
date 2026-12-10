import { describe, expect, it } from "vitest";

import { describeChargingStatus, describeFuelStatus } from "./data-status";

const base = {
  loading: false,
  loadError: null,
  loadedProvinces: 52,
  provinceCount: 52,
  failedProvinces: 0,
  stationCount: 11_873,
};

describe("describeFuelStatus", () => {
  it("muestra el avance por provincias durante la carga", () => {
    expect(
      describeFuelStatus({ ...base, loading: true, loadedProvinces: 32 }),
    ).toEqual({ text: "Gasolineras: 32 de 52 provincias", tone: "loading" });
  });

  it("no inventa el total antes de recibir el manifiesto", () => {
    expect(
      describeFuelStatus({
        ...base,
        loading: true,
        loadedProvinces: 0,
        provinceCount: null,
      }).text,
    ).toBe("Gasolineras: cargando provincias…");
  });

  it("muestra el total nacional solo con la carga completa", () => {
    expect(describeFuelStatus(base)).toEqual({
      text: "11.873 gasolineras en España",
      tone: "ready",
    });
  });

  it("rotula como parcial una carga con provincias fallidas", () => {
    const status = describeFuelStatus({
      ...base,
      loadedProvinces: 50,
      failedProvinces: 2,
      stationCount: 11_000,
    });
    expect(status.tone).toBe("partial");
    expect(status.text).toBe(
      "11.000 gasolineras, datos parciales: 50 de 52 provincias",
    );
    expect(status.text).not.toContain("en España");
  });

  it("prioriza el error de carga", () => {
    expect(describeFuelStatus({ ...base, loadError: "Sin datos." })).toEqual({
      text: "Sin datos.",
      tone: "error",
    });
  });
});

describe("describeChargingStatus", () => {
  it("usa la cifra del índice nacional", () => {
    expect(
      describeChargingStatus({ status: "ready", siteCount: 12_182 }),
    ).toEqual({
      text: "12.182 emplazamientos de recarga en España",
      tone: "ready",
    });
  });

  it("concuerda en singular", () => {
    expect(describeChargingStatus({ status: "ready", siteCount: 1 }).text).toBe(
      "1 emplazamiento de recarga en España",
    );
  });

  it.each([
    ["loading", "loading"],
    ["unavailable", "idle"],
    ["error", "error"],
  ] as const)("estado %s", (status, tone) => {
    expect(describeChargingStatus({ status }).tone).toBe(tone);
  });
});
