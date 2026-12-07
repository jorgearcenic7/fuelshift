/**
 * Coordinación de planificaciones común a todos los motores: una sola
 * planificación activa, deduplicación de peticiones idénticas, cancelación,
 * descarte de respuestas tardías y validaciones de una en una sobre la versión
 * más reciente de cada plan. No conoce la energía del vehículo: el motor le da
 * la clave, el cálculo y la forma de marcar un resultado cancelado.
 *
 * Cancelar no recupera créditos de lo ya enviado al proveedor, pero evita las
 * consultas siguientes. Tampoco crea cupos: cada plan gasta de su propio
 * presupuesto, que el motor arrastra en sus resultados.
 */

export interface CoordinatedPlan {
  session: { planId: string };
}

export interface PlanCoordinatorEngine<
  Request extends { signal?: AbortSignal },
  Result,
  Plan extends CoordinatedPlan,
  Changes,
  Options extends { strategy?: string; signal?: AbortSignal },
  Outcome extends { plan: Plan },
> {
  /** Todo lo que cambia las consultas o el resultado; iguales, se comparten. */
  key(request: Request): string;
  plan(request: Request): Promise<Result>;
  /** Resultado de un cálculo sustituido o cancelado; conserva lo ya gastado. */
  aborted(result: Result): Result;
  planOf(result: Result): Plan | null;
  validate(plan: Plan, key: string, options: Options): Promise<Outcome>;
  /** Descarta datos de otra revisión, conservando el gasto que comunica el motor. */
  supersededValidation(started: Plan, current: Plan, outcome: Outcome): Outcome;
  replan(plan: Plan, changes: Changes): Result;
}

export function createPlanCoordinator<
  Request extends { signal?: AbortSignal },
  Result,
  Plan extends CoordinatedPlan,
  Changes,
  Options extends { strategy?: string; signal?: AbortSignal },
  Outcome extends { plan: Plan },
>(
  engine: PlanCoordinatorEngine<
    Request,
    Result,
    Plan,
    Changes,
    Options,
    Outcome
  >,
) {
  let active: {
    key: string;
    controller: AbortController;
    promise: Promise<Result>;
  } | null = null;
  const latest = new Map<string, Plan>();
  const revisions = new Map<string, number>();
  const pending = new Map<string, Promise<Outcome>>();
  let queue: Promise<void> = Promise.resolve();
  const newest = (plan: Plan) => latest.get(plan.session.planId) ?? plan;
  const revisionOf = (plan: Plan) => revisions.get(plan.session.planId) ?? 0;

  return {
    /**
     * Una petición idéntica en curso se comparte (no se paga dos veces) y una
     * distinta cancela la anterior. La promesa compartida sigue la señal del
     * primer solicitante; una respuesta tardía de un cálculo sustituido se
     * devuelve como cancelada en lugar de mostrarse.
     */
    plan(request: Request): Promise<Result> {
      const key = engine.key(request);
      if (active && active.key === key && !active.controller.signal.aborted) {
        return active.promise;
      }
      active?.controller.abort();
      const controller = new AbortController();
      const forward = () => controller.abort();
      request.signal?.addEventListener("abort", forward, { once: true });
      if (request.signal?.aborted) controller.abort();
      const promise = engine
        .plan({ ...request, signal: controller.signal })
        .then((result) =>
          controller.signal.aborted ? engine.aborted(result) : result,
        )
        .finally(() => {
          request.signal?.removeEventListener("abort", forward);
          if (active?.controller === controller) active = null;
        });
      active = { key, controller, promise };
      return promise;
    },
    cancel() {
      active?.controller.abort();
    },
    /**
     * Valida siempre sobre la versión más reciente de la planificación y de una
     * en una, para que dos clics seguidos o un plan antiguo no repitan rutas ni
     * se salten el presupuesto. Una validación idéntica en curso se comparte.
     */
    validate(plan: Plan, key: string, options: Options): Promise<Outcome> {
      const id = `${plan.session.planId}|${revisionOf(plan)}|${key}|${options.strategy ?? ""}`;
      const running = pending.get(id);
      if (running) return running;
      const tracked = queue
        .then(async () => {
          const started = newest(plan);
          const revision = revisionOf(started);
          const outcome = await engine.validate(started, key, options);
          // replan no espera a la red. Una respuesta anterior solo puede
          // aportar su gasto, nunca recuperar sus entradas o confirmaciones.
          const settled =
            revisionOf(started) === revision
              ? outcome
              : engine.supersededValidation(started, newest(started), outcome);
          latest.set(plan.session.planId, settled.plan);
          return settled;
        })
        .finally(() => pending.delete(id));
      pending.set(id, tracked);
      queue = tracked.then(
        () => undefined,
        () => undefined,
      );
      return tracked;
    },
    /** Recálculo local sobre la versión más reciente, con lo ya validado y gastado. */
    replan(plan: Plan, changes: Changes): Result {
      const result = engine.replan(newest(plan), changes);
      const next = engine.planOf(result);
      if (next) {
        latest.set(plan.session.planId, next);
        revisions.set(plan.session.planId, revisionOf(plan) + 1);
      }
      return result;
    },
  };
}
