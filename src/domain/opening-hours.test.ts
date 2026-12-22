import { describe, expect, it } from "vitest";

import {
  localWeekMinute,
  openStateAt,
  parseOpeningHours,
  stationTimeZone,
} from "./opening-hours";

// Martes 22-12-2026 en Madrid (UTC+1).
const at = (hhmm: string, day = "22") =>
  new Date(`2026-12-${day}T${hhmm}:00+01:00`);
const MADRID = "Europe/Madrid";
const state = (text: string, date: Date, zone = MADRID) =>
  openStateAt(parseOpeningHours(text), date, zone);

describe("parseOpeningHours", () => {
  it("reconoce 24 horas todos los días y su equivalente 00:00-23:59", () => {
    expect(parseOpeningHours("L-D: 24H")).toEqual({ kind: "always" });
    expect(parseOpeningHours("L-D: 00:00-23:59")).toEqual({ kind: "always" });
  });

  it("marca como no reconocido lo que no entiende entero", () => {
    for (const text of [
      null,
      "",
      "Abierto",
      "L-D: 6-22",
      "L-D: 25:00-26:00",
      "L-D: 08:00-08:00",
      "L-Z: 08:00-20:00",
    ]) {
      expect(parseOpeningHours(text)).toEqual({ kind: "unknown" });
    }
  });

  it("no se fía de un horario que solo menciona el lunes", () => {
    expect(parseOpeningHours("L: 24H")).toEqual({ kind: "unknown" });
    expect(parseOpeningHours("L: 06:00-22:00")).toEqual({ kind: "unknown" });
  });
});

describe("openStateAt", () => {
  it("aplica cada tramo a sus días", () => {
    const text = "L-V: 06:00-22:00; S-D: 07:00-22:00";
    expect(state(text, at("06:00"))).toBe("open");
    expect(state(text, at("05:59"))).toBe("closed");
    expect(state(text, at("22:00"))).toBe("closed");
    // Sábado 26 a las 06:30: aún cerrada.
    expect(state(text, at("06:30", "26"))).toBe("closed");
    expect(state(text, at("07:00", "26"))).toBe("open");
  });

  it("entiende varios tramos en un día y el cierre a medianoche", () => {
    const split = "L-S: 07:00-14:00 y 16:00-21:00";
    expect(state(split, at("15:00"))).toBe("closed");
    expect(state(split, at("16:30"))).toBe("open");
    // Domingo 27: no aparece, así que cerrada.
    expect(state(split, at("12:00", "27"))).toBe("closed");
    expect(state("L-D: 06:00-00:00", at("23:30"))).toBe("open");
  });

  it("un tramo que cruza la medianoche sigue abierto de madrugada", () => {
    const night = "L-D: 22:00-06:00";
    expect(state(night, at("23:00"))).toBe("open");
    expect(state(night, at("03:00"))).toBe("open");
    expect(state(night, at("12:00"))).toBe("closed");
  });

  it("usa la hora de Canarias en sus provincias", () => {
    expect(stationTimeZone("35")).toBe("Atlantic/Canary");
    expect(stationTimeZone("38")).toBe("Atlantic/Canary");
    expect(stationTimeZone("28")).toBe(MADRID);
    // 06:30 en Madrid son las 05:30 en Canarias.
    expect(state("L-D: 06:00-22:00", at("06:30"), "Atlantic/Canary")).toBe(
      "closed",
    );
    expect(localWeekMinute(at("06:30"), "Atlantic/Canary")).toEqual({
      day: 1,
      minute: 5 * 60 + 30,
    });
  });

  it("un horario no reconocido nunca se da por abierto", () => {
    expect(state("L: 24H", at("12:00"))).toBe("unknown");
  });
});

describe("filtro «Abiertas ahora»", () => {
  const base = {
    municipality_id: "1",
    municipality: "M",
    locality: null,
    postal_code: "28001",
    address: "Calle",
    brand: null,
    location: { latitude: 40, longitude: -3 },
    fuels: { gasoline_95_e5: "1.500" },
    provinceId: "28",
    provinceName: "MADRID",
  };
  const stations = [
    { ...base, id: "24h", opening_hours: "L-D: 24H" },
    { ...base, id: "dia", opening_hours: "L-D: 08:00-20:00" },
    { ...base, id: "dudosa", opening_hours: "L: 24H" },
  ];

  it("de noche solo deja las abiertas y nunca las de horario dudoso", async () => {
    const { filterAndSortStations } = await import("./stations");
    const filters = {
      fuel: "gasoline_95_e5" as const,
      search: "",
      brand: "",
      minPrice: null,
      maxPrice: null,
    };
    const ids = (openAt: Date | null) =>
      filterAndSortStations(stations, { ...filters, openAt }, "price", null)
        .map(({ id }) => id)
        .sort();
    expect(ids(null)).toEqual(["24h", "dia", "dudosa"]);
    expect(ids(at("23:00"))).toEqual(["24h"]);
    expect(ids(at("12:00"))).toEqual(["24h", "dia"]);
  });
});
