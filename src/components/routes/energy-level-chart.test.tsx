import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { FuelProfilePoint } from "@/domain/trip-plan/itinerary";
import { EnergyLevelChart } from "./energy-level-chart";

const point = (
  distanceKm: number,
  fuel: number,
  event: FuelProfilePoint["event"],
  stop: number | null = null,
): FuelProfilePoint => ({
  distanceMeters: distanceKm * 1000,
  fuel,
  event,
  stop,
  rangeMeters: 0,
});

const render = (profile: FuelProfilePoint[]) =>
  renderToStaticMarkup(
    <EnergyLevelChart
      profile={profile}
      capacity={100}
      reserve={10}
      unit="%"
      storageName="batería"
    />,
  );

describe("etiqueta de la reserva en el gráfico de nivel", () => {
  it("se mantiene a la derecha si la llegada queda lejos de la reserva", () => {
    const html = render([
      point(0, 80, "origin"),
      point(600, 60, "destination"),
    ]);
    expect(html).toContain('data-reserve-label="end"');
    expect(html).not.toContain("paint-order");
  });

  it("pasa a la izquierda cuando la llegada coincide con la reserva", () => {
    const html = render([
      point(0, 75, "origin"),
      point(200, 20, "arrival", 1),
      point(200, 100, "departure", 1),
      point(600, 10, "destination"),
    ]);
    expect(html).toContain('data-reserve-label="start"');
    expect(html).not.toContain("paint-order");
  });

  it("conserva la etiqueta legible si la línea pasa por ambos extremos", () => {
    const html = render([
      point(0, 15, "origin"),
      point(300, 90, "destination"),
      point(600, 12, "destination"),
    ]);
    expect(html).toContain('data-reserve-label="end"');
    expect(html).toContain('paint-order="stroke"');
  });
});

describe("resumen accesible del gráfico de nivel", () => {
  it("enumera cada parada con el número de la lista y el mapa", () => {
    const html = render([
      point(0, 75, "origin"),
      point(200, 20, "arrival", 1),
      point(200, 100, "departure", 1),
      point(600, 30, "destination"),
    ]);
    expect(html).toContain(
      "Parada 1, a 200,0 km de la salida: de 20,0 % a 100,0 %.",
    );
    expect(html).toMatch(/font-extrabold">1<\/text>/);
  });
});
