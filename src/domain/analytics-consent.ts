// Consentimiento de la analítica opcional (ADR 0014). Lógica pura: sin acceso
// al navegador, para probarla sin DOM.
//
// Una sola finalidad (medir el uso de forma agregada), así que basta con
// aceptar o rechazar, sin panel de configuración. La elección se recuerda 24
// meses como máximo, el plazo que la AEPD considera buena práctica para no
// volver a preguntar en cada visita; después se pregunta de nuevo. Se guarda
// solo la elección y su fecha: ningún identificador.

export type AnalyticsChoice = "granted" | "denied";

/** Clave del almacenamiento local, propia de FuelShift. */
export const ANALYTICS_CONSENT_KEY = "fuelshift.analitica";
/** «No, gracias» en la invitación a Web Analytics; no rechaza el recuento propio. */
export const ANALYTICS_INVITE_KEY = "fuelshift.analitica.invitacion";
/** Cambiar la versión invalida las elecciones anteriores (p. ej., si cambia la finalidad). */
const ANALYTICS_CONSENT_VERSION = 1;
const DAY_MS = 86_400_000;
/** 24 meses, contados por exceso como 730 días. */
export const ANALYTICS_CONSENT_MAX_AGE_MS = 730 * DAY_MS;

/** Elección vigente guardada, o `null` si no hay, caducó o no es válida. */
export function parseAnalyticsConsent(
  raw: string | null,
  now: number,
): AnalyticsChoice | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { version, choice, decidedAt } = value as Record<string, unknown>;
  if (version !== ANALYTICS_CONSENT_VERSION) return null;
  if (choice !== "granted" && choice !== "denied") return null;
  if (typeof decidedAt !== "number" || !Number.isFinite(decidedAt)) return null;
  // Una fecha futura no es fiable: se vuelve a preguntar.
  if (decidedAt > now || now - decidedAt >= ANALYTICS_CONSENT_MAX_AGE_MS)
    return null;
  return choice;
}

export function serializeAnalyticsConsent(
  choice: AnalyticsChoice,
  now: number,
): string {
  return JSON.stringify({
    version: ANALYTICS_CONSENT_VERSION,
    choice,
    // Día de la decisión, sin hora: basta para el plazo y no detalla la visita.
    decidedAt: now - (now % DAY_MS),
  });
}

/** Do Not Track o Global Privacy Control: no se pregunta y no se mide. */
export function hasPrivacySignal(navigatorLike: {
  doNotTrack?: string | null;
  globalPrivacyControl?: boolean;
}): boolean {
  return (
    navigatorLike.doNotTrack === "1" ||
    navigatorLike.globalPrivacyControl === true
  );
}
