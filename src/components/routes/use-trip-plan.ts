import { useEffect, useMemo, useRef, useState } from "react";
import { trackAnalytics } from "@/data/analytics-client";

import { withRoutingCache } from "@/data/road-routing/cache";
import { RoutingError } from "@/domain/refuel/road-routing";
import {
  createWorkerRoutingProvider,
  routingServiceUrl,
} from "@/data/road-routing/worker-client";
import {
  describeValidation,
  type TripNotice,
  type ValidationAttempt,
} from "@/domain/routes/trip-view";
import {
  toTripConditions,
  toTripVehicle,
  type RouteVehicle,
} from "@/domain/routes/vehicle";
import type { Coordinates, Station } from "@/domain/stations";
import { DEFAULT_PLAN_BUDGET } from "@/domain/trip-plan/credits";
import {
  createTripPlanner,
  replanLocally,
  type PlanSession,
  type TripPlan,
  type TripPlanResult,
} from "@/domain/trip-plan/planner";
import type { StrategyId } from "@/domain/trip-plan/strategies";

// Estado del planificador de varias paradas. Solo se consulta el servicio de
// rutas al pulsar «Calcular» (ruta directa y, si hace falta repostar, una
// operación `legs`) y al pedir «Confirmar con la ruta real». Cambiar el
// vehículo, el combustible al salir o el tiempo extra se recalcula en local
// sobre la ruta y las matrices ya pagadas.

export interface TripRequest {
  origin: Coordinates;
  destination: Coordinates;
  vehicle: RouteVehicle;
  /** Hora de salida elegida, o la del cálculo si se sale ahora. */
  departAt: number;
}

export type TripPlanState =
  | { phase: "idle" }
  | { phase: "loading"; request: TripRequest }
  | {
      phase: "done";
      request: TripRequest;
      result: TripPlanResult<Station>;
    };

/** URL del Worker fijada al compilar; sin ella no se hace ninguna petición. */
const SERVICE_URL = routingServiceUrl();

function sameSettings(
  session: PlanSession<Station>,
  vehicle: RouteVehicle,
  extraSeconds: number,
): boolean {
  const trip = toTripVehicle(vehicle);
  return (
    session.extraSeconds === extraSeconds &&
    session.conditions.initialFuel === toTripConditions(vehicle).initialFuel &&
    (Object.keys(trip) as (keyof typeof trip)[]).every(
      (field) => session.vehicle[field] === trip[field],
    )
  );
}

