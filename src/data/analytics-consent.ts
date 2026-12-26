// Estado del consentimiento de analítica en el navegador (ADR 0014).
//
// Mecanismo propio y mínimo, sin plataforma de consentimiento: una elección
// (aceptar o rechazar) guardada en el almacenamiento local con su fecha. El
// recuento propio funciona salvo rechazo, DNT o GPC (ADR 0021); Cloudflare Web
// Analytics solo se carga con el estado "granted".
//
// - "off": el build no configura ningún servicio de analítica; no se pregunta.
// - "signal": el navegador envía DNT o GPC; no se pregunta y no se mide.
// - "unknown": no hay elección vigente; solo el recuento propio.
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

/** El recuento propio no guarda nada ni identifica a nadie (ADR 0021). */
export const isCountable = (state: AnalyticsConsentState): boolean =>
  state === "granted" || state === "unknown";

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
    // Almacenamiento bloqueado: un rechazo vale solo para esta página.
    return readStored() ?? "unknown";
  };

  const get = (): AnalyticsConsentState => (cached ??= compute());

  return {
    get,
    /** Puerta del recuento propio: activo salvo rechazo, DNT o GPC. */
    countable: (): boolean => isCountable(get()) && !signal(),
    /** Puerta de Web Analytics: aceptación vigente y sin DNT/GPC. */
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
      return isCountable(current);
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
