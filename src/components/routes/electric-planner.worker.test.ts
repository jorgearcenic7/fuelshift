import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  plan: vi.fn(),
  validate: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock("@/data/electric-catalog", () => ({ loadElectricCatalog: mocks.load }));
vi.mock("@/data/road-routing/cache", () => ({
  withRoutingCache: (p: unknown) => p,
}));
vi.mock("@/data/road-routing/worker-client", () => ({
  createWorkerRoutingProvider: () => ({}),
}));
vi.mock("@/domain/electric-trip-plan/planner", () => ({
  createElectricTripPlanner: () => ({
    plan: mocks.plan,
    validate: mocks.validate,
    cancel: mocks.cancel,
  }),
}));

const catalog = {
  sites: [],
  labels: {},
  generation: "fixture",
  retrievedAt: "2026-12-08T10:00:00Z",
};
const command = (id: number) => ({
  kind: "run",
  id,
  url: "https://rutas.e2e.test",
  origin: {},
  destination: {},
  profile: { vehicle: {}, conditions: {}, tariffs: [] },
});
let receive: (event: { data: unknown }) => Promise<void>;
const post = vi.fn();
beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubGlobal("self", {
    postMessage: post,
    addEventListener: (_kind: string, callback: typeof receive) => {
      receive = callback;
    },
  });
  mocks.load.mockResolvedValue(catalog);
  mocks.plan.mockResolvedValue({
    status: "invalid-input",
    message: "Datos inválidos",
    credits: {},
  });
  await import("./electric-planner.worker");
});

describe("frontera del cálculo en segundo plano", () => {
  it("no carga ni calcula hasta la acción explícita", async () => {
    expect(mocks.load).not.toHaveBeenCalled();
    await receive({ data: command(1) });
    expect(mocks.load).toHaveBeenCalledOnce();
    expect(mocks.plan).toHaveBeenCalledOnce();
    expect(post).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "result",
        id: 1,
        elapsedMs: expect.any(Number),
      }),
    );
  });
  it("cancelación durante catálogo impide llamar al proveedor", async () => {
    let finish!: (data: typeof catalog) => void;
    mocks.load.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = receive({ data: command(1) });
    await receive({ data: { kind: "cancel" } });
    finish(catalog);
    await pending;
    expect(mocks.plan).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });
  it("descarta respuesta tardía después de sustituir parámetros", async () => {
    let finish!: (data: unknown) => void;
    mocks.plan.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = receive({ data: command(1) });
    await vi.waitFor(() => expect(mocks.plan).toHaveBeenCalledOnce());
    await receive({ data: command(2) });
    finish({ status: "invalid-input", message: "Obsoleto" });
    await pending;
    expect(
      post.mock.calls
        .filter(([data]) => data.kind === "result")
        .map(([data]) => data.id),
    ).toEqual([2]);
  });
  it("responde a una validación sin sesión en lugar de quedar en silencio", async () => {
    await receive({
      data: { kind: "validate", id: 7, key: "a", strategy: "fastest" },
    });
    expect(mocks.validate).not.toHaveBeenCalled();
    expect(post).toHaveBeenLastCalledWith({
      kind: "failure",
      id: 7,
      message:
        "La estimación ya no está disponible. Vuelve a calcular el viaje.",
    });
  });
  it("tras cambiar las entradas, confirmar el plan anterior falla de forma explícita", async () => {
    const plan = {
      alternatives: [],
      session: { input: { sites: [] }, graph: { nodes: [] } },
    };
    mocks.plan.mockResolvedValue({ status: "ok", plan });
    await receive({ data: command(1) });
    await receive({ data: { kind: "cancel" } });
    await receive({
      data: { kind: "validate", id: 2, key: "a", strategy: "fastest" },
    });
    expect(mocks.validate).not.toHaveBeenCalled();
    expect(post).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "failure", id: 2 }),
    );
  });
  it("envía el tipo de error aparte, porque el clon entre hilos lo pierde", async () => {
    const { RoutingError } = await import("@/domain/refuel/road-routing");
    mocks.plan.mockResolvedValueOnce({
      status: "error",
      error: new RoutingError("rate-limited", "límite"),
      credits: {},
    });
    await receive({ data: command(1) });
    expect(post).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "result", errorKind: "rate-limited" }),
    );
    const plan = {
      alternatives: [{ key: "a" }],
      session: { input: { sites: [] }, graph: { nodes: [] } },
    };
    mocks.plan.mockResolvedValueOnce({ status: "ok", plan });
    await receive({ data: command(2) });
    mocks.validate.mockResolvedValueOnce({
      status: "error",
      plan,
      error: new RoutingError("quota-exceeded", "cuota"),
    });
    await receive({
      data: { kind: "validate", id: 3, key: "a", strategy: "fastest" },
    });
    expect(post).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "result",
        id: 3,
        key: "a",
        strategy: "fastest",
        validation: "error",
        errorKind: "quota-exceeded",
      }),
    );
  });
  it("comunica un fallo de integridad sin iniciar rutas", async () => {
    mocks.load.mockRejectedValue(new Error("Generación distinta"));
    await receive({ data: command(1) });
    expect(mocks.plan).not.toHaveBeenCalled();
    expect(post).toHaveBeenLastCalledWith({
      kind: "failure",
      id: 1,
      message: "Generación distinta",
    });
  });
});
