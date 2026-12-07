import { describe, expect, it } from "vitest";
import { RoutingError, type RoadRoute } from "@/domain/refuel/road-routing";
import { parseRouteBody } from "@/domain/refuel/routing-api";
import { spentCredits, validationsUsed } from "@/domain/trip-plan/credits";
import { fakeRoad, pointAt } from "@/domain/trip-plan/test-road";
import type { TripRoutingProvider } from "@/domain/trip-plan/orchestration";
import { createEnergyPlanner } from "@/domain/trip-plan/energy-planner";
import { connector, tariff, vehicle } from "./test-fixtures";
import {
  createElectricTripPlanner,
  planElectricTrip,
  replanElectric,
  validateElectricAlternative,
  type ElectricPlan,
  type ElectricPlanRequest,
  type ElectricPlanResult,
} from "./planner";
import type { ElectricSite } from "./planning-types";

const site = (id: string, km: number): ElectricSite => ({
  id,
  location: pointAt(km, 0.5),
  connectors: [connector({ siteId: id })],
});
function request(stops = 1): ElectricPlanRequest {
  return {
    origin: pointAt(0),
    destination: pointAt(10 + stops * 80),
    sites: Array.from({ length: stops }, (_, i) => site(`S${i}`, 10 + i * 80)),
    vehicle: vehicle({ usableCapacityKwh: 20, chargeSeconds10To80: 600 }),
    conditions: { initialStateOfCharge: 0.3, includeAc: false },
    tariffs: [],
    generation: "fixture-generation",
    retrievedAt: "2026-12-07T10:00:00Z",
  };
}
function ok(result: ElectricPlanResult): ElectricPlan {
  expect(result.status).toBe("ok");
  if (result.status !== "ok") throw new Error(JSON.stringify(result));
  return result.plan;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe("planificación eléctrica sobre la orquestación común", () => {
  it.each([
    { stops: 1, response: "success" },
    { stops: 2, response: "success" },
    { stops: 1, response: "typed-failure" },
    { stops: 2, response: "typed-failure" },
    { stops: 1, response: "untyped-failure" },
    { stops: 1, response: "cancelled-success" },
  ])(
    "una validación $response con $stops paradas no restaura entradas tras replan",
    async ({ stops, response }) => {
      const road = fakeRoad(10 + stops * 80, {
        withRouteThrough: true,
        ignoreAbort: true,
      });
      const entered = deferred<void>(),
        answer = deferred<void>();
      const wait = async <T extends RoadRoute>(
        produce: () => Promise<T>,
      ): Promise<T> => {
        entered.resolve();
        await answer.promise;
        return produce();
      };
      const provider: TripRoutingProvider = {
        ...road.provider,
        route: (points, signal) =>
          points.length === 2
            ? road.provider.route(points, signal)
            : wait(() => road.provider.route(points, signal)),
        routeThrough: (points, signal) =>
          wait(() => road.provider.routeThrough!(points, signal)),
      };
      const planner = createElectricTripPlanner(provider);
      const initialInput = request(stops);
      const initial = ok(
        await planner.plan({
          ...initialInput,
          departureTime: "2026-12-07T08:00:00Z",
          timeZone: "Europe/Madrid",
          budget: { maxValidations: 1 },
        }),
      );
      const controller = new AbortController();
      const pending = planner.validate(
        initial,
        initial.strategies.fastest!.key,
        { signal: controller.signal },
      );
      await entered.promise;
      ok(
        planner.replan(initial, {
          tariffs: [tariff({ pricePerKwh: 0.6 })],
          departureTime: "2026-12-07T12:00:00Z",
        }),
      );
      const current = ok(
        planner.replan(initial, {
          tariffs: [tariff({ pricePerKwh: 0.9 })],
          departureTime: "2026-12-07T17:00:00Z",
          timeZone: "UTC",
        }),
      );
      if (response === "cancelled-success") controller.abort();
      if (response === "typed-failure")
        answer.reject(new RoutingError("unavailable", "fallo controlado"));
      else if (response === "untyped-failure")
        answer.reject(new Error("fallo controlado"));
      else answer.resolve();
      const outcome = await pending;
      expect(outcome.status).toBe("not-evaluated");
      expect(outcome.reason).toBe("inputs-changed");
      expect(outcome.plan.session.input).toEqual(current.session.input);
      expect(outcome.plan.session.graph).toBe(current.session.graph);
      expect(outcome.plan.session.confirmations.size).toBe(0);
      expect(outcome.plan.alternatives).toEqual(current.alternatives);
      expect(
        outcome.plan.alternatives.every(
          (a) => a.validation === "estimated" && a.geometry === null,
        ),
      ).toBe(true);
      expect(validationsUsed(outcome.plan.credits)).toBe(1);
      expect(spentCredits(outcome.plan.credits)).toBe(
        spentCredits(initial.credits) + stops + 1,
      );
      expect(outcome.plan.session.credits).toEqual(outcome.plan.credits);
      if (response.includes("failure"))
        expect(outcome.error?.kind).toBe("unavailable");
      if (response === "cancelled-success")
        expect(outcome.error?.kind).toBe("aborted");
      // Un objeto antiguo tampoco recupera las entradas o el saldo anteriores.
      const latest = ok(planner.replan(initial, {}));
      expect(latest.session.input).toEqual(current.session.input);
      expect(latest.credits).toEqual(outcome.plan.credits);
      const blocked = await planner.validate(
        initial,
        latest.strategies.fastest!.key,
      );
      expect(blocked.status).toBe("budget-exhausted");
      expect(validationsUsed(blocked.plan.credits)).toBe(1);
      expect(blocked.plan.credits).toEqual(outcome.plan.credits);
    },
  );

  it("sin recarga solo consulta ruta base, informa inventario y carga estimada", async () => {
    const road = fakeRoad(30);
    const input = {
      ...request(),
      destination: pointAt(30),
      conditions: { initialStateOfCharge: 1, includeAc: false },
    };
    const plan = ok(await planElectricTrip(road.provider, input));
    expect(road.calls.legs).toBe(0);
    expect(plan.strategies.fastest?.sequence).toEqual([]);
    expect(plan.strategies.fastest?.validation).toBe("validated");
    expect(plan.strategies.fastest?.charging).toBe("estimated");
    expect(plan.strategies.fastest?.initialEnergyUsedKwh).toBeCloseTo(6);
    expect(spentCredits(plan.credits)).toBe(1);
  });

  it.each([1, 2, 3, 4])(
    "encuentra y confirma %s paradas sin saltarse reserva ni créditos",
    async (stops) => {
      const input = request(stops),
        road = fakeRoad(10 + stops * 80, { withRouteThrough: true });
      const planner = createElectricTripPlanner(road.provider);
      const plan = ok(await planner.plan(input));
      const target = plan.strategies.fastest!;
      expect(target.stops).toHaveLength(stops);
      expect(target.finalSoc).toBeGreaterThanOrEqual(
        input.vehicle.reserveStateOfCharge,
      );
      expect(target.validation).toBe("estimated");
      const validated = await planner.validate(plan, target.key);
      // Los objetivos mínimos previos pueden dejar de bastar por la nueva
      // geometría. Se invalidan, y se comprueba la nueva solución continua.
      expect(["validated", "invalidated"]).toContain(validated.status);
      expect(validationsUsed(validated.plan.credits)).toBe(1);
      expect(spentCredits(validated.plan.credits)).toBeLessThanOrEqual(70);
      expect(road.calls.routeThrough).toBe(stops > 1 ? 1 : 0);
      expect(
        validated.plan.alternatives.some((a) => a.validation === "validated"),
      ).toBe(true);
      for (const a of validated.plan.alternatives.filter(
        (a) => a.validation === "validated",
      )) {
        expect(a.geometry).not.toBeNull();
        expect(a.charging).toBe("estimated");
        expect(a.finalSoc).toBeGreaterThanOrEqual(
          input.vehicle.reserveStateOfCharge,
        );
      }
    },
  );

  it("no convierte preselección agotada en imposibilidad absoluta", async () => {
    const input = request(5),
      road = fakeRoad(410);
    const result = await planElectricTrip(road.provider, input);
    expect(result.status).toBe("not-found");
    if (!("plan" in result)) throw new Error("sin plan");
    expect(result.plan.coverage.message).toContain(
      "candidatos y límites evaluados",
    );
    expect(result.plan.coverage.exploration.exhaustive).toBe(false);
  });

  it("las distancias reales invalidan cantidades previas y recalculan estrategias", async () => {
    const input = request(2),
      road = fakeRoad(170, { withRouteThrough: true, extraBetweenKm: 100 });
    const plan = ok(await planElectricTrip(road.provider, input));
    const outcome = await validateElectricAlternative(
      road.provider,
      plan,
      plan.strategies.fastest!.key,
    );
    expect(outcome.status).toBe("invalidated");
    expect(
      outcome.plan.alternatives.every((a) => a.validation !== "validated"),
    ).toBe(true);
    expect(outcome.plan.alternatives).toHaveLength(0);
    expect(outcome.plan.coverage.message).toContain("límites evaluados");
  });

  it("mantiene estimados los planes que no coinciden con su geometría", async () => {
    const input = request(2),
      road = fakeRoad(170, { withRouteThrough: true, extraBetweenKm: 2 });
    const plan = ok(await planElectricTrip(road.provider, input));
    const outcome = await validateElectricAlternative(
      road.provider,
      plan,
      plan.strategies.fastest!.key,
    );
    expect(
      outcome.plan.alternatives.every(
        (a) => a.validation !== "validated" || a.geometry !== null,
      ),
    ).toBe(true);
    const fastest = outcome.plan.strategies.fastest;
    if (fastest)
      expect(outcome.plan.strategies.balanced?.validation).toBe(
        fastest.validation,
      );
  });

  it("deduplica peticiones y validaciones simultáneas mediante el coordinador", async () => {
    const road = fakeRoad(90),
      planner = createElectricTripPlanner(road.provider),
      input = request();
    const a = planner.plan(input),
      b = planner.plan(structuredClone(input));
    expect(a).toBe(b);
    const plan = ok(await a);
    const x = planner.validate(plan, plan.strategies.fastest!.key),
      y = planner.validate(plan, plan.strategies.fastest!.key);
    expect(x).toBe(y);
    const result = await x;
    expect(validationsUsed(result.plan.credits)).toBe(1);
    const again = await planner.validate(plan, plan.strategies.fastest!.key);
    expect(validationsUsed(again.plan.credits)).toBe(1);
  });

  it("cancela antes de consultar y descarta rutas tardías conservando créditos", async () => {
    const controller = new AbortController();
    controller.abort();
    const road = fakeRoad(90, { ignoreAbort: true });
    const first = await planElectricTrip(road.provider, {
      ...request(),
      signal: controller.signal,
    });
    expect(first.status).toBe("error");
    expect(road.calls.route).toBe(0);
    const planner = createElectricTripPlanner(road.provider);
    const pending = planner.plan(request());
    planner.cancel();
    const result = await pending;
    expect(result.status).toBe("error");
    expect("credits" in result && spentCredits(result.credits)).toBe(1);
    expect(road.calls.legs).toBe(0);
  });

  it("mantiene apagada económica con tarifas parciales y aplica tarifas completas", async () => {
    const road = fakeRoad(170),
      input = request(2);
    const partial = ok(
      await planElectricTrip(road.provider, {
        ...input,
        tariffs: [
          tariff({
            scope: {
              kind: "connector",
              siteId: "S0",
              evseId: "E1",
              connectorId: "1",
            },
          }),
        ],
      }),
    );
    expect(partial.strategies.economic).toBeNull();
    const full = ok(
      await planElectricTrip(road.provider, { ...input, tariffs: [tariff()] }),
    );
    expect(full.strategies.economic?.purchasedCostEuros).not.toBeNull();
  });

  it("el recálculo de tarifas quita confirmación y conserva créditos; generación exige plan nuevo", async () => {
    const road = fakeRoad(90),
      planner = createElectricTripPlanner(road.provider);
    const plan = ok(await planner.plan(request()));
    const checked = await planner.validate(plan, plan.strategies.fastest!.key);
    const next = ok(planner.replan(checked.plan, { tariffs: [tariff()] }));
    expect(next.alternatives.every((a) => a.validation === "estimated")).toBe(
      true,
    );
    expect(next.credits).toEqual(checked.plan.credits);
    expect(replanElectric(next, { generation: "otra" }).status).toBe(
      "invalid-input",
    );
    expect(replanElectric(next, { vehicle: vehicle() }).status).toBe(
      "invalid-input",
    );
  });

  it("sin routeThrough conserva multi-parada estimada sin gastar validaciones", async () => {
    const road = fakeRoad(170, { withRouteThrough: false }),
      plan = ok(await planElectricTrip(road.provider, request(2)));
    const outcome = await validateElectricAlternative(
      road.provider,
      plan,
      plan.strategies.fastest!.key,
    );
    expect(outcome.status).toBe("not-evaluated");
    expect(validationsUsed(outcome.plan.credits)).toBe(0);
  });

  it("no certifica energía sin legs reales de una parada", async () => {
    const road = fakeRoad(90, { routeLegs: false }),
      plan = ok(await planElectricTrip(road.provider, request()));
    const outcome = await validateElectricAlternative(
      road.provider,
      plan,
      plan.strategies.fastest!.key,
    );
    expect(outcome.status).toBe("error");
    expect(
      outcome.plan.alternatives.every((a) => a.validation === "estimated"),
    ).toBe(true);
    expect(validationsUsed(outcome.plan.credits)).toBe(1);
  });

  it.each([
    { maxCredits: 71 },
    { maxValidations: 3 },
    { maxCredits: 0 },
    { maxCredits: NaN },
  ])("rechaza ampliación de cuotas antes de consultar %j", async (budget) => {
    const road = fakeRoad(90);
    expect(
      (await planElectricTrip(road.provider, { ...request(), budget })).status,
    ).toBe("invalid-input");
    expect(road.calls.route).toBe(0);
  });

  it("respeta cero validaciones y no envía cuerpos contrarios al Worker", async () => {
    const road = fakeRoad(170, { withRouteThrough: true });
    const original = road.provider.routeThrough!;
    const provider: TripRoutingProvider = {
      ...road.provider,
      routeThrough: async (points, signal) => {
        expect(
          parseRouteBody({
            start: points[0],
            end: points.at(-1),
            vias: points.slice(1, -1),
          }),
        ).not.toBeNull();
        return original(points, signal);
      },
    };
    const plan = ok(
      await planElectricTrip(provider, {
        ...request(2),
        budget: { maxValidations: 0 },
      }),
    );
    const outcome = await validateElectricAlternative(
      provider,
      plan,
      plan.strategies.fastest!.key,
    );
    expect(outcome.status).toBe("budget-exhausted");
    expect(road.calls.routeThrough).toBe(0);
  });

  it("un error tipado no dispara reintentos y conserva contabilidad", async () => {
    const road = fakeRoad(90, {
      fail: { legs: new RoutingError("unavailable", "fallo simulado") },
    });
    const result = await planElectricTrip(road.provider, request());
    expect(result.status).toBe("error");
    expect(road.calls.legs).toBe(1);
    if (result.status !== "error") throw new Error("sin error");
    expect(spentCredits(result.credits)).toBe(3);
  });

  it("territorios sin conexión fallan antes de pedir ruta", async () => {
    const road = fakeRoad(90);
    const result = await planElectricTrip(road.provider, {
      ...request(),
      destination: { latitude: 28.5, longitude: -16.3 },
    });
    expect(result.status).toBe("invalid-input");
    expect(road.calls.route).toBe(0);
  });

  it("rechaza generación mezclada y fecha inválida sin gastar créditos", async () => {
    const road = fakeRoad(90);
    for (const change of [
      { generation: "otra" },
      { retrievedAt: "sin fecha" },
    ]) {
      const result = await planElectricTrip(road.provider, {
        ...request(),
        ...change,
      });
      expect(result.status).toBe("invalid-input");
      if (!("plan" in result)) expect(spentCredits(result.credits)).toBe(0);
    }
    expect(road.calls.route).toBe(0);
  });

  it("la sesión no conserva referencias mutables a vehículo o tarifas del llamador", async () => {
    const road = fakeRoad(90),
      input = { ...request(), tariffs: [tariff()] };
    const plan = ok(await planElectricTrip(road.provider, input));
    input.vehicle.usableCapacityKwh = 999;
    input.tariffs[0].pricePerKwh = 999;
    expect(plan.session.input.vehicle.usableCapacityKwh).toBe(20);
    expect(plan.session.input.tariffs[0].pricePerKwh).toBe(0.3);
  });

  it("solo realiza dos validaciones entre alternativas y arrastra el presupuesto al usar un plan viejo", async () => {
    const road = fakeRoad(90),
      planner = createElectricTripPlanner(road.provider);
    const input = {
      ...request(),
      sites: [site("A", 5), site("B", 15), site("C", 10)],
    };
    const plan = ok(await planner.plan(input));
    const attempted = new Set<string>();
    let current = plan;
    // Se valida una secuencia distinta en cada acción, usando deliberadamente
    // el objeto antiguo para ejercitar newest(plan) del coordinador compartido.
    for (let i = 0; i < 3; i++) {
      const alternative = current.alternatives.find(
        (a) =>
          a.validation === "estimated" && !attempted.has(a.sequence.join(",")),
      );
      expect(alternative).toBeDefined();
      if (!alternative) throw new Error("Falta secuencia para la regresión");
      attempted.add(alternative.sequence.join(","));
      const result = await planner.validate(plan, alternative.key);
      if (i === 2) expect(result.status).toBe("budget-exhausted");
      current = result.plan;
    }
    expect(validationsUsed(current.credits)).toBe(2);
    expect(road.calls.route + road.calls.routeThrough).toBe(3); // Base + dos confirmaciones.
    expect(spentCredits(current.credits)).toBeLessThanOrEqual(70);
  });

  it("una respuesta cancelada de validación se cobra sin conservar confirmación", async () => {
    const road = fakeRoad(90, { ignoreAbort: true });
    const plan = ok(await planElectricTrip(road.provider, request()));
    const controller = new AbortController();
    const pending = validateElectricAlternative(
      road.provider,
      plan,
      plan.strategies.fastest!.key,
      { signal: controller.signal },
    );
    controller.abort();
    const outcome = await pending;
    expect(outcome.status).toBe("error");
    expect(validationsUsed(outcome.plan.credits)).toBe(1);
    expect(
      outcome.plan.alternatives.every((a) => a.validation === "estimated"),
    ).toBe(true);
  });

  it("preserva créditos ante excepción no tipada en confirmación", async () => {
    const road = fakeRoad(90),
      plan = ok(await planElectricTrip(road.provider, request()));
    const provider = {
      ...road.provider,
      route: async () => {
        throw new Error("fallo simulado");
      },
    };
    const outcome = await validateElectricAlternative(
      provider,
      plan,
      plan.strategies.fastest!.key,
    );
    expect(outcome.status).toBe("error");
    expect(validationsUsed(outcome.plan.credits)).toBe(1);
  });

  it("bloquea nuevas consultas cuando la medición real supera la estimación de créditos", async () => {
    const road = fakeRoad(90);
    const provider: TripRoutingProvider = {
      ...road.provider,
      legs: async (body, signal) => {
        const result = await road.provider.legs(body, signal);
        result.toStation.cells[0][0] = {
          distanceMeters: 50000000,
          durationSeconds: 100000,
        };
        return result;
      },
    };
    const result = await planElectricTrip(provider, request());
    expect(result.status).toBe("error");
    if (result.status !== "error") throw new Error("sin error");
    expect(result.error.kind).toBe("quota-exceeded");
    expect(spentCredits(result.credits)).toBeGreaterThan(70);
    expect(road.calls.route).toBe(1);
  });

  it("el puerto único selecciona electricidad sin consultar ambos motores", async () => {
    const road = fakeRoad(90),
      planner = createEnergyPlanner(road.provider);
    const result = await planner.plan({ ...request(), kind: "electric" });
    expect(result.status).toBe("ok");
    expect(road.calls.route).toBe(1);
    expect(road.calls.legs).toBe(1);
    planner.cancel();
  });
});
