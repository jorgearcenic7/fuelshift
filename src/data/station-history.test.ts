import { afterEach, describe, expect, it, vi } from "vitest";

import {
  clearStationHistoryCache,
  fetchStationHistory,
  parseStationHistory,
} from "./station-history";

const file = {
  schema_version: "1.0.0",
  province_id: "28",
  fuels: ["gasoline_95_e5", "diesel_a", "gasoline_98_e5"],
  dates: ["2026-12-20", "2026-12-21", "2026-12-22"],
  stations: {
    "1": [
      [1500, null, 1459],
      [1399, 1399, 1389],
      [null, null, null],
    ],
  },
};

afterEach(() => clearStationHistoryCache());

describe("histórico por estación", () => {
  it("devuelve precios en €/L alineados con las fechas", () => {
    const history = parseStationHistory(file);
    expect(history.series("1", "gasoline_95_e5")).toEqual([1.5, null, 1.459]);
    expect(history.series("1", "gasoline_98_e5")).toEqual([null, null, null]);
    expect(history.series("2", "diesel_a")).toBeNull();
  });

  it("rechaza archivos de otra versión o con fechas no válidas", () => {
    expect(() =>
      parseStationHistory({ ...file, schema_version: "2.0.0" }),
    ).toThrow();
    expect(() => parseStationHistory({ ...file, dates: ["ayer"] })).toThrow();
    expect(() => parseStationHistory({ ...file, fuels: ["x"] })).toThrow();
  });

  it("descarga cada provincia una sola vez y tolera fallos", async () => {
    const fetchImpl = vi.fn(async () => Response.json(file));
    await fetchStationHistory("28", fetchImpl);
    const again = await fetchStationHistory("28", fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(
      "/data/historico/estaciones/28.json",
    );
    expect(again?.dates).toHaveLength(3);

    const missing = vi.fn(async () => new Response("", { status: 404 }));
    expect(await fetchStationHistory("07", missing)).toBeNull();
    expect(await fetchStationHistory("../x", missing)).toBeNull();
    expect(missing).toHaveBeenCalledTimes(1);
  });
});
