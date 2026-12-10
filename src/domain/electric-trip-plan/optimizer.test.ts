import { describe, expect, it } from "vitest";
import {
  ECONOMIC_TOLERANCE_EUROS,
  optimizeElectric,
  evaluateElectricPath,
  selectElectricStrategies,
  type ElectricPath,
} from "./optimizer";
import type { ElectricGraph } from "./planning-types";
import { connector, tariff, vehicle } from "./test-fixtures";
import type { PlanningEdge } from "@/domain/trip-plan/graph";

const edge = (km: number, seconds = km * 36): PlanningEdge => ({
  distanceMeters: km * 1000,
  durationSeconds: seconds,
  source: "estimate",
});
const makeGraph = (km: number, positions: number[]): ElectricGraph => ({
  nodes: positions.map((x, i) => ({
    site: {
      id: `S${i}`,
      location: { latitude: 40, longitude: -4 + x / 100 },
      connectors: [connector({ siteId: `S${i}` })],
    },
    alongKm: x,
    offsetKm: 0,
  })),
  direct: edge(km),
  fromOrigin: positions.map((x) => edge(x)),
  toDestination: positions.map((x) => edge(km - x)),
  between: positions.map((x, i) =>
    positions.map((y, j) => (j > i ? edge(y - x) : null)),
  ),
});
const conditions = { initialStateOfCharge: 0.8, includeAc: false };

