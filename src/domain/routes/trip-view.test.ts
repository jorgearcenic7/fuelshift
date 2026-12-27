import { describe, expect, it } from "vitest";

import { RoutingError } from "@/domain/refuel/road-routing";
import type { Station } from "@/domain/stations";
import {
  planTrip,
  replanLocally,
  validateAlternative,
  type TripPlan,
  type TripPlanResult,
} from "@/domain/trip-plan/planner";
import { fakeRoad, roadStation } from "@/domain/trip-plan/test-road";
import type { TripVehicle } from "@/domain/trip-plan/vehicle";
import { energyVocabulary, formatQuantity } from "./energy";
import {
  alternativeForStrategy,
  canValidate,
  DEFAULT_SELECTION,
  describeInfeasibility,
  describeCoverage,
  describeFullEnergyCost,
  describeNavigationHandoff,
  describePracticalRecommendation,
  describeSaving,
  describeSmallStopAdvice,
  describeValidation,
  displayStatus,
  fullEnergyCost,
  GOOGLE_MAPS_MOBILE_WAYPOINTS,
  googleMapsDirectionsUrl,
  practicalRecommendation,
  PRACTICAL_MAX_EXTRA_OUTLAY,
  PRACTICAL_MAX_EXTRA_SECONDS,
  remainingValidations,
  resolveSelection,
  smallStopAdvice,
  tripPlanToGeoJSON,
  valueEnergyBalance,
  wazeUrl,
} from "./trip-view";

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

/** Estaciones cada `stepKm` con precios que oscilan de forma determinista. */
function stationsEvery(lengthKm: number, stepKm: number): Station[] {
  const stations: Station[] = [];
  for (let km = stepKm, i = 0; km < lengthKm; km += stepKm, i += 1) {
    stations.push(
      roadStation(
        `E${i}`,
        km,
        1.45 + ((i * 37) % 23) / 100,
        0.3 + (i % 3) * 0.4,
      ),
    );
  }
  return stations;
}

function ok(result: TripPlanResult<Station>): TripPlan<Station> {
  if (result.status !== "ok") throw new Error(`Resultado ${result.status}`);
  return result.plan;
}

async function plan(lengthKm: number, initialFuel: number, stepKm = 40) {
  const road = fakeRoad(lengthKm);
  const result = await planTrip(road.provider, {
    stations: stationsEvery(lengthKm, stepKm),
    origin: road.origin,
    destination: road.destination,
    vehicle,
    conditions: { initialFuel },
    pricesRetrievedAt: "2026-11-29T08:00:00Z",
    now: NOW,
    budget: { maxCredits: 120, maxValidations: 2 },
  });
  return { road, result };
}

describe("viaje sin repostajes", () => {
  it("muestra la ruta directa confirmada, sin paradas ni confirmación pendiente", async () => {
    const { result } = await plan(300, 35);
    const trip = ok(result);
    const selected = resolveSelection(trip, DEFAULT_SELECTION)!;
    expect(selected.itinerary.stops).toHaveLength(0);
    expect(displayStatus(selected, null)).toBe("confirmed");
    expect(canValidate(selected)).toBe(false);
    const map = tripPlanToGeoJSON(trip, selected);
    expect(map.features.map((f) => f.properties.kind)).toEqual([
      "route",
      "origin",
      "destination",
    ]);
  });
});

