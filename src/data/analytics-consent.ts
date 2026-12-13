// Estado del consentimiento de analítica en el navegador (ADR 0014).
//
// Mecanismo propio y mínimo, sin plataforma de consentimiento: una elección
// (aceptar o rechazar) guardada en el almacenamiento local con su fecha. Nada
// de analítica se carga ni se envía hasta que el estado es "granted".
//
// - "off": el build no configura ningún servicio de analítica; no se pregunta.
// - "signal": el navegador envía DNT o GPC; no se pregunta y no se mide.
// - "unknown": no hay elección vigente; se muestra el aviso.
// - "granted" / "denied": elección vigente (24 meses como máximo).

import {
  ANALYTICS_CONSENT_KEY,
  parseAnalyticsConsent,
  serializeAnalyticsConsent,
  type AnalyticsChoice,
} from "@/domain/analytics-consent";

export type AnalyticsConsentState =
  | "off"
  | "signal"
  | "unknown"
  | AnalyticsChoice;

export interface ConsentStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function createAnalyticsConsentStore({
  configured,
  storage,
  signal,
  now = Date.now,
}: {
  configured: boolean;
  /** `null` fuera del navegador. Puede lanzar si el almacenamiento está bloqueado. */
  storage: () => ConsentStorage | null;
  signal: () => boolean;
  now?: () => number;
}) {
  let cached: AnalyticsConsentState | null = null;
  let panelOpen = false;
  let webAnalyticsLoaded = false;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((listener) => listener());

  /** `undefined` si el almacenamiento no se puede leer. */
  const readStored = (): AnalyticsChoice | "unknown" | undefined => {
    try {
      const raw = storage()?.getItem(ANALYTICS_CONSENT_KEY) ?? null;
      return parseAnalyticsConsent(raw, now()) ?? "unknown";
    } catch {
      return undefined;
    }
  };

  const compute = (): AnalyticsConsentState => {
    if (!configured) return "off";
    if (signal()) return "signal";
    // Almacenamiento bloqueado: se pregunta en cada carga y no se mide antes.
    return readStored() ?? "unknown";
  };

  const get = (): AnalyticsConsentState => (cached ??= compute());

  return {
    get,
    /** Única puerta de toda la analítica: elección vigente y sin DNT/GPC. */
    granted: (): boolean => get() === "granted" && !signal(),
    /**
     * Comprueba de nuevo la elección guardada y DNT/GPC justo antes de enviar.
     * Si cambió (otra pestaña, caducidad) actualiza el estado y avisa. Con el
     * almacenamiento ilegible conserva la elección hecha en esta página.
     */
    verify(): boolean {
      const previous = get();
      if (previous === "off") return false;
      const current: AnalyticsConsentState = signal()
        ? "signal"
        : (readStored() ?? previous);
      if (current !== previous) {
        cached = current;
        emit();
      }
      return current === "granted";
    },
    choose(choice: AnalyticsChoice): void {
      const state = get();
      if (state === "off" || state === "signal") return;
      try {
        storage()?.setItem(
          ANALYTICS_CONSENT_KEY,
          serializeAnalyticsConsent(choice, now()),
        );
      } catch {
        // Sin almacenamiento la elección vale solo para esta página.
      }
      cached = choice;
      panelOpen = false;
      emit();
    },
    /** Otra pestaña cambió la elección (evento `storage`). */
    refresh(): void {
      cached = null;
      emit();
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isPanelOpen: (): boolean => panelOpen,
    /** Reabre el aviso para cambiar o retirar la elección. */
    openPanel(): void {
      if (get() === "off") return;
      panelOpen = true;
      emit();
    },
    closePanel(): void {
      panelOpen = false;
      emit();
    },
    /** El beacon de Web Analytics no se puede descargar de una página ya abierta. */
    markWebAnalyticsLoaded(): void {
      webAnalyticsLoaded = true;
    },
    webAnalyticsLoaded: (): boolean => webAnalyticsLoaded,
  };
}

export type AnalyticsConsentStore = ReturnType<
  typeof createAnalyticsConsentStore
>;
