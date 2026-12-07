import { describe, expect, it } from "vitest";

import { createPlanCoordinator } from "./coordinator";

/**
 * Motor simulado: cada cálculo y validación queda pendiente hasta que la
 * prueba lo resuelve, para observar cancelaciones, solapes y orden.
 */
interface Request {
  trip: string;
  signal?: AbortSignal;
}
interface Plan {
  session: { planId: string };
  version: number;
}
type Result =
  | { status: "ok"; plan: Plan }
  | { status: "aborted"; spent: number }
  | { status: "invalid" };
interface Options {
  strategy?: string;
  signal?: AbortSignal;
}
interface Outcome {
  plan: Plan;
  key: string;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, ko) => {
    resolve = ok;
    reject = ko;
  });
  return { promise, resolve, reject };
}

function fakeEngine() {
  const runs: {
    request: Request;
    done: ReturnType<typeof deferred<Result>>;
  }[] = [];
  const validations: {
    plan: Plan;
    key: string;
    done: ReturnType<typeof deferred<Outcome>>;
  }[] = [];
  let running = 0;
  let maxRunning = 0;
  const coordinator = createPlanCoordinator<
    Request,
    Result,
    Plan,
    number,
    Options,
    Outcome
  >({
    key: (request) => request.trip,
    plan: (request) => {
      const done = deferred<Result>();
      runs.push({ request, done });
      return done.promise;
    },
    aborted: (result) =>
      result.status === "ok" ? { status: "aborted", spent: 1 } : result,
    planOf: (result) => (result.status === "ok" ? result.plan : null),
    validate: (plan, key) => {
      const done = deferred<Outcome>();
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      validations.push({ plan, key, done });
      return done.promise.finally(() => {
        running -= 1;
      });
    },
    supersededValidation: (_started, current, outcome) => ({
      ...outcome,
      plan: current,
    }),
    replan: (plan, version) =>
      version < 0
        ? { status: "invalid" }
        : { status: "ok", plan: { ...plan, version } },
  });
  return {
    coordinator,
    runs,
    validations,
    maxRunning: () => maxRunning,
  };
}

const plan = (version = 0): Plan => ({
  session: { planId: "plan-1" },
  version,
});
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("planificaciones", () => {
  it("comparte una petición idéntica en curso y no la calcula dos veces", async () => {
    const { coordinator, runs } = fakeEngine();
    const first = coordinator.plan({ trip: "A" });
    const second = coordinator.plan({ trip: "A" });
    expect(second).toBe(first);
    expect(runs).toHaveLength(1);
    runs[0].done.resolve({ status: "ok", plan: plan() });
    expect(await first).toEqual({ status: "ok", plan: plan() });
    // Terminada, la misma petición vuelve a calcularse (la caché es del proveedor).
    coordinator.plan({ trip: "A" });
    expect(runs).toHaveLength(2);
  });

  it("una petición distinta cancela la anterior y su respuesta tardía no se muestra", async () => {
    const { coordinator, runs } = fakeEngine();
    const stale = coordinator.plan({ trip: "A" });
    const fresh = coordinator.plan({ trip: "B" });
    expect(runs[0].request.signal?.aborted).toBe(true);
    expect(runs[1].request.signal?.aborted).toBe(false);
    // El motor ignora la cancelación y responde tarde.
    runs[0].done.resolve({ status: "ok", plan: plan() });
    runs[1].done.resolve({ status: "ok", plan: plan(1) });
    expect(await stale).toEqual({ status: "aborted", spent: 1 });
    expect(await fresh).toEqual({ status: "ok", plan: plan(1) });
  });

  it("respeta la señal externa y no comparte un cálculo ya cancelado", async () => {
    const { coordinator, runs } = fakeEngine();
    const external = new AbortController();
    const first = coordinator.plan({ trip: "A", signal: external.signal });
    external.abort();
    expect(runs[0].request.signal?.aborted).toBe(true);
    const again = coordinator.plan({ trip: "A" });
    expect(again).not.toBe(first);
    expect(runs).toHaveLength(2);
    runs[0].done.resolve({ status: "ok", plan: plan() });
    runs[1].done.resolve({ status: "ok", plan: plan() });
    expect(await first).toMatchObject({ status: "aborted" });
    expect(await again).toMatchObject({ status: "ok" });

    const aborted = new AbortController();
    aborted.abort();
    const late = coordinator.plan({ trip: "C", signal: aborted.signal });
    expect(runs[2].request.signal?.aborted).toBe(true);
    runs[2].done.resolve({ status: "invalid" });
    // Un resultado que no es un plan se conserva: el motor decide qué marcar.
    expect(await late).toEqual({ status: "invalid" });
  });

  it("cancel() detiene el cálculo activo", async () => {
    const { coordinator, runs } = fakeEngine();
    const pending = coordinator.plan({ trip: "A" });
    coordinator.cancel();
    expect(runs[0].request.signal?.aborted).toBe(true);
    runs[0].done.resolve({ status: "ok", plan: plan() });
    expect(await pending).toMatchObject({ status: "aborted" });
    coordinator.cancel();
  });
});

