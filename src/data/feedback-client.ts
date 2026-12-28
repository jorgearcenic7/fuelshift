// Cliente del Worker de sugerencias (workers/feedback).
//
// El servicio solo se activa si el build recibe a la vez la URL del Worker
// (`NEXT_PUBLIC_FEEDBACK_URL`, HTTPS) y la clave pública del widget Turnstile
// (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`). Sin ellas, la web no muestra ningún acceso
// a las sugerencias: no se presenta un formulario que no pueda enviarse.
// Activarlo exige además ampliar la CSP de `public/_headers` (ADR 0013).

import {
  FEEDBACK_LIMITS,
  type FeedbackErrorCode,
  type FeedbackSubmission,
} from "@/domain/feedback";

export interface FeedbackServiceConfig {
  url: string;
  turnstileSiteKey: string;
}

export function feedbackServiceConfig(
  url: string | undefined = process.env.NEXT_PUBLIC_FEEDBACK_URL,
  siteKey: string | undefined = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
): FeedbackServiceConfig | null {
  if (!url || !siteKey || !/^[\w-]{1,100}$/.test(siteKey)) return null;
  try {
    const parsed = new URL(url);
    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    ) {
      return null;
    }
    return {
      url: parsed.toString().replace(/\/$/, ""),
      turnstileSiteKey: siteKey,
    };
  } catch {
    return null;
  }
}

export class FeedbackSendError extends Error {
  constructor(
    readonly code: FeedbackErrorCode,
    /** Errores por campo devueltos por el Worker (solo en "invalid"). */
    readonly fields: Record<string, string> = {},
  ) {
    super(code);
    this.name = "FeedbackSendError";
  }
}

const TIMEOUT_MS = 15_000;
/** Con imágenes viajan hasta unos 700 KB: margen para una red móvil lenta. */
const IMAGES_TIMEOUT_MS = 60_000;

function codeForStatus(status: number): FeedbackErrorCode {
  if (status === 400) return "invalid";
  if (status === 403) return "verification-failed";
  if (status === 429) return "rate-limited";
  if (status === 503) return "disabled";
  return "unavailable";
}

/**
 * Cuántas imágenes admite el Worker publicado. El propietario lo despliega a
 * mano, después de la web: mientras no las admita (404), no se ofrecen.
 */
export async function feedbackImagesAllowed(
  config: FeedbackServiceConfig,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
): Promise<number> {
  try {
    const response = await fetcher(`${config.url}/sugerencias`, {
      credentials: "omit",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return 0;
    const body = (await response.json()) as { images?: unknown } | null;
    return typeof body?.images === "number"
      ? Math.max(0, Math.min(FEEDBACK_LIMITS.imagesMax, body.images))
      : 0;
  } catch {
    return 0;
  }
}

/**
 * Envía la sugerencia; resuelve si el Worker la guardó (HTTP 201), con el
 * número de imágenes guardadas.
 */
export async function sendFeedback(
  config: FeedbackServiceConfig,
  submission: FeedbackSubmission,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
): Promise<number> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    submission.images.length > 0 ? IMAGES_TIMEOUT_MS : TIMEOUT_MS,
  );
  let response: Response;
  try {
    response = await fetcher(`${config.url}/sugerencias`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(submission),
      signal: controller.signal,
      // Sin cookies ni credenciales: el Worker no las necesita.
      credentials: "omit",
    });
  } catch {
    throw new FeedbackSendError("unavailable");
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 201) {
    const saved = (await response.json().catch(() => null)) as {
      images?: unknown;
    } | null;
    return typeof saved?.images === "number" ? saved.images : 0;
  }
  let fields: Record<string, string> = {};
  if (response.status === 400) {
    const body: unknown = await response.json().catch(() => null);
    if (
      typeof body === "object" &&
      body !== null &&
      "fields" in body &&
      typeof body.fields === "object" &&
      body.fields !== null
    ) {
      fields = Object.fromEntries(
        Object.entries(body.fields).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      );
    }
  }
  throw new FeedbackSendError(codeForStatus(response.status), fields);
}
