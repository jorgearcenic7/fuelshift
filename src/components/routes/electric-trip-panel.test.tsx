import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { planElectricTrip } from "@/domain/electric-trip-plan/planner";
import {
  connector,
  tariff,
  vehicle,
} from "@/domain/electric-trip-plan/test-fixtures";
import { fakeRoad, pointAt } from "@/domain/trip-plan/test-road";
import { ElectricTripDetails, ElectricTripHeadline } from "./trip-plan-panel";

async function electricViewFixture(
  direct = false,
  options: { tariffs?: boolean; retrievedAt?: string } = {},
) {
  const result = await planElectricTrip(fakeRoad(90).provider, {
    origin: pointAt(0),
    destination: pointAt(90),
    sites: [
      { id: "S1", location: pointAt(10, 0.5), connectors: [connector()] },
    ],
    vehicle: vehicle({ usableCapacityKwh: 20, chargeSeconds10To80: 600 }),
    conditions: { initialStateOfCharge: direct ? 1 : 0.3, includeAc: false },
    tariffs: options.tariffs ? [tariff()] : [],
    generation: "fixture-generation",
    retrievedAt: options.retrievedAt ?? "2026-12-07T10:00:00Z",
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
  it("ordena paradas, tiempos, costes y enlaces externos", async () => {
    const { plan, selected } = await electricViewFixture(false, {
      tariffs: true,
      retrievedAt: new Date().toISOString(),
    });
    expect(selected.stops).toHaveLength(1);
    const html = render(plan, selected, {
      originName: "Origen de prueba",
      destinationName: "Destino de prueba",
    });
    // Tarjetas comparables: distancia, recargas, pago y batería al llegar.
    expect(html).toContain("1 recarga");
    expect(html).toContain("llegas con");
    // Secuencia numerada con el mismo número que el marcador del mapa.
    expect(html).toContain("Salida · Origen de prueba");
    expect(html).toContain("Llegada · Destino de prueba");
    expect(html).toMatch(/trip-stop-badge num">1</);
    expect(html).toContain('aria-pressed="false"');
    expect(html.match(/data-trip-stop=/g)).toHaveLength(1);
    // Conducción, desvíos y recarga por separado.
    expect(html).toContain("Conducción");
    expect(html).toContain("Desvíos");
    expect(html).toContain("de maniobra y pago");
    // Compras frente a coste completo estimado, con su supuesto.
    expect(html).toContain("Comprada en las paradas");
    expect(html).toContain("Coste energético completo (estimado)");
    expect(html).toContain("por kWh cargado en la batería");
    expect(html).toContain("no se calcula ahorro");
    // Navegación externa con los datos que recibe.
    expect(html.match(/rel="noopener noreferrer"/g)).toHaveLength(2);
    expect(html).toContain("de la parada y del destino");
    expect(html).not.toContain("Catálogo de cargadores con más de 48 horas");
  });
  it("avisa del catálogo antiguo y de la tarifa desconocida", async () => {
    const { plan, selected } = await electricViewFixture(false, {
      retrievedAt: "2020-01-01T00:00:00Z",
    });
    const html = render(plan, selected);
    expect(html).toContain("Catálogo de cargadores con más de 48 horas");
    expect(html).toContain("Desconocido: no hay una tarifa con precio final");
    expect(html).toContain("Sin valorar");
    expect(html).toContain(
      "Alguna recarga no tiene una tarifa con precio final",
    );
  });
  it("sin recargas no valora la batería inicial como gratuita", async () => {
    const { plan, selected } = await electricViewFixture(true, {
      tariffs: true,
    });
    const html = render(plan, selected);
    expect(html).toContain("Sin compras");
    expect(html).toContain("Sin valorar");
    expect(html).toContain("Waze solo recibe las del destino.");
    expect(html).not.toContain("Conducción");
  });
});

function render(
  plan: Awaited<ReturnType<typeof electricViewFixture>>["plan"],
  selected: Awaited<ReturnType<typeof electricViewFixture>>["selected"],
  names: { originName?: string; destinationName?: string } = {},
) {
  return renderToStaticMarkup(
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
      {...names}
    />,
  );
}
