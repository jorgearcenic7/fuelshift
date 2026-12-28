import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { energyVocabulary } from "@/domain/routes/energy";
import {
  DEFAULT_SELECTION,
  displayStatus,
  resolveSelection,
} from "@/domain/routes/trip-view";
import type { Station } from "@/domain/stations";
import { planTrip, type AlternativeView } from "@/domain/trip-plan/planner";
import { fakeRoad, roadStation } from "@/domain/trip-plan/test-road";
import type { TripVehicle } from "@/domain/trip-plan/vehicle";
import {
  TripPlanDetails,
  TripPlanHeadline,
  type TripPlanDetailsProps,
} from "./trip-plan-panel";

const NOW = Date.parse("2026-11-29T12:00:00Z");
const vehicle: TripVehicle = {
  fuel: "diesel_a",
  tankCapacity: 40,
  consumptionPer100Km: 7,
  reserve: 5,
  arrivalReserve: 5,
  refuelSeconds: 300,
  maxStops: null,
};
const vocabulary = energyVocabulary("diesel_a");

/** Estaciones sintéticas cada 40 km con precios deterministas. */
function stations(lengthKm: number): Station[] {
  const list: Station[] = [];
  for (let km = 40, i = 0; km < lengthKm; km += 40, i += 1)
    list.push(
      roadStation(
        `E${i}`,
        km,
        1.45 + ((i * 37) % 23) / 100,
        0.3 + (i % 3) * 0.4,
      ),
    );
  return list;
}

async function fixture(
  lengthKm: number,
  initialFuel: number,
  pricesRetrievedAt = "2026-11-29T08:00:00Z",
) {
  const road = fakeRoad(lengthKm);
  const result = await planTrip(road.provider, {
    stations: stations(lengthKm),
    origin: road.origin,
    destination: road.destination,
    vehicle,
    conditions: { initialFuel },
    pricesRetrievedAt,
    now: NOW,
    budget: { maxCredits: 120, maxValidations: 2 },
  });
  if (result.status !== "ok") throw new Error(result.status);
  const plan = result.plan;
  return { plan, selected: resolveSelection(plan, DEFAULT_SELECTION)! };
}

function render(
  plan: TripPlanDetailsProps["plan"],
  selected: AlternativeView<Station>,
  validationNotice: TripPlanDetailsProps["validationNotice"] = null,
) {
  return renderToStaticMarkup(
    <TripPlanDetails
      plan={plan}
      selection={DEFAULT_SELECTION}
      selected={selected}
      status={displayStatus(selected, null)}
      attempt={null}
      validating={false}
      validationNotice={validationNotice}
      vocabulary={vocabulary}
      tankCapacity={vehicle.tankCapacity}
      extraMinutes={15}
      advice={null}
      originName="Origen de prueba"
      destinationName="Destino de prueba"
      focusedStationId={null}
      onSelectStrategy={() => {}}
      onSelectAlternative={() => {}}
      onExtraMinutesChange={() => {}}
      onValidate={() => {}}
      fillTank={false}
      minPurchase={10}
      onFillTankChange={() => {}}
      onFocusStop={() => {}}
    />,
  );
}

const count = (html: string, pattern: RegExp) =>
  html.match(new RegExp(pattern, "g"))?.length ?? 0;