export function useTripPlan({
  stations,
  pricesRetrievedAt,
  vehicle,
  extraSeconds,
}: {
  stations: readonly Station[];
  pricesRetrievedAt: string | null;
  vehicle: RouteVehicle;
  extraSeconds: number;
}) {
  const planner = useMemo(
    () =>
      // La caché de sesión evita repetir (y pagar) una consulta idéntica:
      // recalcular el mismo viaje o volver a confirmar la misma alternativa.
      SERVICE_URL
        ? createTripPlanner(
            withRoutingCache(
              createWorkerRoutingProvider({ baseUrl: SERVICE_URL }),
            ),
          )
        : null,
    [],
  );
  const [state, setState] = useState<TripPlanState>({ phase: "idle" });
  const [attempts, setAttempts] = useState<Record<string, ValidationAttempt>>(
    {},
  );
  const [validationNotice, setValidationNotice] = useState<TripNotice | null>(
    null,
  );
  // Cada cálculo lleva un número: una respuesta tardía de un cálculo
  // sustituido o cancelado se descarta en lugar de mostrarse.
  const generation = useRef(0);
  const validationController = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      generation.current += 1;
      planner?.cancel();
      validationController.current?.abort();
    },
    [planner],
  );

  const base =
    state.phase === "done" && state.result.status === "ok"
      ? state.result.plan
      : null;

  // Recálculo local con los datos vigentes; sin red.
  const view: TripPlanResult<Station> | null = useMemo(() => {
    if (state.phase !== "done") return null;
    if (!base) return state.result;
    if (sameSettings(base.session, vehicle, extraSeconds)) {
      return { status: "ok", plan: base };
    }
    return replanLocally(base.session, {
      vehicle: toTripVehicle(vehicle),
      conditions: toTripConditions(vehicle),
      extraSeconds,
    });
  }, [state, base, vehicle, extraSeconds]);

  function clearValidation() {
    validationController.current?.abort();
    validationController.current = null;
    setAttempts({});
    setValidationNotice(null);
  }

  async function run(request: TripRequest) {
    if (!planner || !pricesRetrievedAt) return;
    generation.current += 1;
    const id = generation.current;
    clearValidation();
    setState({ phase: "loading", request });
    let result: TripPlanResult<Station>;
    try {
      result = await planner.plan({
        stations,
        origin: request.origin,
        destination: request.destination,
        vehicle: toTripVehicle(request.vehicle),
        conditions: toTripConditions(request.vehicle),
        pricesRetrievedAt,
        departAt: request.departAt,
        extraSeconds,
      });
    } catch {
      // Los fallos del servicio vuelven como resultado tipado; aquí solo llega
      // un defecto inesperado. Se muestra como servicio no disponible para no
      // dejar el panel calculando indefinidamente.
      result = {
        status: "error",
        error: new RoutingError(
          "unavailable",
          "No se ha podido completar el cálculo.",
        ),
        credits: { limits: DEFAULT_PLAN_BUDGET, records: [] },
      };
    }
    if (id !== generation.current) return;
    if (result.status === "ok")
      trackAnalytics({
        event: "plan_completed",
        page: "rutas",
        detail: "fuel",
      });
    else if (result.status === "error")
      trackAnalytics({
        event: "functional_error",
        page: "rutas",
        detail: "planning",
      });
    setState({ phase: "done", request, result });
  }

  function reset() {
    generation.current += 1;
    planner?.cancel();
    clearValidation();
    setState({ phase: "idle" });
  }

  const validating = Object.values(attempts).some(
    (attempt) => attempt.phase === "running",
  );

  /**
   * Confirma una alternativa con una ruta que pasa por todas sus paradas.
   * Una sola a la vez: el planificador las encola y el presupuesto del plan
   * (2 confirmaciones) se aplica sobre la versión más reciente.
   */
  async function validate(key: string, strategy: StrategyId | null) {
    if (!planner || !base || validating) return;
    // El planificador valida sobre su última versión del plan: se alinea
    // antes con el vehículo y el tiempo extra que se están mostrando.
    const current = planner.replan(base, {
      vehicle: toTripVehicle(vehicle),
      conditions: toTripConditions(vehicle),
      extraSeconds,
    });
    if (current.status !== "ok") return;
    const id = generation.current;
    const controller = new AbortController();
    validationController.current = controller;
    setValidationNotice(null);
    setAttempts((previous) => ({ ...previous, [key]: { phase: "running" } }));
    let outcome;
    try {
      outcome = await planner.validate(current.plan, key, {
        ...(strategy ? { strategy } : {}),
        signal: controller.signal,
      });
    } catch {
      // Solo un defecto inesperado llega aquí: los fallos del servicio vuelven
      // como resultado tipado.
      if (id !== generation.current) return;
      const notice: TripNotice = {
        tone: "error",
        title: "No se ha podido confirmar",
        message:
          "Inténtalo de nuevo; el itinerario sigue siendo una estimación.",
      };
      setAttempts((previous) => ({
        ...previous,
        [key]: { phase: "failed", notice },
      }));
      setValidationNotice(notice);
      return;
    }
    if (id !== generation.current || controller.signal.aborted) return;
    const notice = describeValidation(outcome);
    setState((previous) =>
      previous.phase === "done"
        ? {
            ...previous,
            result: { status: "ok", plan: outcome.plan as TripPlan<Station> },
          }
        : previous,
    );
    setAttempts((previous) => {
      const next = { ...previous };
      delete next[key];
      const failed =
        outcome.status === "not-evaluated" ||
        outcome.status === "budget-exhausted";
      if (failed && notice) next[key] = { phase: "failed", notice };
      return next;
    });
    setValidationNotice(notice);
  }

  return {
    enabled: planner !== null,
    state,
    view,
    run,
    reset,
    validate,
    validating,
    attempts,
    validationNotice,
    dismissValidationNotice: () => setValidationNotice(null),
  };
}