describe("optimizador eléctrico acotado", () => {
  it("resuelve sin recarga y conserva inventario, sin valorar el viaje como compras", () => {
    const result = optimizeElectric(
      makeGraph(100, []),
      vehicle(),
      conditions,
      [],
    );
    expect(result.strategies.fastest?.stops).toHaveLength(0);
    expect(result.strategies.fastest?.finalSoc).toBeCloseTo(0.8 - 20 / 60);
    expect(result.strategies.fastest?.initialEnergyUsedKwh).toBe(20);
    expect(result.strategies.fastest?.purchasedCostEuros).toBe(0);
    expect(result.coverage.exhaustive).toBe(false);
  });

  it("encuentra de una a cuatro paradas con validación continua", () => {
    const v = vehicle({ taperAtFull: 1 });
    for (let count = 1; count <= 4; count++) {
      const positions = Array.from({ length: count }, (_, i) => 200 + i * 240);
      const graph = makeGraph(positions.at(-1)! + 230, positions);
      const result = optimizeElectric(
        graph,
        v,
        { ...conditions, initialStateOfCharge: 0.9 },
        [tariff()],
      );
      const best = result.strategies.fastest;
      expect(best, JSON.stringify(result.coverage)).not.toBeNull();
      expect(best?.stops).toHaveLength(count);
      expect(best?.finalSoc).toBeGreaterThanOrEqual(v.reserveStateOfCharge);
      expect(
        evaluateElectricPath(
          graph,
          v,
          { ...conditions, initialStateOfCharge: 0.9 },
          [tariff()],
          {
            sequence: best!.sequence,
            stops: best!.stops.map((s) => ({
              connector: s.connector,
              toSoc: s.session.toSoc,
            })),
          },
        ),
      ).not.toBeNull();
    }
  });

  it("no declara imposibilidad absoluta si necesita más de cuatro paradas", () => {
    const graph = makeGraph(1390, [200, 440, 680, 920, 1160]);
    const result = optimizeElectric(
      graph,
      vehicle(),
      { ...conditions, initialStateOfCharge: 0.9 },
      [],
    );
    expect(result.plans).toHaveLength(0);
    expect(result.coverage.reasons).toContain("max-four-stops");
  });

  it("conserva SOC continuo en llegada: una malla no crea autonomía", () => {
    const v = vehicle();
    const graph = makeGraph(210.0000001, []);
    expect(optimizeElectric(graph, v, conditions, []).plans).toHaveLength(0);
    expect(
      optimizeElectric(makeGraph(209.9999999, []), v, conditions, []).plans,
    ).toHaveLength(1);
    expect(
      evaluateElectricPath(makeGraph(500, [200]), v, conditions, [], {
        sequence: [0],
        stops: [
          {
            connector:
              graph.nodes[0]?.site.connectors[0] ?? connector({ siteId: "S0" }),
            toSoc: 1,
          },
        ],
      }),
    ).toBeNull();
  });

  it("valida la secuencia completa, sin aceptar un objetivo antiguo tras alargar legs", () => {
    const graph = makeGraph(400, [200]);
    const v = vehicle();
    const result = optimizeElectric(graph, v, conditions, [tariff()]);
    const chosen = result.strategies.fastest!;
    const request = {
      sequence: chosen.sequence,
      stops: chosen.stops.map((s) => ({
        connector: s.connector,
        toSoc: s.session.toSoc,
      })),
    };
    expect(
      evaluateElectricPath(graph, v, conditions, [tariff()], request),
    ).not.toBeNull();
    expect(
      evaluateElectricPath(
        { ...graph, toDestination: [edge(300)] },
        v,
        conditions,
        [tariff()],
        request,
      ),
    ).toBeNull();
  });

  it("admite AC exclusivo u optativo, excluye incompatibles, desconocidos e incoherentes", () => {
    const graph = makeGraph(400, [200]);
    const ac = connector({
      siteId: "S0",
      standard: "IEC_62196_T2",
      powerType: "AC_1_PHASE",
      maxPowerKw: 22,
      powerConsistency: "unverified",
    });
    const acGraph = {
      ...graph,
      nodes: [
        {
          ...graph.nodes[0],
          site: { ...graph.nodes[0].site, connectors: [ac] },
        },
      ],
    };
    expect(
      optimizeElectric(acGraph, vehicle(), conditions, []).plans,
    ).toHaveLength(0);
    expect(
      optimizeElectric(
        acGraph,
        vehicle(),
        { ...conditions, includeAc: true },
        [],
      ).plans.length,
    ).toBeGreaterThan(0);
    const acVehicle = vehicle({
      acOnly: true,
      dcMaxPowerKw: null,
      chargeSeconds10To80: null,
      chargeTimeSource: null,
    });
    expect(
      optimizeElectric(acGraph, acVehicle, conditions, []).plans.length,
    ).toBeGreaterThan(0);
    for (const changes of [
      { maxPowerKw: null },
      { powerInconsistent: true, powerConsistency: "inconsistent" as const },
      { standard: "other" },
    ]) {
      const bad = {
        ...graph,
        nodes: [
          {
            ...graph.nodes[0],
            site: {
              ...graph.nodes[0].site,
              connectors: [connector({ siteId: "S0", ...changes })],
            },
          },
        ],
      };
      expect(
        optimizeElectric(bad, vehicle(), conditions, []).plans,
      ).toHaveLength(0);
    }
  });

  it("no filtra opciones sin precio para anunciar económica", () => {
    const graph = makeGraph(400, [180, 200]);
    const partial = tariff({
      scope: {
        kind: "connector",
        siteId: "S0",
        evseId: "E1",
        connectorId: "1",
      },
    });
    const result = optimizeElectric(graph, vehicle(), conditions, [partial]);
    expect(result.strategies.fastest).not.toBeNull();
    expect(result.strategies.economic).toBeNull();
    expect(result.coverage.economicEnabled).toBe(false);
    expect(result.coverage.reasons).toContain("insufficient-tariffs");
    expect(
      optimizeElectric(graph, vehicle(), conditions, [tariff()]).strategies
        .economic,
    ).not.toBeNull();
  });

  it("equilibrada minimiza paradas dentro de +900 s con desempates estables", () => {
    const result = optimizeElectric(
      makeGraph(400, [180, 200]),
      vehicle(),
      conditions,
      [tariff()],
    );
    const base = result.strategies.fastest!;
    const p = (
      key: string,
      time: number,
      count: number,
      price: number,
    ): ElectricPath => ({
      ...base,
      key,
      durationSeconds: time,
      stops: Array(count).fill(base.stops[0]),
      purchasedCostEuros: price,
    });
    const selected = selectElectricStrategies(
      [
        p("two", 1000, 2, 20),
        p("one-b", 1900, 1, 30),
        p("one-a", 1900, 1, 30),
        p("zero", 1901, 0, 0),
      ],
      true,
    );
    expect(selected.fastest?.key).toBe("two");
    expect(selected.balanced?.key).toBe("one-a");
    expect(selected.economic?.key).toBe("zero");
    expect(selected.cheapest?.key).toBe("zero");
    expect(selectElectricStrategies([], true)).toEqual({
      fastest: null,
      balanced: null,
      economic: null,
      cheapest: null,
    });
  });

  // Regresión de producción (Madrid–A Coruña): la económica no debe exigir dos
  // recargas y 41 min más por un céntimo de diferencia en las compras.
  it("prioriza tiempo y paradas entre compras dentro de 0,50 € y conserva el mínimo estricto", () => {
    expect(ECONOMIC_TOLERANCE_EUROS).toBe(0.5);
    const base = optimizeElectric(
      makeGraph(400, [180, 200]),
      vehicle(),
      conditions,
      [tariff()],
    ).strategies.fastest!;
    const p = (
      key: string,
      time: number,
      count: number,
      price: number | null,
    ): ElectricPath => ({
      ...base,
      key,
      durationSeconds: time,
      stops: Array(count).fill(base.stops[0]),
      purchasedCostEuros: price,
    });
    const rapid = p("rapida", 6 * 3600 + 27 * 60, 2, 30.38);
    const strict = p("estricta", 7 * 3600 + 8 * 60, 4, 30.37);
    const selected = selectElectricStrategies([strict, rapid], true);
    expect(selected.fastest?.key).toBe("rapida");
    expect(selected.economic?.key).toBe("rapida");
    expect(selected.cheapest?.key).toBe("estricta");
    expect(selected.cheapest!.purchasedCostEuros).toBeLessThan(
      selected.economic!.purchasedCostEuros!,
    );

    // El límite es inclusivo y se mide desde el mínimo, no encadenado.
    const edge = selectElectricStrategies(
      [p("min", 9000, 3, 30.37), p("borde", 8000, 2, 30.87)],
      true,
    );
    expect(edge.economic?.key).toBe("borde");
    const outside = selectElectricStrategies(
      [
        p("min", 9000, 3, 30.37),
        p("cerca", 8500, 3, 30.8),
        p("fuera", 8000, 2, 30.88),
      ],
      true,
    );
    expect(outside.economic?.key).toBe("cerca");
    expect(outside.cheapest?.key).toBe("min");

    // A igual tiempo dentro del margen, menos paradas; después menor importe.
    const tie = selectElectricStrategies(
      [
        p("cuatro", 9000, 4, 30),
        p("dos", 9000, 2, 30.4),
        p("dos-b", 9000, 2, 30.2),
      ],
      true,
    );
    expect(tie.economic?.key).toBe("dos-b");
    expect(tie.cheapest?.key).toBe("cuatro");

    // Una opción sin precio nunca entra en el margen ni en el mínimo.
    const unpriced = selectElectricStrategies(
      [p("sin-precio", 1000, 1, null), p("con-precio", 9000, 2, 30)],
      true,
    );
    expect(unpriced.economic?.key).toBe("con-precio");
    expect(selectElectricStrategies([rapid], false)).toMatchObject({
      economic: null,
      cheapest: null,
    });
  });

  // Revisión independiente (P1): la económica intermedia no puede perderse
  // aunque otra parada más rápida la sustituya como récord de tiempo.
  describe("conserva alternativas completas para el margen económico", () => {
    // Tres estaciones en el km 150 (50, 100 y 150 kW; 0,30, 0,32 y
    // 0,40 €/kWh) y, opcionalmente, una cuarta obligatoria en el km 300.
    const marginGraph = (second: boolean): ElectricGraph => {
      const km = second ? 450 : 300;
      const offers = [
        [50, 0.3],
        [100, 0.32],
        [150, 0.4],
        ...(second ? [[150, 0.3]] : []),
      ];
      const along = offers.map((_, i) => (i < 3 ? 150 : 300));
      return {
        nodes: offers.map(([kw], i) => ({
          site: {
            id: `S${i}`,
            // Separadas más de 100 m para no activar la distancia mínima.
            location: { latitude: 40 + i * 0.01, longitude: -4 },
            connectors: [connector({ siteId: `S${i}`, maxPowerKw: kw })],
          },
          alongKm: along[i],
          offsetKm: 0,
        })),
        direct: edge(km),
        fromOrigin: along.map((x) => edge(x)),
        toDestination: along.map((x) => edge(km - x)),
        between: along.map((x, i) =>
          along.map((y, j) => (j > i && y > x ? edge(y - x) : null)),
        ),
      };
    };
    const marginTariffs = (count: number) =>
      [0.3, 0.32, 0.4, 0.3].slice(0, count).map((price, i) =>
        tariff({
          id: `t${i}`,
          scope: {
            kind: "connector",
            siteId: `S${i}`,
            evseId: "E1",
            connectorId: "1",
          },
          pricePerKwh: price,
        }),
      );
    const flat = vehicle({
      taperAtFull: 1,
      dcMaxPowerKw: 150,
      chargeSeconds10To80: null,
      chargeTimeSource: null,
    });

    it("con una parada elige la intermedia dentro de 0,50 € y conserva el mínimo estricto", () => {
      const result = optimizeElectric(
        marginGraph(false),
        flat,
        conditions,
        marginTariffs(3),
      );
      const { fastest, economic, cheapest } = result.strategies;
      expect(fastest?.sequence).toEqual([2]);
      expect(fastest?.durationSeconds).toBeCloseTo(11460, 6);
      expect(fastest?.purchasedCostEuros).toBeCloseTo(8, 6);
      expect(cheapest?.sequence).toEqual([0]);
      expect(cheapest?.durationSeconds).toBeCloseTo(12420, 6);
      expect(cheapest?.purchasedCostEuros).toBeCloseTo(6, 6);
      expect(economic?.sequence).toEqual([1]);
      expect(economic?.durationSeconds).toBeCloseTo(11700, 6);
      expect(economic?.purchasedCostEuros).toBeCloseTo(6.4, 6);
    });

    it("con varias paradas tampoco pierde la combinación intermedia", () => {
      const result = optimizeElectric(
        marginGraph(true),
        flat,
        conditions,
        marginTariffs(4),
      );
      const { fastest, economic, cheapest } = result.strategies;
      expect(fastest?.sequence).toEqual([2, 3]);
      expect(cheapest?.sequence).toEqual([0, 3]);
      expect(cheapest?.purchasedCostEuros).toBeCloseTo(16, 6);
      expect(economic?.sequence).toEqual([1, 3]);
      expect(economic?.purchasedCostEuros).toBeCloseTo(16.4, 6);
      expect(economic!.durationSeconds).toBeLessThan(
        cheapest!.durationSeconds - 600,
      );
      // Ningún plan conservado dentro del margen es más rápido que la económica.
      for (const plan of result.plans)
        if (
          plan.purchasedCostEuros! <=
          cheapest!.purchasedCostEuros! + ECONOMIC_TOLERANCE_EUROS
        )
          expect(plan.durationSeconds).toBeGreaterThanOrEqual(
            economic!.durationSeconds,
          );
    });
  });

  it("respeta horarios solo con salida y zona conocidas, ocupación siempre sin verificar", () => {
    const graph = makeGraph(400, [200]);
    graph.nodes[0].site.openingIntervals = [
      { from: "2026-12-07T08:00:00Z", to: "2026-12-07T09:00:00Z" },
    ];
    const unknown = optimizeElectric(graph, vehicle(), conditions, []);
    expect(unknown.strategies.fastest?.stops[0].hours).toBe("unverified");
    expect(unknown.strategies.fastest?.stops[0].occupancy).toBe("unverified");
    expect(
      optimizeElectric(graph, vehicle(), conditions, [], {
        departureTime: "2026-12-07T00:00:00Z",
        timeZone: "Europe/Madrid",
      }).plans,
    ).toHaveLength(0);
    graph.nodes[0].site.openingIntervals = [
      { from: "2026-12-07T00:00:00Z", to: "2026-12-09T00:00:00Z" },
    ];
    expect(
      optimizeElectric(graph, vehicle(), conditions, [], {
        departureTime: "2026-12-07T00:00:00Z",
        timeZone: "Europe/Madrid",
      }).strategies.fastest?.stops[0].hours,
    ).toBe("verified");
    expect(() =>
      optimizeElectric(graph, vehicle(), conditions, [], {
        departureTime: "invalid",
        timeZone: "Europe/Madrid",
      }),
    ).toThrow();
  });

  it("conserva identidades y rechaza combinar instalaciones coincidentes o a menos de 100 m", () => {
    const graph = makeGraph(600, [200, 400]);
    graph.nodes[1].site.location = {
      ...graph.nodes[0].site.location,
      longitude: graph.nodes[0].site.location.longitude + 0.0001,
    };
    expect(
      optimizeElectric(graph, vehicle(), conditions, []).plans,
    ).toHaveLength(0);
    graph.nodes[1].site.location = { ...graph.nodes[0].site.location };
    expect(
      optimizeElectric(graph, vehicle(), conditions, []).plans,
    ).toHaveLength(0);
  });

  it("usa el contrato Worker con endpoints y no desplaza coordenadas", () => {
    const graph = makeGraph(600, [200, 400]);
    graph.origin = { ...graph.nodes[0].site.location };
    graph.destination = { latitude: 40, longitude: 2 };
    expect(
      optimizeElectric(graph, vehicle(), conditions, []).plans,
    ).toHaveLength(0);
    // Una sola parada conserva el contrato via previo, incluso junto al origen.
    const one = makeGraph(400, [200]);
    one.origin = { ...one.nodes[0].site.location };
    one.destination = { latitude: 40, longitude: 0 };
    expect(
      optimizeElectric(one, vehicle(), conditions, []).plans.length,
    ).toBeGreaterThan(0);
  });

  it("sin conexión no inventa legs ni acceso", () => {
    const graph = makeGraph(400, [200]);
    graph.fromOrigin = [null];
    expect(
      optimizeElectric(graph, vehicle(), conditions, []).plans,
    ).toHaveLength(0);
    graph.direct = null;
    expect(
      optimizeElectric(graph, vehicle(), conditions, []).plans,
    ).toHaveLength(0);
  });

  it("expone poda y límites, y respeta cancelación", () => {
    const graph = makeGraph(400, [100, 200]);
    expect(
      optimizeElectric(graph, vehicle(), conditions, [], { maxLabels: 1 })
        .coverage.reasons,
    ).toContain("label-limit");
    expect(
      optimizeElectric(graph, vehicle(), conditions, [], { maxTransitions: 1 })
        .coverage.reasons,
    ).toContain("transition-limit");
    const controller = new AbortController();
    controller.abort();
    expect(() =>
      optimizeElectric(graph, vehicle(), conditions, [], {
        signal: controller.signal,
      }),
    ).toThrow();
    for (const options of [
      { socStep: 0 },
      { socStep: 0.1 },
      { maxLabels: NaN },
      { maxTransitions: 0.5 },
    ])
      expect(() =>
        optimizeElectric(graph, vehicle(), conditions, [], options),
      ).toThrow();
  });

  it("reparte exploración entre nodos y conserva soluciones útiles con quince candidatas", () => {
    const graph = makeGraph(
      600,
      Array.from({ length: 15 }, (_, i) => 20 + i * 40),
    );
    const result = optimizeElectric(graph, vehicle(), conditions, [tariff()]);
    expect(result.strategies.fastest).not.toBeNull();
    expect(result.strategies.fastest!.stops.length).toBeGreaterThanOrEqual(2);
    expect(result.coverage.maxFrontierSize).toBeLessThanOrEqual(480);
    expect(result.coverage.transitions).toBeLessThanOrEqual(20000);
    expect(result.coverage.reasons).toContain("frontier-limit");
    expect(result.plans.length).toBeLessThanOrEqual(10);
  });

  it("rechaza formas, progreso, identidades, magnitudes y horarios inválidos", () => {
    const graph = makeGraph(400, [100, 200]);
    expect(() =>
      optimizeElectric({ ...graph, fromOrigin: [] }, vehicle(), conditions, []),
    ).toThrow();
    expect(() =>
      optimizeElectric(
        { ...graph, direct: edge(NaN) },
        vehicle(),
        conditions,
        [],
      ),
    ).toThrow();
    const reversed = { ...graph, nodes: [...graph.nodes].reverse() };
    expect(() =>
      optimizeElectric(reversed, vehicle(), conditions, []),
    ).toThrow();
    graph.nodes[0].site.connectors = [connector()];
    expect(() => optimizeElectric(graph, vehicle(), conditions, [])).toThrow();
    graph.nodes[0].site.connectors = [connector({ siteId: "S0" })];
    graph.nodes[0].site.openingIntervals = [{ from: "invalid", to: "invalid" }];
    expect(() => optimizeElectric(graph, vehicle(), conditions, [])).toThrow();
  });
});

