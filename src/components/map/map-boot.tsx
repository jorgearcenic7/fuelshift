"use client";

// Portada con pantalla de carga: la aplicación se monta desde el principio
// (mapa y datos cargan en paralelo) pero queda inerte bajo la pantalla hasta
// tener la base mínima de la primera vista. Reintentar vuelve a montar el mapa,
// que relanza todas las cargas; las respuestas válidas siguen en caché.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { BootSplash } from "@/components/splash/boot-splash";
import {
  bootCompleted,
  bootOutcome,
  bootProgress,
  bootStatusText,
  bootSteps,
  createSplashController,
  type BootStatus,
  type SplashController,
  type SplashState,
} from "@/components/splash/splash-controller";

import { FuelMapApp } from "./fuel-map-app";

const INITIAL_BOOT: BootStatus = {
  fuel: "loading",
  fuelError: null,
  fuelProvinces: { loaded: 0, failed: 0, total: null },
  charging: "loading",
  map: "loading",
};

/**
 * Marcas de rendimiento:
 * - «Base lista»: la base mínima de la primera vista ha terminado.
 * - «Pantalla retirada»: empieza el fundido por cualquier motivo (base lista,
 *   espera máxima o «Entrar sin esperar»); la aplicación deja de estar inerte.
 * - «Mapa utilizable»: retirada la pantalla y con la base lista, lo que ocurra
 *   después. Tras una retirada por tiempo o por el usuario, llega cuando
 *   termina la base; si la base falla, no llega.
 */
export const BOOT_MARKS = {
  baseReady: "fuelshift:base-lista",
  dismissed: "fuelshift:pantalla-retirada",
  usable: "fuelshift:mapa-utilizable",
} as const;

const noSubscription = () => () => undefined;

/**
 * Primer pintado de la página: desde ahí cuenta el retardo CSS del contenido.
 * Sin Paint Timing se usa el momento actual, que alarga la espera mínima en
 * lugar de acortarla.
 */
function paintOrigin(): number {
  const paints = performance.getEntriesByType?.("paint") ?? [];
  const entry =
    paints.find((paint) => paint.name === "first-paint") ??
    paints.find((paint) => paint.name === "first-contentful-paint");
  return entry ? entry.startTime : performance.now();
}

function markOnce(name: string) {
  if (
    typeof performance === "undefined" ||
    typeof performance.mark !== "function"
  ) {
    return;
  }
  if (performance.getEntriesByName(name).length > 0) return;
  performance.mark(name);
  // Medida desde el inicio de la navegación (0 en performance.now()).
  performance.measure(name, { start: 0, end: name });
}

export function MapBoot({
  header,
  skipLink,
}: {
  header: ReactNode;
  skipLink: ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  const [boot, setBoot] = useState<BootStatus>(INITIAL_BOOT);
  const [splash, setSplash] = useState<SplashState>({
    phase: "waiting",
    error: null,
    exitReason: null,
    completed: false,
  });
  // Falso en el HTML estático: sin JavaScript la página no queda inerte.
  const hydrated = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  const controllerRef = useRef<SplashController | null>(null);

  // Antes de pintar: si la hidratación llega tras la espera máxima, el
  // controlador retira la pantalla en el acto y no se vuelve a ver.
  useLayoutEffect(() => {
    const controller = createSplashController({
      clock: {
        now: () => performance.now(),
        setTimeout: (callback, ms) => window.setTimeout(callback, ms),
        clearTimeout: (handle) => window.clearTimeout(handle as number),
      },
      onChange: setSplash,
      // El fondo se pinta desde el HTML, antes de hidratar.
      startedAt: paintOrigin(),
    });
    controllerRef.current = controller;
    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, []);

  const outcome = bootOutcome(boot);
  const failure = outcome.kind === "failed" ? outcome.message : null;
  const celebrate = bootCompleted(boot);
  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    if (outcome.kind === "ready") {
      markOnce(BOOT_MARKS.baseReady);
      controller.ready({ celebrate });
    } else if (failure !== null) {
      controller.fail(failure);
    }
  }, [outcome.kind, failure, celebrate, hydrated]);

  // Tras aplicar el cambio al DOM y antes de pintar: es cuando empieza el
  // fundido y la aplicación deja de estar inerte. Un efecto normal se
  // retrasaría hasta después del pintado.
  const dismissed = splash.phase === "leaving" || splash.phase === "done";
  const baseReady = outcome.kind === "ready";
  useLayoutEffect(() => {
    if (!dismissed) return;
    markOnce(BOOT_MARKS.dismissed);
    if (baseReady) markOnce(BOOT_MARKS.usable);
  }, [dismissed, baseReady]);

  const retry = useCallback(() => {
    setBoot(INITIAL_BOOT);
    setAttempt((value) => value + 1);
    controllerRef.current?.retry();
  }, []);
  const skip = useCallback(() => controllerRef.current?.skip(), []);

  const covered =
    hydrated && splash.phase !== "leaving" && splash.phase !== "done";

  return (
    <>
      <div
        inert={covered}
        data-boot={splash.phase}
        data-boot-exit={splash.exitReason ?? undefined}
      >
        {skipLink}
        {header}
        <FuelMapApp key={attempt} onBootStatus={setBoot} />
      </div>
      {splash.phase === "done" ? null : (
        <BootSplash
          phase={splash.phase}
          completed={splash.completed}
          error={splash.error}
          // En el HTML estático no hay nada medible: modo indeterminado.
          progress={
            hydrated
              ? {
                  value: bootProgress(boot),
                  text: bootStatusText(boot, splash.phase),
                  steps: bootSteps(boot),
                }
              : null
          }
          onRetry={retry}
          onSkip={skip}
        />
      )}
    </>
  );
}
