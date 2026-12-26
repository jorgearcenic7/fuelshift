// Ciclo de vida de la pantalla de carga del mapa, sin React ni DOM: reloj y
// temporizadores inyectados para poder probar cada umbral.
//
// - El fondo blanco cubre la página desde el HTML estático; el contenido
//   (logo, indicador y texto) solo aparece a partir de `showAfterMs`. Si la base
//   está lista antes, la pantalla se retira sin haberse llegado a ver.
// - Una vez visible, se mantiene al menos `minVisibleMs` para que no parpadee.
// - A los `slowAfterMs` avisa de que tarda más de lo normal y ofrece entrar.
// - A los `maxWaitMs` entra igualmente: nunca bloquea de forma indefinida. Lo
//   que falte sigue cargando dentro de la aplicación con su propio aviso.
// - Los umbrales cuentan desde el primer pintado (`startedAt`), no desde que
//   se crea el controlador: una hidratación lenta no alarga la espera. Si al
//   crearlo ya se ha superado un umbral, se aplica en el acto. Si JavaScript
//   no llega a hidratar, la salida la da el CSS de la pantalla (BootSplash).
// - Un fallo crítico detiene la espera hasta reintentar o continuar.
// - Si la pantalla llegó a verse y todo cargó bien, muestra el cierre del
//   diseño (punto verde y onda) durante `completeMs` antes del fundido, que
//   deja terminar la animación: el cierre no debe alargar la espera. Con
//   algún paso fallido o incompleto, o sin haberse visto, se retira sin ese
//   cierre.

export const SPLASH_TIMING = {
  showAfterMs: 300,
  minVisibleMs: 500,
  slowAfterMs: 8_000,
  maxWaitMs: 20_000,
  completeMs: 100,
  exitMs: 200,
} as const;

export type SplashTiming = { [K in keyof typeof SPLASH_TIMING]: number };

export type SplashPhase =
  /** Esperando la base mínima; el contenido aparece tras `showAfterMs`. */
  | "waiting"
  /** Sigue esperando tras `slowAfterMs`. */
  | "slow"
  /** Fallo crítico: se ofrece reintentar. */
  | "error"
  /** Base completa: cierre visual antes del fundido. */
  | "complete"
  /** Fundido de salida. */
  | "leaving"
  /** Retirada: la aplicación queda interactiva. */
  | "done";

export interface SplashState {
  phase: SplashPhase;
  /** Mensaje del fallo crítico (solo en "error"). */
  error: string | null;
  /** Por qué se retiró; útil para medir y depurar. */
  exitReason: "ready" | "timeout" | "skipped" | null;
  /** Pasó por el cierre: el punto verde sigue visible durante el fundido. */
  completed: boolean;
}