describe("viaje con varias paradas", () => {
  it("elige la equilibrada por defecto y numera las paradas en orden", async () => {
    const { result } = await plan(900, 12);
    const trip = ok(result);
    const selected = resolveSelection(trip, DEFAULT_SELECTION)!;
    expect(selected.strategies).toContain("balanced");
    expect(selected.itinerary.stops.length).toBeGreaterThanOrEqual(2);
    expect(displayStatus(selected, null)).toBe("estimated");
    expect(canValidate(selected)).toBe(true);

    const map = tripPlanToGeoJSON(trip, selected);
    const stops = map.features.flatMap((f) =>
      f.properties.kind === "stop" ? [f.properties.position] : [],
    );
    expect(stops).toEqual(selected.itinerary.stops.map((_, i) => i + 1));
    // Sin confirmar, el trazado es la ruta directa del proveedor.
    const route = map.features[0];
    expect(route.properties).toEqual({ kind: "route", confirmed: false });
    expect(route.geometry.coordinates).toHaveLength(trip.route.geometry.length);
    // Las paradas de otras estrategias no repiten las de la elegida.
    const shown = new Set(selected.itinerary.stops.map((s) => s.stationId));
    for (const feature of map.features) {
      if (feature.properties.kind === "alt-stop") {
        expect(shown.has(feature.properties.stationId)).toBe(false);
      }
    }
  });

  it("cambia de estrategia y vuelve a la equilibrada si la fijada desaparece", async () => {
    const { result } = await plan(900, 12);
    const trip = ok(result);
    const cheapest = resolveSelection(trip, {
      kind: "strategy",
      strategy: "cheapest",
    })!;
    expect(cheapest).toBe(alternativeForStrategy(trip, "cheapest"));
    const fallback = resolveSelection(trip, {
      kind: "alternative",
      key: "no-existe",
    });
    expect(fallback).toBe(alternativeForStrategy(trip, "balanced"));
  });

  it("recalcula en local el tiempo extra y el combustible inicial sin consultas", async () => {
    const { road, result } = await plan(900, 12);
    const trip = ok(result);
    const before = { ...road.calls };
    const strict = ok(replanLocally(trip.session, { extraSeconds: 0 }));
    const fastest = alternativeForStrategy(strict, "fastest")!;
    expect(
      alternativeForStrategy(strict, "balanced")!.itinerary.totalSeconds,
    ).toBeLessThanOrEqual(fastest.itinerary.totalSeconds + 1);
    ok(replanLocally(trip.session, { conditions: { initialFuel: 30 } }));
    expect(road.calls).toEqual(before);
  });

  it("confirma con la ruta real y dibuja su trazado", async () => {
    const { road, result } = await plan(900, 12);
    const trip = ok(result);
    const selected = resolveSelection(trip, DEFAULT_SELECTION)!;
    const outcome = await validateAlternative(
      road.provider,
      trip,
      selected.itinerary.key,
      { strategy: "balanced" },
    );
    expect(["validated", "reoptimized"]).toContain(outcome.status);
    expect(describeValidation(outcome as never) === null).toBe(
      outcome.status === "validated",
    );
    const confirmed = resolveSelection(outcome.plan, DEFAULT_SELECTION)!;
    expect(displayStatus(confirmed, null)).toBe("confirmed");
    expect(remainingValidations(outcome.plan)).toBeLessThan(2);
    const map = tripPlanToGeoJSON(outcome.plan, confirmed);
    expect(map.features[0].properties).toEqual({
      kind: "route",
      confirmed: true,
    });
  });
});

describe("autonomía insuficiente", () => {
  it("explica que un hueco supera la autonomía", async () => {
    const { result } = await plan(900, 12, 400);
    expect(result.status).toBe("infeasible");
    if (result.status !== "infeasible") return;
    const notice = describeInfeasibility(result.reasons);
    expect(notice.title).toBe("Autonomía insuficiente");
    expect(notice.message.length).toBeGreaterThan(10);
  });

  it("separa los motivos de autonomía del resto", () => {
    expect(describeInfeasibility(["inconsistent-legs"]).title).toBe(
      "Viaje no viable",
    );
    expect(
      describeInfeasibility(["initial-fuel-below-reserve"]).message,
    ).toMatch(/reserva/);
  });
});

