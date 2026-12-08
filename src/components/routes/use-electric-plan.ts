import { useCallback, useEffect, useRef, useState } from "react";
import { routingServiceUrl } from "@/data/road-routing/worker-client";
import type { ElectricPlanResult } from "@/domain/electric-trip-plan/planner";
import type { ElectricProfile } from "@/domain/routes/planner-preferences";
import type { Coordinates } from "@/domain/stations";

export type ElectricLabels = Record<
  string,
  { name: string; municipality: string; address: string | null }
>;
interface ElectricState {
  phase: "idle" | "loading" | "done";
  result: ElectricPlanResult | null;
  labels: ElectricLabels;
  message: string;
  validating: boolean;
  elapsedMs?: number;
}
const EMPTY: ElectricState = {
  phase: "idle",
  result: null,
  labels: {},
  message: "",
  validating: false,
};
const SERVICE_URL = routingServiceUrl();

export function useElectricPlan(inputKey: string) {
  const worker = useRef<Worker | null>(null);
  const requestId = useRef(0);
  const [stored, setStored] = useState({ key: inputKey, state: EMPTY });
  const state = stored.key === inputKey ? stored.state : EMPTY;
  const reset = useCallback(() => {
    requestId.current++;
    worker.current?.postMessage({ kind: "cancel" });
    setStored({ key: inputKey, state: EMPTY });
  }, [inputKey]);
  useEffect(() => {
    requestId.current++;
    worker.current?.postMessage({ kind: "cancel" });
    // El hilo descarta su sesión al cancelar: el resultado guardado también se
    // retira. Si no, volver a las entradas anteriores mostraría un plan que ya
    // no puede confirmarse.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStored((previous) =>
      previous.key === inputKey && previous.state === EMPTY
        ? previous
        : { key: inputKey, state: EMPTY },
    );
  }, [inputKey]);
  useEffect(() => () => worker.current?.terminate(), []);

  function getWorker() {
    if (!worker.current) {
      worker.current = new Worker(
        new URL("./electric-planner.worker.ts", import.meta.url),
      );
    }
    const active = worker.current;
    active.onmessage = ({ data }) => {
      if (data.id !== requestId.current) return;
      setStored((previous) => {
        const old = previous.key === inputKey ? previous.state : EMPTY;
        if (data.kind === "stage")
          return { key: inputKey, state: { ...old, message: data.message } };
        if (data.kind === "failure")
          return {
            key: inputKey,
            state: {
              ...old,
              phase: "done",
              validating: false,
              message: data.message,
            },
          };
        const messages: Record<string, string> = {
          validated:
            "Geometría confirmada. La batería, carga y costes siguen estimados.",
          invalidated:
            "La ruta real invalida la estimación anterior; se han recalculado las alternativas.",
          "budget-exhausted":
            "Presupuesto agotado: no se enviarán más confirmaciones.",
          "not-evaluated":
            "Confirmación no evaluada: límites del servicio o datos modificados.",
          error:
            "No se pudo confirmar la ruta. Se conserva la estimación y el gasto realizado.",
        };
        return {
          key: inputKey,
          state: {
            ...old,
            phase: "done",
            result: data.result,
            labels: data.labels ?? old.labels,
            validating: false,
            message: messages[data.validation] ?? "",
            elapsedMs: data.elapsedMs,
          },
        };
      });
    };
    active.onerror = () => {
      setStored({
        key: inputKey,
        state: {
          ...EMPTY,
          phase: "done",
          message:
            "No se pudo iniciar el cálculo en segundo plano. Vuelve a calcular.",
        },
      });
      active.terminate();
      worker.current = null;
    };
    return active;
  }

  function run(
    origin: Coordinates,
    destination: Coordinates,
    profile: ElectricProfile,
  ) {
    if (!SERVICE_URL) return;
    const active = getWorker();
    setStored({
      key: inputKey,
      state: {
        ...EMPTY,
        phase: "loading",
        message: "Cargando catálogo oficial de recarga…",
      },
    });
    active.postMessage({
      kind: "run",
      id: ++requestId.current,
      url: SERVICE_URL,
      origin,
      destination,
      profile,
    });
  }
  function validate(
    key: string,
    strategy: "fastest" | "balanced" | "economic",
  ) {
    if (state.validating) return;
    const active = getWorker();
    setStored({
      key: inputKey,
      state: { ...state, validating: true, message: "Confirmando geometría…" },
    });
    active.postMessage({
      kind: "validate",
      id: ++requestId.current,
      key,
      strategy,
    });
  }
  return { state, enabled: Boolean(SERVICE_URL), reset, run, validate };
}
