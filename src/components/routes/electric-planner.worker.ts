import { CHARGING_DISCOVERY_ENABLED, loadChargingIndex } from "@/data/charging";
import {
  loadElectricCatalog,
  requireRipreeIndex,
} from "@/data/electric-catalog";
import { withRoutingCache } from "@/data/road-routing/cache";
import { createWorkerRoutingProvider } from "@/data/road-routing/worker-client";
import {
  createElectricTripPlanner,
  type ElectricPlanResult,
} from "@/domain/electric-trip-plan/planner";
import type { ElectricProfile } from "@/domain/routes/planner-preferences";
import type { Coordinates } from "@/domain/stations";

type Command =
  | {
      kind: "run";
      id: number;
      url: string;
      origin: Coordinates;
      destination: Coordinates;
      profile: ElectricProfile;
    }
  | {
      kind: "validate";
      id: number;
      key: string;
      strategy: "fastest" | "balanced" | "economic";
    }
  | { kind: "cancel" };

let planner: ReturnType<typeof createElectricTripPlanner> | null = null;
let current: Awaited<
  ReturnType<ReturnType<typeof createElectricTripPlanner>["plan"]>
> | null = null;
let controller: AbortController | null = null;
let revision = 0;

// La UI necesita solo los candidatos evaluados. No clonar otra vez el catálogo
// nacional hacia el hilo principal; la sesión completa permanece en este hilo.
function presentation(result: ElectricPlanResult): ElectricPlanResult {
  if (!("plan" in result)) return result;
  const plan = result.plan;
  return {
    ...result,
    plan: {
      ...plan,
      session: { ...plan.session, input: { ...plan.session.input, sites: [] } },
    },
  };
}

// El catálogo, la selección y la búsqueda permanecen fuera del hilo de UI.
// Cancelar no destruye el proveedor ni su caché; el servidor conserva su cuota.
self.addEventListener("message", async ({ data }: MessageEvent<Command>) => {
  if (data.kind === "cancel") {
    revision++;
    controller?.abort();
    planner?.cancel();
    current = null;
    return;
  }
  const requestRevision = ++revision;
  const started = performance.now();
  try {
    if (data.kind === "run") {
      controller?.abort();
      current = null;
      controller = new AbortController();
      planner ??= createElectricTripPlanner(
        withRoutingCache(createWorkerRoutingProvider({ baseUrl: data.url })),
      );
      const catalog = await loadElectricCatalog(controller.signal);
      if (requestRevision !== revision) return;
      self.postMessage({
        kind: "stage",
        id: data.id,
        message: "Calculando ruta y recargas…",
      });
      const result = await planner.plan({
        ...data.profile,
        sites: catalog.sites,
        generation: catalog.generation,
        retrievedAt: catalog.retrievedAt,
        origin: data.origin,
        destination: data.destination,
        signal: controller.signal,
      });
      if (requestRevision !== revision) return;
      current = result;
      const labels =
        "plan" in result
          ? Object.fromEntries(
              result.plan.session.graph.nodes.map((node) => [
                node.site.id,
                catalog.labels[node.site.id],
              ]),
            )
          : {};
      self.postMessage({
        kind: "result",
        id: data.id,
        result: presentation(result),
        labels,
        // El clon estructurado de un Error conserva el mensaje, no `kind`.
        errorKind: result.status === "error" ? result.error.kind : undefined,
        elapsedMs: performance.now() - started,
      });
    } else if (planner && current && "plan" in current) {
      const plan = current.plan;
      if (CHARGING_DISCOVERY_ENABLED) {
        const index = await loadChargingIndex(
          controller?.signal ?? new AbortController().signal,
        );
        if (requestRevision !== revision) return;
        requireRipreeIndex(index);
        if (index.generation !== plan.session.input.generation) {
          current = null;
          throw new Error(
            "El catálogo RIPREE ha cambiado. Vuelve a calcular el viaje.",
          );
        }
      }
      const outcome = await planner.validate(plan, data.key, {
        strategy: data.strategy,
        signal: controller?.signal,
      });
      if (requestRevision !== revision) return;
      current = {
        status: outcome.plan.alternatives.length ? "ok" : "not-found",
        plan: outcome.plan,
      };
      self.postMessage({
        kind: "result",
        id: data.id,
        result: presentation(current),
        // La confirmación se refiere a esta alternativa y estrategia.
        key: data.key,
        strategy: data.strategy,
        validation: outcome.status,
        reason: outcome.reason,
        errorKind: outcome.error?.kind,
        elapsedMs: performance.now() - started,
      });
    } else {
      // Validación sin sesión (cancelada o sustituida): se responde siempre,
      // para que la interfaz no quede esperando una confirmación imposible.
      self.postMessage({
        kind: "failure",
        id: data.id,
        message:
          "La estimación ya no está disponible. Vuelve a calcular el viaje.",
      });
    }
  } catch (error) {
    if (requestRevision === revision)
      self.postMessage({
        kind: "failure",
        id: data.id,
        message:
          error instanceof Error
            ? error.message
            : "No se pudo calcular el viaje eléctrico.",
      });
  }
});