describe("estados y avisos", () => {
  it("distingue confirmando, pendiente, superada e inviable", async () => {
    const { result } = await plan(900, 12);
    const selected = resolveSelection(ok(result), DEFAULT_SELECTION)!;
    expect(displayStatus(selected, { phase: "running" })).toBe("validating");
    expect(
      displayStatus(selected, {
        phase: "failed",
        notice: { tone: "warning", title: "x", message: "y" },
      }),
    ).toBe("pending");
    expect(
      displayStatus({ ...selected, confirmation: "superseded" }, null),
    ).toBe("superseded");
    expect(
      displayStatus(
        {
          ...selected,
          itinerary: { ...selected.itinerary, validation: "infeasible" },
        },
        null,
      ),
    ).toBe("infeasible");
  });

  it("explica los fallos de confirmación sin presentarlos como confirmados", async () => {
    const { result } = await plan(900, 12);
    const trip = ok(result);
    const base = { plan: trip, validated: [] as string[] };
    expect(
      describeValidation({
        ...base,
        status: "budget-exhausted",
        reason: "validations",
      })?.title,
    ).toBe("Sin confirmaciones disponibles");
    expect(
      describeValidation({
        ...base,
        status: "not-evaluated",
        reason: "provider-error",
        error: new RoutingError("quota-exceeded", "cuota"),
      })?.title,
    ).toBe("Cuota diaria agotada");
    expect(
      describeValidation({
        ...base,
        status: "not-evaluated",
        reason: "provider-error",
        error: new RoutingError("rate-limited", "límite"),
      })?.title,
    ).toBe("Límite temporal de búsquedas");
    // Worker anterior a la ADR 0008: rechaza `vias` con 400, sin coste.
    expect(
      describeValidation({
        ...base,
        status: "not-evaluated",
        reason: "provider-error",
        error: new RoutingError("invalid-request", "400"),
      })?.message,
    ).toMatch(/estimación/);
    expect(
      describeValidation({
        ...base,
        status: "not-evaluated",
        reason: "provider-error",
        error: new RoutingError("aborted", "cancelada"),
      }),
    ).toBeNull();
  });

  it("no inventa ahorros no comparables", () => {
    expect(
      describeSaving({
        kind: "unavailable",
        reason: "different-arrival-fuel",
        arrivalDifference: 2,
      }).value,
    ).toBeNull();
    expect(
      describeSaving({ kind: "comparable", euros: 4.2, estimated: true }),
    ).toMatchObject({ value: "4.20", tone: "positive" });
    expect(
      describeSaving({ kind: "comparable", euros: 0.001, estimated: false })
        .value,
    ).toBeNull();
  });
});

describe("ahorro estimado", () => {
  it("lo indica siempre que el plan o la referencia sean estimados", () => {
    expect(
      describeSaving({ kind: "comparable", euros: 4.2, estimated: true }),
    ).toMatchObject({ label: "Ahorro estimado", estimated: true });
    expect(
      describeSaving({ kind: "comparable", euros: -1.5, estimated: true }),
    ).toMatchObject({ label: "Gasto adicional estimado", tone: "negative" });
    expect(
      describeSaving({ kind: "comparable", euros: 4.2, estimated: false }),
    ).toMatchObject({ label: "Ahorro", estimated: false });
  });

  it("un itinerario confirmado frente a una referencia estimada sigue siendo estimado", async () => {
    const { result } = await plan(900, 12);
    const trip = ok(result);
    for (const alternative of trip.alternatives) {
      if (alternative.saving.kind !== "comparable") continue;
      const described = describeSaving(alternative.saving);
      // El texto nunca omite «estimado» si el cálculo lo es.
      expect(described.estimated).toBe(alternative.saving.estimated);
      if (alternative.saving.estimated && described.value !== null) {
        expect(described.label).toMatch(/estimado$/);
      }
    }
  });
});

describe("repostajes pequeños", () => {
  it("señala las paradas pequeñas y propone otra alternativa con su sobrecoste", async () => {
    const { result } = await plan(900, 12);
    const trip = ok(result);
    const selected = resolveSelection(trip, DEFAULT_SELECTION)!;
    // Con un umbral enorme todas las paradas son pequeñas.
    const advice = smallStopAdvice(trip, selected, 1000);
    expect(advice?.positions).toEqual(
      selected.itinerary.stops.map((s) => s.position),
    );
    expect(advice).not.toBeNull();
    // Solo se propone otra alternativa si tiene menos paradas pequeñas.
    if (advice!.suggestion) {
      const other = advice!.suggestion.alternative.itinerary;
      expect(other.key).not.toBe(selected.itinerary.key);
      expect(
        other.stops.filter((stop) => stop.purchase < 1000).length,
      ).toBeLessThan(advice!.positions.length);
    }
    expect(smallStopAdvice(trip, selected, null)).toBeNull();
  });
});

