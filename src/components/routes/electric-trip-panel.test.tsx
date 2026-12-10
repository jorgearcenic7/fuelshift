import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { planElectricTrip } from "@/domain/electric-trip-plan/planner";
import { connector, vehicle } from "@/domain/electric-trip-plan/test-fixtures";
import { fakeRoad, pointAt } from "@/domain/trip-plan/test-road";
import { ElectricTripDetails, ElectricTripHeadline } from "./trip-plan-panel";

async function electricViewFixture(direct = false) {
  const result = await planElectricTrip(fakeRoad(90).provider, {
    origin: pointAt(0),
    destination: pointAt(90),
    sites: [
      { id: "S1", location: pointAt(10, 0.5), connectors: [connector()] },
    ],
    vehicle: vehicle({ usableCapacityKwh: 20, chargeSeconds10To80: 600 }),
    conditions: { initialStateOfCharge: direct ? 1 : 0.3, includeAc: false },
    tariffs: [],
    generation: "fixture-generation",
    retrievedAt: "2026-12-07T10:00:00Z",
  });
  if (!("plan" in result) || !result.plan.strategies.fastest)
    throw new Error(JSON.stringify(result));
  return { plan: result.plan, selected: result.plan.strategies.fastest };
}

describe("panel eléctrico compartido", () => {
  it("separa geometría, costes ausentes y supuestos energéticos", async () => {
    const { plan, selected } = await electricViewFixture();
    const headline = renderToStaticMarkup(
      <ElectricTripHeadline alternative={selected} />,
    );
    expect(headline).toContain("coste desconocido");
    expect(headline).toContain("Ruta estimada");
    const html = renderToStaticMarkup(
      <ElectricTripDetails
        plan={plan}
        selected={selected}
        strategy="fastest"
        labels={{
          S1: {
            name: "Recarga sintética",
            municipality: "Prueba",
            address: null,
          },
        }}
        focusedId={null}
        validating={false}
        message=""
        attempt={null}
        onStrategy={() => {}}
        onValidate={() => {}}
        onFocusStop={() => {}}
      />,
    );
    expect(html).toContain("90 %");
    expect(html).toContain("Batería llegada");
    expect(html).toContain("Recarga sintética");
    expect(html).toContain("Económica".toLowerCase());
    expect(html).toContain("disabled");
    expect(html).toContain("Nivel de la batería");
    expect(html).toContain("no se calcula ahorro");
    expect(html).toContain("La económica no se puede calcular");
    expect(html).not.toContain("Más económica");
  });
  it("no confunde compra cero con energía gratuita", async () => {
    const { plan, selected } = await electricViewFixture(true);
    const html = renderToStaticMarkup(
      <ElectricTripDetails
        plan={plan}
        selected={selected}
        strategy="fastest"
        labels={{}}
        focusedId={null}
        validating={false}
        message=""
        attempt={null}
        onStrategy={() => {}}
        onValidate={() => {}}
        onFocusStop={() => {}}
      />,
    );
    expect(html).toContain("también tiene un");
    expect(html).not.toContain("Confirmar con la ruta real");
  });
  it("no muestra la confirmación de otra alternativa al cambiar de estrategia", async () => {
    const { plan, selected } = await electricViewFixture();
    const render = (attempt: {
      key: string;
      strategy: "fastest" | "economic";
    }) =>
      renderToStaticMarkup(
        <ElectricTripDetails
          plan={plan}
          selected={selected}
          strategy="economic"
          labels={{}}
          focusedId={null}
          validating={false}
          message=""
          attempt={{ ...attempt, status: "validated" }}
          onStrategy={() => {}}
          onValidate={() => {}}
          onFocusStop={() => {}}
        />,
      );
    // La seleccionada sigue estimada: ni con otra clave ni con la suya se
    // anuncia una confirmación que no tiene.
    expect(selected.validation).toBe("estimated");
    const other = render({ key: "otra-alternativa", strategy: "fastest" });
    expect(other).not.toContain("Ruta real confirmada");
    expect(other).toContain("Confirmar con la ruta real");
    expect(render({ key: selected.key, strategy: "economic" })).not.toContain(
      "Ruta real confirmada",
    );
  });
});