export interface SplashClock {
  now: () => number;
  setTimeout: (callback: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export interface SplashController {
  getState: () => SplashState;
  /**
   * La base mínima está lista. `celebrate` solo cuando los tres pasos se
   * completaron sin fallos: entonces se muestra el cierre del diseño.
   */
  ready: (options?: { celebrate?: boolean }) => void;
  /** Fallo crítico de la carga. */
  fail: (message: string) => void;
  /** Vuelve a esperar tras un fallo; quien llama relanza la carga. */
  retry: () => void;
  /** El usuario decide entrar sin esperar. */
  skip: () => void;
  dispose: () => void;
}

export function createSplashController({
  clock,
  onChange,
  timing = SPLASH_TIMING,
  startedAt = clock.now(),
}: {
  clock: SplashClock;
  onChange: (state: SplashState) => void;
  timing?: SplashTiming;
  /**
   * Origen de los tiempos: cuándo se pintó la pantalla. En el navegador es el
   * primer pintado del HTML estático, anterior a este controlador; el retardo
   * CSS del contenido cuenta desde ese momento.
   */
  startedAt?: number;
}): SplashController {
  let state: SplashState = {
    phase: "waiting",
    error: null,
    exitReason: null,
    completed: false,
  };
  let waitStart = startedAt;
  const timers = new Set<unknown>();

  function set(next: Partial<SplashState>) {
    state = { ...state, ...next };
    onChange(state);
  }

  function schedule(callback: () => void, delay: number) {
    const handle = clock.setTimeout(
      () => {
        timers.delete(handle);
        callback();
      },
      Math.max(0, delay),
    );
    timers.add(handle);
  }

  function clearAll() {
    for (const handle of timers) clock.clearTimeout(handle);
    timers.clear();
  }

  const elapsed = () => clock.now() - startedAt;
  const isWaiting = () => state.phase === "waiting" || state.phase === "slow";

  function leave(reason: NonNullable<SplashState["exitReason"]>) {
    clearAll();
    set({ phase: "leaving", exitReason: reason, error: null });
    schedule(() => set({ phase: "done" }), timing.exitMs);
  }

  /** `from`: primer pintado al empezar; el momento del reintento después. */
  function startWaiting(from: number) {
    waitStart = from;
    const since = clock.now() - from;
    if (since >= timing.maxWaitMs) {
      // Hidratación más lenta que la espera máxima: se retira ya, sin volver
      // a mostrar una pantalla que el CSS de emergencia ya habrá ocultado.
      leave("timeout");
      return;
    }
    if (since >= timing.slowAfterMs) set({ phase: "slow" });
    else {
      schedule(() => {
        if (isWaiting()) set({ phase: "slow" });
      }, timing.slowAfterMs - since);
    }
    schedule(() => {
      if (isWaiting()) leave("timeout");
    }, timing.maxWaitMs - since);
  }

  startWaiting(startedAt);

  return {
    getState: () => state,
    ready({ celebrate = false } = {}) {
      if (!isWaiting()) return;
      const now = elapsed();
      if (now < timing.showAfterMs) {
        // El contenido aún no se ha visto: se retira sin esperar el mínimo
        // ni mostrar el cierre.
        leave("ready");
        return;
      }
      // Visible desde `showAfterMs` (o desde el reintento): mínimo garantizado.
      const visibleSince = Math.max(timing.showAfterMs, waitStart - startedAt);
      const remaining = visibleSince + timing.minVisibleMs - now;
      clearAll();
      if (celebrate) {
        // El cierre forma parte del mínimo visible; no se suman.
        set({ phase: "complete", completed: true });
        schedule(() => leave("ready"), Math.max(timing.completeMs, remaining));
        return;
      }
      if (remaining <= 0) {
        leave("ready");
        return;
      }
      schedule(() => leave("ready"), remaining);
    },
    fail(message) {
      if (!isWaiting()) return;
      clearAll();
      set({ phase: "error", error: message });
    },
    retry() {
      if (state.phase !== "error") return;
      set({ phase: "waiting", error: null });
      startWaiting(clock.now());
    },
    skip() {
      if (state.phase === "leaving" || state.phase === "done") return;
      leave(state.phase === "complete" ? "ready" : "skipped");
    },
    dispose: clearAll,
  };
}

export type BootStepStatus = "loading" | "ready" | "failed";

export interface BootStatus {
  /** Gasolineras: imprescindibles para la primera vista y el ranking. */
  fuel: BootStepStatus;
  fuelError: string | null;
  /**
   * Provincias de carburantes cargadas, fallidas y total del manifiesto
   * (`null` mientras no se conoce). Es el único paso con avance intermedio
   * medible; con alguna fallida, la carga queda incompleta.
   */
  fuelProvinces: { loaded: number; failed: number; total: number | null };
  /**
   * Índice de recarga: si falla, la aplicación lo indica en su píldora.
   * "failed" también cuando no está publicado: no hay cargadores que mostrar.
   */
  charging: BootStepStatus;
  /** Mapa base: si falla, la lista sigue siendo utilizable. */
  map: BootStepStatus;
}

/**
 * Base mínima de la primera vista. Recarga y mapa base fallan por separado
 * dentro de la aplicación (ADR 0010). Un fallo de carburantes con cargadores
 * disponibles es un aviso que no tapa el mapa (DESIGN.md); solo es crítico
 * cuando tampoco hay cargadores.
 */
export function bootOutcome(
  status: BootStatus,
):
  | { kind: "waiting" }
  | { kind: "ready" }
  | { kind: "failed"; message: string } {
  if (status.fuel === "failed") {
    if (status.charging === "loading") return { kind: "waiting" };
    if (status.charging === "ready") return { kind: "ready" };
    return {
      kind: "failed",
      message:
        status.fuelError ??
        "No se pudieron cargar los precios oficiales de carburantes.",
    };
  }
  if (
    status.fuel === "ready" &&
    status.charging !== "loading" &&
    status.map !== "loading"
  ) {
    return { kind: "ready" };
  }
  return { kind: "waiting" };
}

export type BootStepKey = "fuel" | "charging" | "map";
export type BootStepState =
  | "pending"
  | "active"
  | "done"
  /** Terminó con datos, pero faltan partes (provincias sin cargar). */
  | "partial"
  | "failed";

/** Orden de los chips y de la línea de estado. */
export const BOOT_STEPS: readonly { key: BootStepKey; label: string }[] = [
  { key: "fuel", label: "Gasolineras" },
  { key: "charging", label: "Cargadores" },
  { key: "map", label: "Mapa" },
];

const ACTIVE_TEXT: Record<BootStepKey, string> = {
  fuel: "Cargando precios de carburantes",
  charging: "Cargando puntos de recarga",
  map: "Preparando el mapa",
};

/** Todo terminó, pero con algún paso fallido o incompleto. */
export const PARTIAL_TEXT = "Carga incompleta: se mostrará lo disponible";

/** Carburantes cargados, pero sin todas las provincias del manifiesto. */
function fuelIncomplete(status: BootStatus): boolean {
  const { loaded, failed, total } = status.fuelProvinces;
  return (
    status.fuel === "ready" &&
    (failed > 0 || (total !== null && loaded < total))
  );
}

/**
 * Avance real de la base mínima, de 0 a 100. Cada paso pesa un tercio. Solo
 * avanza cuando termina algo: una provincia de carburantes (de las del
 * manifiesto), el índice de recarga o el mapa base, que no tiene avance
 * intermedio medible. Un paso fallido también ha terminado.
 */
export function bootProgress(status: BootStatus): number {
  const { loaded, failed, total } = status.fuelProvinces;
  // Una provincia fallida también ha terminado: el trazo no se queda atascado.
  const fuel =
    status.fuel !== "loading"
      ? 1
      : total && total > 0
        ? Math.min(loaded + failed, total) / total
        : 0;
  const charging = status.charging === "loading" ? 0 : 1;
  const map = status.map === "loading" ? 0 : 1;
  return Math.round(((fuel + charging + map) / 3) * 100);
}

/**
 * Estado de cada chip. Las cargas van en paralelo; se marca como activo el
 * primer paso pendiente, el mismo que nombra la línea de estado.
 */
export function bootSteps(
  status: BootStatus,
): Record<BootStepKey, BootStepState> {
  let activeShown = false;
  const result = {} as Record<BootStepKey, BootStepState>;
  for (const { key } of BOOT_STEPS) {
    const step = status[key];
    if (key === "fuel" && fuelIncomplete(status)) result[key] = "partial";
    else if (step === "ready") result[key] = "done";
    else if (step === "failed") result[key] = "failed";
    else {
      result[key] = activeShown ? "pending" : "active";
      activeShown = true;
    }
  }
  return result;
}

/**
 * Línea de estado según la fase real. «Todo listo» solo con la carga completa;
 * si terminó con fallos o provincias sin cargar, lo dice.
 */
export function bootStatusText(status: BootStatus, phase: SplashPhase): string {
  // También durante el fundido que sigue al cierre: el texto no retrocede.
  if (phase === "complete" || bootCompleted(status)) return "Todo listo";
  const pending = BOOT_STEPS.find(({ key }) => status[key] === "loading");
  return pending ? ACTIVE_TEXT[pending.key] : PARTIAL_TEXT;
}

/**
 * Los tres pasos terminaron sin fallos y con todas las provincias: solo
 * entonces se muestra el cierre del diseño (punto verde).
 */
export function bootCompleted(status: BootStatus): boolean {
  return (
    BOOT_STEPS.every(({ key }) => status[key] === "ready") &&
    !fuelIncomplete(status)
  );
}