describe("oráculo independiente y sensibilidad", () => {
  // Enumera secuencias y cantidades, con potencia plana y balance en kWh propio.
  // No llama a la integral, las etiquetas ni al evaluador del motor.
  function oracle(graph: ElectricGraph) {
    let bestTime = Infinity,
      bestCost = Infinity;
    const finished: { time: number; cost: number }[] = [];
    function walk(
      node: number,
      energy: number,
      time: number,
      cost: number,
      count: number,
    ) {
      const destination = node < 0 ? graph.direct : graph.toDestination[node];
      if (
        destination &&
        energy - (destination.distanceMeters / 1000) * 0.2 >= 6
      ) {
        bestTime = Math.min(bestTime, time + destination.durationSeconds);
        bestCost = Math.min(bestCost, cost);
        finished.push({ time: time + destination.durationSeconds, cost });
      }
      if (count === 4) return;
      for (let next = node + 1; next < graph.nodes.length; next++) {
        const leg =
          node < 0 ? graph.fromOrigin[next] : graph.between[node][next];
        if (!leg) continue;
        const arrive = energy - (leg.distanceMeters / 1000) * 0.2;
        if (arrive < 6) continue;
        const required =
          6 + (graph.toDestination[next]!.distanceMeters / 1000) * 0.2;
        const quantities = [
          ...Array.from({ length: 101 }, (_, i) => i * 0.6),
          required,
        ];
        for (const target of quantities)
          if (target > arrive && target <= 60) {
            const supplied = (target - arrive) / 0.9;
            walk(
              next,
              target,
              time + leg.durationSeconds + (supplied / 100) * 3600 + 180,
              cost + supplied * 0.3,
              count + 1,
            );
          }
      }
    }
    walk(-1, 48, 0, 0, 0);
    // Económica de la ADR 0012: la más rápida con compras <= mínimo + margen.
    const economicTime = Math.min(
      ...finished
        .filter((f) => f.cost <= bestCost + ECONOMIC_TOLERANCE_EUROS + 1e-9)
        .map((f) => f.time),
    );
    return { bestTime, bestCost, economicTime };
  }
  it("coincide con enumeración independiente de secuencias/cantidades en casos pequeños", () => {
    const v = vehicle({
      taperAtFull: 1,
      dcMaxPowerKw: 100,
      chargeSeconds10To80: null,
      chargeTimeSource: null,
    });
    for (const graph of [
      makeGraph(300, [150]),
      makeGraph(400, [150, 200]),
      makeGraph(500, [150, 350]),
    ]) {
      const expected = oracle(graph);
      const result = optimizeElectric(graph, v, conditions, [tariff()]);
      expect(result.strategies.fastest?.durationSeconds).toBeCloseTo(
        expected.bestTime,
        6,
      );
      expect(result.strategies.cheapest?.purchasedCostEuros).toBeCloseTo(
        expected.bestCost,
        6,
      );
      expect(result.strategies.economic?.durationSeconds).toBeCloseTo(
        expected.economicTime,
        6,
      );
      expect(
        result.strategies.economic!.purchasedCostEuros!,
      ).toBeLessThanOrEqual(
        expected.bestCost + ECONOMIC_TOLERANCE_EUROS + 1e-9,
      );
    }
  });
  it("mide sensibilidad al 0,5 % sin atribuir optimalidad global al 1 %", () => {
    const graph = makeGraph(480, [180, 320]);
    const normal = optimizeElectric(graph, vehicle(), conditions, [tariff()]);
    const fine = optimizeElectric(graph, vehicle(), conditions, [tariff()], {
      socStep: 0.005,
      maxLabels: 50000,
      maxTransitions: 1000000,
    });
    expect(normal.coverage.socStep).toBe(0.01);
    expect(fine.coverage.socStep).toBe(0.005);
    expect(fine.strategies.fastest!.durationSeconds).toBeLessThanOrEqual(
      normal.strategies.fastest!.durationSeconds + 1e-8,
    );
    expect(fine.strategies.fastest!.finalSoc).toBeGreaterThanOrEqual(0.1);
  });
  it("contrasta una carga en rampa con una primitiva independiente", () => {
    const graph = makeGraph(460, [200]);
    const v = vehicle({
      dcMaxPowerKw: 100,
      chargeSeconds10To80: null,
      chargeTimeSource: null,
    });
    const result = optimizeElectric(graph, v, conditions, [tariff()]);
    const from = (48 - 40) / 60;
    const to = 0.1 + 52 / 60;
    const primitive = (soc: number) =>
      soc <= 0.8 ? soc / 100 : 0.008 - Math.log(1 - 3.75 * (soc - 0.8)) / 375;
    const expected =
      460 * 36 + 180 + 240000 * (primitive(to) - primitive(from));
    expect(result.strategies.fastest!.durationSeconds).toBeCloseTo(expected, 7);
    expect(result.strategies.fastest!.finalSoc).toBeGreaterThanOrEqual(0.1);
  });
});