describe("recomendación sin repostajes pequeños", () => {
  const alternative = (
    key: string,
    purchases: number[],
    outlay: number,
    totalSeconds: number,
    validation = "estimated",
  ) => ({
    itinerary: {
      key,
      outlay,
      totalSeconds,
      validation,
      stops: purchases.map((purchase, i) => ({ purchase, position: i + 1 })),
    },
    strategies: key === "equilibrada" ? ["balanced"] : ["fewest-stops"],
  });
  const tripWith = (...front: ReturnType<typeof alternative>[]) =>
    ({ front, alternatives: front }) as unknown as TripPlan<Station>;
  const balanced = alternative("equilibrada", [0.5, 38], 60, 30_000);

  it("evita la parada mínima si el coste y el tiempo son parecidos", () => {
    const result = practicalRecommendation(
      tripWith(balanced, alternative("cómoda", [39], 60.7, 29_700)),
      10,
    )!;
    expect(result.alternative.itinerary.key).toBe("cómoda");
    expect(result.avoidedPurchase).toBe(0.5);
    expect(
      describePracticalRecommendation(result, energyVocabulary("diesel_a")),
    ).toMatch(/solo 0,5 L\. Pagas 0,70\s€ más y tardas 5 min menos\.$/);
  });

  it.each([
    ["cuesta demasiado", 60 + PRACTICAL_MAX_EXTRA_OUTLAY + 0.01, 30_000, ""],
    ["tarda demasiado", 60, 30_001 + PRACTICAL_MAX_EXTRA_SECONDS, ""],
    ["no es viable", 60, 30_000, "infeasible"],
  ])("mantiene la equilibrada si la otra %s", (_, outlay, seconds, state) => {
    const other = alternative("cómoda", [39], outlay, seconds, state);
    expect(practicalRecommendation(tripWith(balanced, other), 10)).toBeNull();
  });

  it("no actúa con la preferencia desactivada ni sin paradas pequeñas", () => {
    const other = alternative("cómoda", [39], 60, 30_000);
    expect(practicalRecommendation(tripWith(balanced, other), null)).toBeNull();
    const full = alternative("equilibrada", [20, 38], 60, 30_000);
    expect(practicalRecommendation(tripWith(full, other), 10)).toBeNull();
  });
});

describe("navegación externa", () => {
  it("construye enlaces con las paradas en orden", () => {
    const url = new URL(
      googleMapsDirectionsUrl(
        { latitude: 40.4168, longitude: -3.7038 },
        [
          { latitude: 41.1, longitude: -2.2 },
          { latitude: 41.6, longitude: -0.9 },
        ],
        { latitude: 41.3874, longitude: 2.1686 },
      ),
    );
    expect(url.origin).toBe("https://www.google.com");
    expect(url.searchParams.get("origin")).toBe("40.41680,-3.70380");
    expect(url.searchParams.get("waypoints")).toBe(
      "41.10000,-2.20000|41.60000,-0.90000",
    );
    expect(url.searchParams.get("travelmode")).toBe("driving");
    expect(wazeUrl({ latitude: 41.1, longitude: -2.2 })).toBe(
      "https://waze.com/ul?ll=41.10000%2C-2.20000&navigate=yes",
    );
  });
});

describe("vocabulario energético", () => {
  it("habla de repostajes en la unidad del combustible", () => {
    expect(energyVocabulary("diesel_a")).toMatchObject({
      source: "combustion",
      unit: "L",
      stopName: "repostaje",
    });
    expect(formatQuantity(12.34, "L")).toBe("12,3 L");
    expect(formatQuantity(-0.01, "kg")).toBe("0,0 kg");
  });
});