describe("validaciones", () => {
  it("una respuesta anterior no sustituye un recálculo y la nueva revisión no comparte su promesa", async () => {
    const { coordinator, validations, maxRunning } = fakeEngine();
    const stale = coordinator.validate(plan(), "a", {});
    await flush();
    coordinator.replan(plan(), 6);
    coordinator.replan(plan(), 7);
    const fresh = coordinator.validate(plan(), "a", {});
    expect(fresh).not.toBe(stale);
    validations[0].done.resolve({ plan: plan(1), key: "a" });
    expect((await stale).plan.version).toBe(7);
    await flush();
    expect(validations[1].plan.version).toBe(7);
    validations[1].done.resolve({ plan: plan(8), key: "a" });
    expect((await fresh).plan.version).toBe(8);
    expect(maxRunning()).toBe(1);
  });

  it("un recálculo rechazado no cambia la revisión de la validación pendiente", async () => {
    const { coordinator, validations } = fakeEngine();
    const pending = coordinator.validate(plan(), "a", {});
    await flush();
    expect(coordinator.replan(plan(), -1)).toEqual({ status: "invalid" });
    expect(coordinator.validate(plan(), "a", {})).toBe(pending);
    validations[0].done.resolve({ plan: plan(2), key: "a" });
    expect((await pending).plan.version).toBe(2);
  });

  it("un rechazo pendiente conserva el recálculo y permite continuar la cola", async () => {
    const { coordinator, validations } = fakeEngine();
    const failing = coordinator.validate(plan(), "a", {});
    await flush();
    coordinator.replan(plan(), 9);
    const next = coordinator.validate(plan(), "b", {});
    const rejected = expect(failing).rejects.toThrow("fallo controlado");
    validations[0].done.reject(new Error("fallo controlado"));
    await rejected;
    await flush();
    expect(validations[1].plan.version).toBe(9);
    validations[1].done.resolve({ plan: plan(10), key: "b" });
    expect((await next).plan.version).toBe(10);
  });

  it("serializa validaciones distintas y comparte las idénticas", async () => {
    const { coordinator, validations, maxRunning } = fakeEngine();
    const a1 = coordinator.validate(plan(), "a", {});
    const a2 = coordinator.validate(plan(), "a", {});
    const aCheapest = coordinator.validate(plan(), "a", {
      strategy: "cheapest",
    });
    const b = coordinator.validate(plan(), "b", {});
    expect(a2).toBe(a1);
    expect(aCheapest).not.toBe(a1);
    await flush();
    // Solo la primera ha empezado; las demás esperan su turno.
    expect(validations.map((v) => v.key)).toEqual(["a"]);
    validations[0].done.resolve({ plan: plan(1), key: "a" });
    await flush();
    validations[1].done.resolve({ plan: plan(2), key: "a" });
    await flush();
    validations[2].done.resolve({ plan: plan(3), key: "b" });
    await Promise.all([a1, aCheapest, b]);
    expect(maxRunning()).toBe(1);
    // Cada una parte de la versión que dejó la anterior.
    expect(validations.map((v) => v.plan.version)).toEqual([0, 1, 2]);
  });

  it("un fallo no bloquea la cola", async () => {
    const { coordinator, validations } = fakeEngine();
    const failing = coordinator.validate(plan(), "a", {});
    const next = coordinator.validate(plan(), "b", {});
    await flush();
    validations[0].done.reject(new Error("defecto"));
    await expect(failing).rejects.toThrow("defecto");
    await flush();
    validations[1].done.resolve({ plan: plan(1), key: "b" });
    expect(await next).toEqual({ plan: plan(1), key: "b" });
    // Tras terminar, la misma validación puede pedirse de nuevo.
    coordinator.validate(plan(), "a", {});
    await flush();
    expect(validations).toHaveLength(3);
  });

  it("el recálculo local parte de la última versión y solo la sustituye si hay plan", async () => {
    const { coordinator, validations } = fakeEngine();
    const validated = coordinator.validate(plan(), "a", {});
    await flush();
    validations[0].done.resolve({ plan: plan(5), key: "a" });
    await validated;
    expect(coordinator.replan(plan(), 6)).toEqual({
      status: "ok",
      plan: plan(6),
    });
    expect(coordinator.replan(plan(), -1)).toEqual({ status: "invalid" });
    coordinator.validate(plan(), "b", {});
    await flush();
    expect(validations[1].plan.version).toBe(6);
  });
});
