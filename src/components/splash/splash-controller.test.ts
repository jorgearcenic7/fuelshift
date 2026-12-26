import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  bootCompleted,
  bootOutcome,
  bootProgress,
  bootStatusText,
  bootSteps,
  createSplashController,
  PARTIAL_TEXT,
  SPLASH_TIMING,
  type BootStatus,
  type SplashState,
} from "./splash-controller";

describe("createSplashController", () => {
  let states: SplashState[];

  beforeEach(() => {
    vi.useFakeTimers();
    states = [];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function start(startedAt = 0) {
    vi.setSystemTime(startedAt);
    return createSplashController({
      clock: {
        now: () => Date.now(),
        setTimeout: (callback, ms) => setTimeout(callback, ms),
        clearTimeout: (handle) =>
          clearTimeout(handle as ReturnType<typeof setTimeout>),
      },
      onChange: (state) => states.push(state),
      startedAt: 0,
    });
  }

  const phase = (controller: ReturnType<typeof start>) =>
    controller.getState().phase;

  it("no se muestra si la base está lista antes de 300 ms", () => {
    const controller = start();
    vi.advanceTimersByTime(SPLASH_TIMING.showAfterMs - 50);
    controller.ready();
    expect(phase(controller)).toBe("leaving");
    expect(controller.getState().exitReason).toBe("ready");
    vi.advanceTimersByTime(SPLASH_TIMING.exitMs);
    expect(phase(controller)).toBe("done");
  });

  it("una vez visible se mantiene el mínimo", () => {
    const controller = start();
    vi.advanceTimersByTime(400);
    controller.ready();
    // Visible desde `showAfterMs`: debe seguir hasta cumplir `minVisibleMs`.
    expect(phase(controller)).toBe("waiting");
    vi.advanceTimersByTime(
      SPLASH_TIMING.showAfterMs + SPLASH_TIMING.minVisibleMs - 401,
    );
    expect(phase(controller)).toBe("waiting");
    vi.advanceTimersByTime(1);
    expect(phase(controller)).toBe("leaving");
    vi.advanceTimersByTime(SPLASH_TIMING.exitMs);
    expect(phase(controller)).toBe("done");
  });

  it("sale en cuanto está lista si ya cumplió el mínimo", () => {
    const controller = start();
    vi.advanceTimersByTime(2_000);
    controller.ready();
    expect(phase(controller)).toBe("leaving");
  });

  it("avisa a los 8 s y entra al alcanzar el límite máximo", () => {
    const controller = start();
    vi.advanceTimersByTime(SPLASH_TIMING.slowAfterMs - 1);
    expect(phase(controller)).toBe("waiting");
    vi.advanceTimersByTime(1);
    expect(phase(controller)).toBe("slow");
    vi.advanceTimersByTime(SPLASH_TIMING.maxWaitMs - SPLASH_TIMING.slowAfterMs);
    expect(controller.getState()).toMatchObject({
      phase: "leaving",
      exitReason: "timeout",
    });
  });

  it("permite entrar sin esperar", () => {
    const controller = start();
    vi.advanceTimersByTime(SPLASH_TIMING.slowAfterMs);
    controller.skip();
    expect(controller.getState()).toMatchObject({
      phase: "leaving",
      exitReason: "skipped",
    });
  });

  it("un fallo crítico detiene los plazos hasta reintentar", () => {
    const controller = start();
    vi.advanceTimersByTime(1_000);
    controller.fail("Sin conexión.");
    expect(controller.getState()).toMatchObject({
      phase: "error",
      error: "Sin conexión.",
    });
    // Ni el aviso de lentitud ni el límite máximo retiran el error.
    vi.advanceTimersByTime(SPLASH_TIMING.maxWaitMs * 2);
    expect(phase(controller)).toBe("error");
    // Una respuesta tardía de la carga fallida no lo retira.
    controller.ready();
    expect(phase(controller)).toBe("error");
  });

  it("al reintentar vuelve a esperar con plazos nuevos", () => {
    const controller = start();
    vi.advanceTimersByTime(1_000);
    controller.fail("Sin conexión.");
    vi.advanceTimersByTime(5_000);
    controller.retry();
    expect(controller.getState()).toMatchObject({
      phase: "waiting",
      error: null,
    });
    vi.advanceTimersByTime(SPLASH_TIMING.slowAfterMs);
    expect(phase(controller)).toBe("slow");
    controller.ready();
    expect(phase(controller)).toBe("leaving");
  });

  it("tras reintentar mantiene el mínimo visible desde el reintento", () => {
    const controller = start();
    vi.advanceTimersByTime(1_000);
    controller.fail("Sin conexión.");
    controller.retry();
    vi.advanceTimersByTime(100);
    controller.ready();
    expect(phase(controller)).toBe("waiting");
    vi.advanceTimersByTime(SPLASH_TIMING.minVisibleMs - 100);
    expect(phase(controller)).toBe("leaving");
  });

  it("con todo listo, muestra el cierre y después funde", () => {
    const controller = start();
    vi.advanceTimersByTime(2_000);
    controller.ready({ celebrate: true });
    expect(controller.getState()).toMatchObject({
      phase: "complete",
      completed: true,
    });
    vi.advanceTimersByTime(SPLASH_TIMING.completeMs - 1);
    expect(phase(controller)).toBe("complete");
    vi.advanceTimersByTime(1);
    expect(controller.getState()).toMatchObject({
      phase: "leaving",
      exitReason: "ready",
      completed: true,
    });
  });

  it("el cierre cuenta dentro del mínimo visible, sin sumarse", () => {
    const controller = start();
    vi.advanceTimersByTime(400);
    controller.ready({ celebrate: true });
    expect(phase(controller)).toBe("complete");
    // El mínimo visible acaba después del cierre.
    vi.advanceTimersByTime(
      SPLASH_TIMING.showAfterMs + SPLASH_TIMING.minVisibleMs - 401,
    );
    expect(phase(controller)).toBe("complete");
    vi.advanceTimersByTime(1);
    expect(phase(controller)).toBe("leaving");
  });

  it("sin haberse visto no hay cierre aunque todo esté listo", () => {
    const controller = start();
    vi.advanceTimersByTime(SPLASH_TIMING.showAfterMs - 50);
    controller.ready({ celebrate: true });
    expect(controller.getState()).toMatchObject({
      phase: "leaving",
      completed: false,
    });
  });

  it("durante el cierre no se acepta un fallo tardío", () => {
    const controller = start();
    vi.advanceTimersByTime(2_000);
    controller.ready({ celebrate: true });
    controller.fail("tarde");
    expect(phase(controller)).toBe("complete");
    controller.skip();
    expect(controller.getState()).toMatchObject({
      phase: "leaving",
      exitReason: "ready",
    });
  });

  // start(n): el controlador se crea n ms después del primer pintado, como
  // cuando la hidratación tarda.
  it("los umbrales cuentan desde el primer pintado, no desde la hidratación", () => {
    const controller = start(5_000);
    expect(phase(controller)).toBe("waiting");
    vi.advanceTimersByTime(SPLASH_TIMING.slowAfterMs - 5_000 - 1);
    expect(phase(controller)).toBe("waiting");
    vi.advanceTimersByTime(1);
    expect(phase(controller)).toBe("slow");
    vi.advanceTimersByTime(SPLASH_TIMING.maxWaitMs - SPLASH_TIMING.slowAfterMs);
    expect(controller.getState()).toMatchObject({
      phase: "leaving",
      exitReason: "timeout",
    });
    // 20 s desde el pintado, no 25 s.
    expect(Date.now()).toBe(SPLASH_TIMING.maxWaitMs);
  });

  it("con la hidratación pasados 8 s, avisa en el acto", () => {
    const controller = start(9_000);
    expect(phase(controller)).toBe("slow");
    vi.advanceTimersByTime(SPLASH_TIMING.maxWaitMs - 9_000);
    expect(phase(controller)).toBe("leaving");
  });

  it("con la hidratación pasada la espera máxima, se retira sin volver a mostrarse", () => {
    const controller = start(SPLASH_TIMING.maxWaitMs + 1_000);
    // El primer estado ya es la retirada: nunca vuelve a "waiting".
    expect(states.map((state) => state.phase)).toEqual(["leaving"]);
    expect(controller.getState().exitReason).toBe("timeout");
    controller.ready({ celebrate: true });
    expect(phase(controller)).toBe("leaving");
    vi.advanceTimersByTime(SPLASH_TIMING.exitMs);
    expect(phase(controller)).toBe("done");
  });

  it("no programa nada tras liberarse", () => {
    const controller = start();
    controller.dispose();
    vi.advanceTimersByTime(SPLASH_TIMING.maxWaitMs);
    expect(states).toEqual([]);
  });
});

describe("bootOutcome", () => {
  const ready: BootStatus = {
    fuel: "ready",
    fuelError: null,
    fuelProvinces: { loaded: 52, failed: 0, total: 52 },
    charging: "ready",
    map: "ready",
  };

  it("espera mientras falte una parte de la base mínima", () => {
    expect(bootOutcome({ ...ready, fuel: "loading" }).kind).toBe("waiting");
    expect(bootOutcome({ ...ready, charging: "loading" }).kind).toBe("waiting");
    expect(bootOutcome({ ...ready, map: "loading" }).kind).toBe("waiting");
  });

  it("los fallos de recarga o del mapa base no bloquean", () => {
    expect(
      bootOutcome({ ...ready, charging: "failed", map: "failed" }).kind,
    ).toBe("ready");
  });

  it("el fallo de carburantes sin cargadores es crítico", () => {
    expect(
      bootOutcome({
        ...ready,
        fuel: "failed",
        fuelError: "HTTP 500",
        charging: "failed",
      }),
    ).toEqual({ kind: "failed", message: "HTTP 500" });
    expect(
      bootOutcome({ ...ready, fuel: "failed", charging: "failed" }),
    ).toMatchObject({ kind: "failed" });
  });

  it("con cargadores disponibles, el fallo de carburantes no tapa el mapa", () => {
    expect(bootOutcome({ ...ready, fuel: "failed" }).kind).toBe("ready");
    // Hasta saber si habrá cargadores, se espera.
    expect(
      bootOutcome({ ...ready, fuel: "failed", charging: "loading" }).kind,
    ).toBe("waiting");
  });
});

describe("avance, pasos y estado de la carga", () => {
  const loading: BootStatus = {
    fuel: "loading",
    fuelError: null,
    fuelProvinces: { loaded: 0, failed: 0, total: null },
    charging: "loading",
    map: "loading",
  };

  it("sin nada terminado el avance es 0", () => {
    expect(bootProgress(loading)).toBe(0);
  });

  it("avanza por provincias de carburantes cargadas, un tercio en total", () => {
    const fuel = (loaded: number) =>
      bootProgress({
        ...loading,
        fuelProvinces: { loaded, failed: 0, total: 52 },
      });
    expect(fuel(0)).toBe(0);
    expect(fuel(26)).toBe(17);
    expect(fuel(52)).toBe(33);
    // Sin manifiesto aún, no se inventa avance.
    expect(
      bootProgress({
        ...loading,
        fuelProvinces: { loaded: 5, failed: 0, total: null },
      }),
    ).toBe(0);
  });

  it("el índice de recarga y el mapa base suman su tercio al terminar", () => {
    expect(bootProgress({ ...loading, charging: "ready" })).toBe(33);
    expect(bootProgress({ ...loading, charging: "ready", map: "failed" })).toBe(
      67,
    );
    expect(
      bootProgress({
        ...loading,
        fuel: "ready",
        charging: "ready",
        map: "ready",
      }),
    ).toBe(100);
  });

  it("el avance nunca retrocede mientras carga y no pasa de 100", () => {
    let previous = 0;
    for (let loaded = 0; loaded <= 60; loaded += 1) {
      const value = bootProgress({
        ...loading,
        fuelProvinces: { loaded, failed: 0, total: 52 },
      });
      expect(value).toBeGreaterThanOrEqual(previous);
      expect(value).toBeLessThanOrEqual(100);
      previous = value;
    }
  });

  it("marca como activo el primer paso pendiente, como la línea de estado", () => {
    expect(bootSteps(loading)).toEqual({
      fuel: "active",
      charging: "pending",
      map: "pending",
    });
    expect(bootStatusText(loading, "waiting")).toBe(
      "Cargando precios de carburantes",
    );
    const fuelDone = { ...loading, fuel: "ready" as const };
    expect(bootSteps(fuelDone)).toEqual({
      fuel: "done",
      charging: "active",
      map: "pending",
    });
    expect(bootStatusText(fuelDone, "waiting")).toBe(
      "Cargando puntos de recarga",
    );
    const onlyMap = { ...fuelDone, charging: "failed" as const };
    expect(bootSteps(onlyMap)).toEqual({
      fuel: "done",
      charging: "failed",
      map: "active",
    });
    expect(bootStatusText(onlyMap, "slow")).toBe("Preparando el mapa");
  });

  it("«Todo listo» y el cierre solo con los tres pasos completos", () => {
    const all: BootStatus = {
      ...loading,
      fuel: "ready",
      charging: "ready",
      map: "ready",
    };
    expect(bootStatusText(all, "complete")).toBe("Todo listo");
    // Durante el fundido posterior no vuelve a «Preparando el mapa».
    expect(bootStatusText(all, "leaving")).toBe("Todo listo");
    expect(bootCompleted(all)).toBe(true);
    expect(bootCompleted({ ...all, charging: "failed" })).toBe(false);
    expect(bootCompleted({ ...all, map: "loading" })).toBe(false);
  });

  describe("carga completa, parcial y fallida", () => {
    const complete: BootStatus = {
      fuel: "ready",
      fuelError: null,
      fuelProvinces: { loaded: 52, failed: 0, total: 52 },
      charging: "ready",
      map: "ready",
    };
    const someFailed: BootStatus = {
      ...complete,
      fuelProvinces: { loaded: 50, failed: 2, total: 52 },
    };

    it("completa: «Todo listo», chips listos y cierre", () => {
      expect(bootCompleted(complete)).toBe(true);
      expect(bootStatusText(complete, "waiting")).toBe("Todo listo");
      expect(bootSteps(complete).fuel).toBe("done");
    });

    it("con provincias fallidas no hay «Todo listo» ni cierre verde", () => {
      expect(bootOutcome(someFailed).kind).toBe("ready");
      expect(bootCompleted(someFailed)).toBe(false);
      expect(bootSteps(someFailed)).toEqual({
        fuel: "partial",
        charging: "done",
        map: "done",
      });
      for (const phase of ["waiting", "slow", "leaving"] as const) {
        expect(bootStatusText(someFailed, phase)).toBe(PARTIAL_TEXT);
      }
      expect(bootProgress(someFailed)).toBe(100);
    });

    it("faltan provincias del manifiesto aunque ninguna conste como fallida", () => {
      const missing: BootStatus = {
        ...complete,
        fuelProvinces: { loaded: 51, failed: 0, total: 52 },
      };
      expect(bootCompleted(missing)).toBe(false);
      expect(bootSteps(missing).fuel).toBe("partial");
      expect(bootStatusText(missing, "waiting")).toBe(PARTIAL_TEXT);
    });

    it("un paso fallido no crítico también es carga parcial", () => {
      for (const status of [
        { ...complete, charging: "failed" as const },
        { ...complete, map: "failed" as const },
        // Carburantes fallidos con cargadores: entra con aviso.
        {
          ...complete,
          fuel: "failed" as const,
          fuelProvinces: { loaded: 0, failed: 52, total: 52 },
        },
      ]) {
        expect(bootOutcome(status).kind).toBe("ready");
        expect(bootCompleted(status)).toBe(false);
        expect(bootStatusText(status, "waiting")).toBe(PARTIAL_TEXT);
      }
    });

    it("las provincias fallidas cuentan como terminadas en el avance", () => {
      const loading: BootStatus = {
        ...complete,
        fuel: "loading",
        fuelProvinces: { loaded: 20, failed: 6, total: 52 },
        charging: "loading",
        map: "loading",
      };
      expect(bootProgress(loading)).toBe(17);
    });

    it("el controlador solo muestra el cierre con la carga completa", () => {
      vi.useFakeTimers();
      const states: SplashState[] = [];
      const controller = createSplashController({
        clock: {
          now: () => Date.now(),
          setTimeout: (callback, ms) => setTimeout(callback, ms),
          clearTimeout: (handle) =>
            clearTimeout(handle as ReturnType<typeof setTimeout>),
        },
        onChange: (state) => states.push(state),
        startedAt: Date.now(),
      });
      vi.advanceTimersByTime(1_000);
      controller.ready({ celebrate: bootCompleted(someFailed) });
      expect(controller.getState()).toMatchObject({
        phase: "leaving",
        completed: false,
      });
      expect(states.some((state) => state.phase === "complete")).toBe(false);
      vi.useRealTimers();
    });
  });
});