describe("textos del aviso de repostajes pequeños", () => {
  type Advice = Parameters<typeof describeSmallStopAdvice>[0];
  const alternative = {} as NonNullable<Advice["suggestion"]>["alternative"];

  it("enumera las paradas en español", () => {
    expect(
      describeSmallStopAdvice({ positions: [3], suggestion: null }).title,
    ).toBe("La parada 3 compra poco.");
    expect(
      describeSmallStopAdvice({ positions: [1, 2, 3], suggestion: null }).title,
    ).toBe("Las paradas 1, 2 y 3 compran poco.");
  });

  it("no promete eliminarlas todas si la alternativa conserva alguna", () => {
    const text = describeSmallStopAdvice({
      positions: [2, 3],
      suggestion: {
        alternative,
        extraOutlay: 0.21,
        extraSeconds: 360,
        smallStops: 1,
      },
    });
    expect(text.detail).toBe(
      "Una alternativa con menos repostajes pequeños cuesta 0,21 € más y tarda 6 min más.",
    );
    expect(text.action).toBe(
      "Ver la alternativa con menos repostajes pequeños",
    );
  });

  it("dice «sin» solo cuando la alternativa no tiene ninguno", () => {
    const text = describeSmallStopAdvice({
      positions: [3],
      suggestion: {
        alternative,
        extraOutlay: 0.21,
        extraSeconds: -240,
        smallStops: 0,
      },
    });
    expect(text.detail).toBe(
      "Una alternativa sin repostajes pequeños cuesta 0,21 € más y tarda 4 min menos.",
    );
    expect(text.action).toBe("Ver la alternativa sin repostajes pequeños");
  });

  it("no muestra «0 € más» si la alternativa es más barata", () => {
    const cheaper = describeSmallStopAdvice({
      positions: [3],
      suggestion: {
        alternative,
        extraOutlay: -0.4,
        extraSeconds: 0,
        smallStops: 0,
      },
    });
    expect(cheaper.detail).toContain("cuesta 0,40 € menos");
    const same = describeSmallStopAdvice({
      positions: [3],
      suggestion: {
        alternative,
        extraOutlay: 0.001,
        extraSeconds: 0,
        smallStops: 0,
      },
    });
    expect(same.detail).toContain("cuesta lo mismo");
  });

  it("sin alternativa, lo dice y recuerda que el aviso se puede desactivar", () => {
    const text = describeSmallStopAdvice({ positions: [3], suggestion: null });
    expect(text.action).toBeNull();
    expect(text.detail).toContain("con menos repostajes pequeños");
    expect(text.detail).toContain("desactivar el aviso");
  });
});

describe("cobertura provincial", () => {
  it("no avisa si se cargaron todas", () => {
    expect(describeCoverage([])).toBeNull();
  });

  it("avisa con las provincias que faltan", () => {
    const notice = describeCoverage(["Lugo: HTTP 503", "Soria: contrato"]);
    expect(notice).toMatchObject({
      tone: "warning",
      title: "Cobertura incompleta",
    });
    expect(notice!.message).toContain("2 provincias (Lugo, Soria)");
    expect(notice!.message).toContain("solo compara las gasolineras");
  });

  it("resume listas largas", () => {
    const notice = describeCoverage(["A: x", "B: x", "C: x", "D: x", "E: x"]);
    expect(notice!.message).toContain("(A, B, C y 2 más)");
  });
});

