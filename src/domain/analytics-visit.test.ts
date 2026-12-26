import { describe, expect, it } from "vitest";

import { visitDevice, visitSource } from "./analytics-visit";

const OWN = "fuelshift.pages.dev";

describe("origen y dispositivo de la visita", () => {
  it.each([
    ["", "direct"],
    ["https://www.google.es/", "google"],
    ["https://google.evil.example/", "other"],
    ["https://duckduckgo.com/", "search"],
    ["https://l.instagram.com/?u=privado", "social"],
    ["https://netflix.com/", "other"],
    ["no es una url", "other"],
    [`https://${OWN}/rutas/`, null],
  ])("clasifica %s", (referrer, expected) => {
    expect(visitSource(referrer, OWN)).toBe(expected);
  });

  it("distingue móvil, tableta y ordenador", () => {
    expect(visitDevice(true, 390)).toBe("mobile");
    expect(visitDevice(true, 820)).toBe("tablet");
    expect(visitDevice(false, 400)).toBe("desktop");
  });
});