describe("panel del viaje de combustión", () => {
  it("compara las estrategias y numera las paradas en el orden del recorrido", async () => {
    const { plan, selected } = await fixture(900, 12);
    const stops = selected.itinerary.stops.length;
    expect(stops).toBeGreaterThan(1);
    const html = render(plan, selected);
    // Cada tarjeta de estrategia lleva duración, distancia, paradas, pago y llegada.
    expect(plan.front.length).toBeGreaterThan(1);
    expect(count(html, /type="radio"/)).toBe(3);
    expect(html).toContain("llegas con");
    expect(html).toContain("no un óptimo garantizado");
    expect(count(html, /data-trip-stop=/)).toBe(stops);
    const badges = [
      ...html.matchAll(/trip-stop-badge num" data-small="false">(\d+)</g),
    ].map((m) => m[1]);
    expect(badges).toEqual(
      Array.from({ length: stops }, (_, i) => String(i + 1)),
    );
    // Tiempo de conducción, desvíos y paradas por separado.
    expect(html).toContain("Conducción");
    expect(html).toContain("Desvíos");
    // Compras frente a coste completo, con su supuesto.
    expect(html).toContain("Comprada en las paradas");
    expect(html).toContain("Coste energético completo");
    expect(html).toContain("precio medio de las compras de este viaje");
    // Nombres y direcciones completos, sin recortes.
    expect(html).not.toContain("truncate");
    // Enlaces externos con aviso de los datos que reciben.
    expect(count(html, /rel="noopener noreferrer"/)).toBe(3);
    expect(html).toContain("servicio externo");
    expect(html).toContain(`de las ${stops} paradas y del destino`);
    expect(html).toContain(
      "Waze y Apple Maps solo reciben las de la primera parada",
    );
    expect(html).not.toContain("Precios con más de 48 horas");
  });

  it("primero paradas, confirmar y navegar; el resto en plegables cerrados", async () => {
    const { plan, selected } = await fixture(900, 12);
    const html = render(plan, selected);
    const order = [
      "data-trip-stop=",
      "Confirmar con la ruta real",
      "Ir con Google Maps",
      "Otras opciones",
      "Depósito y descansos",
      "Coste y cómo se calcula",
    ].map((text) => html.indexOf(text));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(count(html, /<details class="trip-disclosure"/)).toBe(3);
    expect(html).not.toContain('<details class="trip-disclosure" open');
    // Logotipo o monograma de la marca en cada parada.
    expect(count(html, /data-trip-stop=/)).toBe(
      selected.itinerary.stops.length,
    );
  });

  it("tras el límite por minuto, el botón espera con cuenta atrás y sin aviso grande", async () => {
    const { plan, selected } = await fixture(900, 12);
    const html = render(plan, selected, {
      tone: "warning",
      title: "Límite temporal de búsquedas",
      message: "Has hecho varias búsquedas seguidas.",
      retryAfterSeconds: 60,
    });
    expect(html).toContain("Confirmar en 60 s");
    expect(html).toContain("data-rate-limited");
    expect(html).not.toContain("Has hecho varias búsquedas seguidas.");
  });

  it("sin repostajes no presenta el combustible consumido como gratuito", async () => {
    const { plan, selected } = await fixture(300, 35);
    expect(selected.itinerary.stops).toHaveLength(0);
    const html = render(plan, selected);
    expect(count(html, /data-trip-stop=/)).toBe(0);
    expect(html).toContain("Sin compras");
    expect(html).toContain("Sin valorar");
    expect(html).toContain("Sin compras en el viaje no hay un precio");
    expect(html).toContain("recibe las coordenadas de la salida y del destino");
    expect(html).not.toContain("0,00 €");
    const headline = renderToStaticMarkup(
      <TripPlanHeadline
        alternative={selected}
        status={displayStatus(selected, null)}
        vocabulary={vocabulary}
      />,
    );
    expect(headline).toContain("Sin repostajes");
    expect(headline).toContain("Llegas con");
  });

  it("propone descansos aparte y explica los supuestos de tiempo (ADR 0016)", async () => {
    // 300 km a 100 km/h sin paradas: 3 h al volante, un descanso en ruta.
    const { plan, selected } = await fixture(300, 35);
    expect(selected.itinerary.rests).toHaveLength(1);
    const html = render(plan, selected);
    expect(html).toContain("data-trip-rests");
    expect(html).toContain("Con descansos");
    expect(html).toContain("en ruta");
    expect(html).toContain("La DGT recomienda parar cada 2 horas o 200 km");
    expect(html).toContain("tráfico típico");
    expect(html).toContain("más el llenado a 35 L/min");

    const short = await fixture(120, 35);
    expect(render(short.plan, short.selected)).not.toContain("data-trip-rests");
  });

  it("un itinerario inviable no ofrece enlaces de navegación", async () => {
    const { plan, selected } = await fixture(900, 12);
    const infeasible = {
      ...selected,
      itinerary: { ...selected.itinerary, validation: "infeasible" as const },
    };
    const html = render(plan, infeasible);
    expect(html).not.toContain("Empezar a navegar");
    expect(html).toContain("Con la ruta real no se cumple");
  });

  it("avisa de precios con más de 48 horas", async () => {
    const { plan, selected } = await fixture(900, 12, "2026-11-20T08:00:00Z");
    expect(plan.freshness.stale).toBe(true);
    const html = render(plan, selected);
    expect(html).toContain("Precios con más de 48 horas");
    expect(html).toContain("Tienen más de 48 horas.");
    const headline = renderToStaticMarkup(
      <TripPlanHeadline
        alternative={selected}
        status="estimated"
        vocabulary={vocabulary}
      />,
    );
    expect(headline).toMatch(/\d repostajes/);
    expect(headline).toContain("Pagas");
  });
});