describe("coste energético completo", () => {
  const diesel = energyVocabulary("diesel_a");
  const electric = energyVocabulary("electric");

  it("coincide con lo pagado si sales y llegas con la misma energía", () => {
    const cost = valueEnergyBalance(
      { consumed: 30, purchased: 30, fromInitial: 0 },
      45,
    );
    expect(cost).toMatchObject({
      kind: "known",
      euros: 45,
      basis: "purchases",
    });
    expect(describeFullEnergyCost(cost, diesel)).toContain(
      "Coincide con lo pagado",
    );
  });

  it("valora el consumo al precio medio de las compras y lo rotula como estimación", () => {
    const more = valueEnergyBalance(
      { consumed: 40, purchased: 30, fromInitial: 10 },
      45,
    );
    expect(more).toMatchObject({
      kind: "known",
      basis: "average-purchase-price",
      unitPrice: 1.5,
    });
    if (more.kind !== "known") throw new Error("sin valorar");
    expect(more.euros).toBeCloseTo(60, 9);
    const text = describeFullEnergyCost(more, diesel);
    expect(text).toMatch(/^Estimación: los 40,0 L consumidos/);
    expect(text).toContain("1,500 €/L");
    expect(text).toContain("Incluye 10,0 L de la energía con la que sales");

    // Llegar con más de lo que se salió abarata el consumo frente a lo pagado.
    const less = valueEnergyBalance(
      { consumed: 20, purchased: 30, fromInitial: -10 },
      45,
    );
    if (less.kind !== "known") throw new Error("sin valorar");
    expect(less.euros).toBeCloseTo(30, 9);
    expect(describeFullEnergyCost(less, diesel)).toContain(
      "llegas con 10,0 L más",
    );
  });

  it("no valora sin compras ni con compras sin precio", () => {
    const none = valueEnergyBalance(
      { consumed: 12, purchased: 0, fromInitial: 12 },
      0,
    );
    expect(none).toMatchObject({ kind: "unknown", reason: "no-purchases" });
    expect(describeFullEnergyCost(none, diesel)).toContain(
      "Sin compras en el viaje",
    );
    const unpriced = valueEnergyBalance(
      { consumed: 30, purchased: 20, fromInitial: 10 },
      null,
    );
    expect(unpriced).toMatchObject({
      kind: "unknown",
      reason: "unpriced-purchases",
    });
    expect(describeFullEnergyCost(unpriced, electric)).toContain(
      "Alguna recarga no tiene una tarifa con precio final",
    );
  });

  it("deriva el coste de un plan de combustión con el balance del motor", async () => {
    const { result } = await plan(900, 12);
    const trip = ok(result);
    for (const alternative of trip.front) {
      const { itinerary } = alternative;
      const cost = fullEnergyCost(alternative);
      expect(cost.balance.consumed).toBe(itinerary.consumed);
      expect(cost.balance.fromInitial).toBeCloseTo(
        itinerary.initialFuel - itinerary.arrivalFuel,
        9,
      );
      if (cost.kind !== "known") throw new Error("sin valorar");
      // Lo mismo que valorar la energía inicial al precio medio pagado.
      const average = itinerary.outlay / itinerary.purchased;
      expect(cost.euros).toBeCloseTo(
        itinerary.outlay + cost.balance.fromInitial * average,
        9,
      );
    }
  });

  it("usa el precio del combustible inicial si el usuario lo indica", async () => {
    const { result } = await plan(900, 12);
    const priced = ok(
      replanLocally(ok(result).session, { initialFuelPricePerUnit: 1.9 }),
    );
    const selected = resolveSelection(priced, DEFAULT_SELECTION)!;
    expect(selected.tripEnergyCost.kind).toBe("known");
    const cost = fullEnergyCost(selected);
    expect(cost).toMatchObject({ kind: "known", basis: "user-price" });
    if (cost.kind !== "known" || selected.tripEnergyCost.kind !== "known")
      throw new Error("sin valorar");
    expect(cost.euros).toBe(selected.tripEnergyCost.euros);
  });

  it("sin repostajes no inventa un precio para el combustible consumido", async () => {
    const { result } = await plan(300, 35);
    const selected = resolveSelection(ok(result), DEFAULT_SELECTION)!;
    expect(fullEnergyCost(selected)).toMatchObject({
      kind: "unknown",
      reason: "no-purchases",
    });
  });
});

describe("datos que recibe cada servicio de navegación", () => {
  it("lo dice antes de abrirlo y avisa del límite móvil de Google Maps", () => {
    expect(describeNavigationHandoff(0)).toEqual({
      google: "Google Maps recibe las coordenadas de la salida y del destino.",
      waze: "Waze y Apple Maps solo reciben las del destino.",
      limit: null,
    });
    expect(describeNavigationHandoff(1).google).toContain(", de la parada");
    expect(describeNavigationHandoff(GOOGLE_MAPS_MOBILE_WAYPOINTS).limit).toBe(
      null,
    );
    const many = describeNavigationHandoff(4);
    expect(many.google).toContain("de las 4 paradas");
    expect(many.waze).toContain("primera parada");
    expect(many.limit).toContain("como máximo 3 paradas intermedias");
  });
});
