import type { Page, Worker } from "@playwright/test";

/** Observación exclusiva de E2E: no cambia el motor ni repite su cálculo. */
export function observeElectricPerformance(page: Page) {
  let planner: Worker | undefined;
  let attached: Promise<void> | undefined;
  page.on("worker", (worker) => {
    if (!worker.url().includes("turbopack-worker")) return;
    planner = worker;
    attached = worker.evaluate(() => {
      const target = globalThis as unknown as {
        postMessage: (...args: unknown[]) => unknown;
        __pr6Posting?: {
          resultCloneMs: number | null;
          resultElapsedMs: number | null;
        };
      };
      target.__pr6Posting = { resultCloneMs: null, resultElapsedMs: null };
      const send = target.postMessage;
      target.postMessage = (...args: unknown[]) => {
        const start = performance.now();
        const result = Reflect.apply(send, globalThis, args);
        const message = args[0] as { kind?: string; elapsedMs?: number } | null;
        if (message?.kind === "result") {
          target.__pr6Posting = {
            resultCloneMs: performance.now() - start,
            resultElapsedMs: message.elapsedMs ?? null,
          };
        }
        return result;
      };
    });
  });
  return async () => {
    if (!planner || !attached)
      throw new Error("Falta el hilo eléctrico en la medición");
    await attached;
    const reading = await planner.evaluate(() => ({
      posting: (
        globalThis as unknown as {
          __pr6Posting?: {
            resultCloneMs: number | null;
            resultElapsedMs: number | null;
          };
        }
      ).__pr6Posting,
      resources: performance
        .getEntriesByType("resource")
        .map((entry) => entry as PerformanceResourceTiming)
        .filter((entry) => entry.initiatorType === "fetch")
        .map((entry) => ({
          name: entry.name,
          startMs: entry.startTime,
          endMs: entry.responseEnd,
          durationMs: entry.duration,
          bytes: entry.decodedBodySize,
        })),
    }));
    if (
      reading.posting?.resultElapsedMs == null ||
      reading.posting.resultCloneMs == null
    )
      throw new Error("Falta la medida del resultado eléctrico");
    if (
      !reading.resources.some((entry) => entry.name.includes("/v1/legs")) ||
      !reading.resources.some((entry) =>
        entry.name.includes("/data/recarga/index.json"),
      )
    )
      throw new Error(
        "Faltan intervalos de red para separar transporte y cálculo",
      );
    const intervals = reading.resources
      .map((entry) => [entry.startMs, entry.endMs] as const)
      .sort((a, b) => a[0] - b[0]);
    let networkUnionMs = 0;
    let lastEnd = 0;
    for (const [start, end] of intervals) {
      if (end < start)
        throw new Error("Resource Timing no permite separar el transporte");
      networkUnionMs += Math.max(0, end - Math.max(start, lastEnd));
      lastEnd = Math.max(lastEnd, end);
    }
    return {
      ...reading,
      networkUnionMs,
      calculationAndDecodingResidualMs: Math.max(
        0,
        reading.posting.resultElapsedMs - networkUnionMs,
      ),
      interpretation:
        "Red: unión de intervalos Resource Timing. Residuo: decodificación, adaptación, selección y optimización más planificación del hilo; no es tiempo CPU puro. resultCloneMs mide postMessage síncrono, sin repetir el plan.",
    };
  };
}
