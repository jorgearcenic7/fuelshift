// Contrato de las sugerencias, compartido por la web y el Worker de
// sugerencias (workers/feedback). Validación pura: sin red ni almacenamiento.
//
// Privacidad: el contexto automático solo admite la vista, filtros por nombre
// y el identificador de una instalación. Nunca coordenadas, la ubicación del
// usuario ni el texto buscado (podría ser una dirección).
//
// La web envía siempre lo que devuelve `prepareFeedback`: el mismo texto
// normalizado que valida el Worker y un contexto ya recortado a los límites.
// Así, un envío que el formulario da por bueno nunca lo rechaza el servidor por
// tamaño o por un contexto que el usuario no puede corregir.

export const FEEDBACK_CATEGORIES = ["idea", "data-error", "other"] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export const FEEDBACK_CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  idea: "Idea",
  "data-error": "Error en los datos",
  other: "Otro",
};

export const FEEDBACK_LIMITS = {
  messageMin: 10,
  messageMax: 2000,
  emailMax: 254,
  viewMax: 40,
  filtersMax: 8,
  filterMax: 80,
  stationIdMax: 80,
  turnstileTokenMax: 2048,
  /**
   * Cuerpo JSON completo que acepta el Worker. Cubre el peor envío válido que
   * prepara la web (unos 15 KB: 2000 emojis de 4 bytes, correo y filtros con
   * caracteres de 3 bytes y un token con comillas escapadas); lo comprueba
   * `feedback.test.ts`.
   */
  maxBodyBytes: 16_384,
  /** Imágenes por sugerencia y tamaño de cada una, ya en JPEG (ADR 0023). */
  imagesMax: 2,
  imageMaxBytes: 250_000,
} as const;

/** Caracteres base64 de la imagen más grande que se admite. */
const IMAGE_MAX_CHARS = Math.ceil(FEEDBACK_LIMITS.imageMaxBytes / 3) * 4;

/** Cuerpo máximo con todas las imágenes: comillas y comas incluidas. */
export const FEEDBACK_MAX_REQUEST_BYTES =
  FEEDBACK_LIMITS.maxBodyBytes +
  FEEDBACK_LIMITS.imagesMax * (IMAGE_MAX_CHARS + 16);

export interface FeedbackContext {
  /** Ruta de la página, p. ej. "/" o "/rutas/". */
  view: string;
  /** Filtros activos legibles, p. ej. "Combustible: Gasolina 95 E5". */
  filters: string[];
  /** Instalación de la ficha abierta (gasolinera o cargador). */
  stationId: string | null;
}

export interface FeedbackSubmission {
  category: FeedbackCategory;
  message: string;
  email: string | null;
  /**
   * Consentimiento específico para usar el correo solo para responder. Es
   * obligatorio si hay correo; sin correo vale `false`. No se guarda en D1:
   * el Worker no acepta un correo sin él.
   */
  emailConsent: boolean;
  /** `null` si el usuario decide no enviarlo. */
  context: FeedbackContext | null;
  /** Imágenes JPEG en base64, reducidas y sin metadatos en el navegador. */
  images: string[];
  turnstileToken: string;
}

export type FeedbackField =
  | "category"
  | "message"
  | "email"
  | "context"
  | "images";

export type FeedbackValidation =
  | { ok: true; value: FeedbackSubmission }
  | {
      ok: false;
      errors: Partial<Record<FeedbackField | "turnstileToken", string>>;
    };

const VIEW_PATTERN = /^\/[a-z0-9/-]*$/;
const STATION_ID_PATTERN = /^[A-Za-z0-9:_.-]+$/;
// Comprobación deliberadamente sencilla: el formato real solo lo confirma un
// envío, que FuelShift no hace de forma automática.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Controles salvo tabulador y saltos de línea.
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
// Mismo conjunto sin `g`: `test` con `g` conserva estado entre llamadas.
const HAS_CONTROL = /[\u0000-\u001f\u007f]/;
// Turnstile entrega tokens ASCII imprimibles; acota también el tamaño escapado.
const TOKEN_PATTERN = /^[\u0021-\u007e]+$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Longitud en puntos de código, no en unidades UTF-16: un emoji simple cuenta
 * 1. Las secuencias compuestas (banderas, familias) cuentan cada parte, igual
 * en la web y en el Worker.
 */
export const textLength = (value: string) => [...value].length;

/** Sustituye las mitades sueltas de un par sustituto (texto mal formado). */
function wellFormed(value: string): string {
  let result = "";
  for (const point of value) {
    const code = point.charCodeAt(0);
    result +=
      point.length === 1 && code >= 0xd800 && code <= 0xdfff ? "\ufffd" : point;
  }
  return result;
}

/** Texto libre listo para contar y guardar: bien formado, sin controles y NFC. */
function cleanText(value: string): string {
  return wellFormed(value).replace(CONTROL_CHARS, "").normalize("NFC");
}

export function normalizeMessage(value: string): string {
  return cleanText(value).replace(/\r\n?/g, "\n").trim();
}

/** Recorta a `max` unidades UTF-16 sin partir un emoji, con «…» final. */
function clip(value: string, max: number): string {
  if (value.length <= max) return value;
  let result = "";
  for (const point of value) {
    if (result.length + point.length > max - 1) break;
    result += point;
  }
  return `${result.trimEnd()}…`;
}

export function messageError(message: string): string | null {
  const length = textLength(normalizeMessage(message));
  if (length < FEEDBACK_LIMITS.messageMin) {
    return `Escribe al menos ${FEEDBACK_LIMITS.messageMin} caracteres.`;
  }
  if (length > FEEDBACK_LIMITS.messageMax) {
    return `El mensaje no puede superar ${FEEDBACK_LIMITS.messageMax.toLocaleString("es-ES")} caracteres.`;
  }
  return null;
}

/** Correo escrito sin marcar la casilla de consentimiento. */
export const EMAIL_CONSENT_ERROR =
  "Marca la casilla para que podamos usar tu correo, o déjalo vacío.";

export function emailError(email: string): string | null {
  const value = email.trim();
  if (value === "") return null;
  if (
    value.length > FEEDBACK_LIMITS.emailMax ||
    !EMAIL_PATTERN.test(value) ||
    HAS_CONTROL.test(value) ||
    wellFormed(value) !== value
  ) {
    return "Revisa el correo o déjalo vacío.";
  }
  return null;
}

function parseContext(value: unknown): FeedbackContext | null | undefined {
  if (value === null || value === undefined) return null;
  if (!isRecord(value)) return undefined;
  const { view, filters, stationId } = value;
  if (
    typeof view !== "string" ||
    view.length > FEEDBACK_LIMITS.viewMax ||
    !VIEW_PATTERN.test(view)
  ) {
    return undefined;
  }
  if (
    !Array.isArray(filters) ||
    filters.length > FEEDBACK_LIMITS.filtersMax ||
    !filters.every(
      (filter) =>
        typeof filter === "string" &&
        filter.trim() !== "" &&
        filter.length <= FEEDBACK_LIMITS.filterMax,
    )
  ) {
    return undefined;
  }
  if (
    stationId !== null &&
    (typeof stationId !== "string" ||
      stationId.length > FEEDBACK_LIMITS.stationIdMax ||
      !STATION_ID_PATTERN.test(stationId))
  ) {
    return undefined;
  }
  return {
    view,
    filters: (filters as string[]).map((filter) => cleanText(filter).trim()),
    stationId: stationId as string | null,
  };
}

// Un JPEG empieza por FF D8 FF, que en base64 es «/9j/».
const JPEG_BASE64 = /^\/9j\/[A-Za-z0-9+/]+={0,2}$/;

function parseImages(value: unknown): string[] | undefined {
  if (value === null || value === undefined) return [];
  if (
    !Array.isArray(value) ||
    value.length > FEEDBACK_LIMITS.imagesMax ||
    !value.every(
      (image) =>
        typeof image === "string" &&
        image.length <= IMAGE_MAX_CHARS &&
        image.length % 4 === 0 &&
        JPEG_BASE64.test(image),
    )
  )
    return undefined;
  return value as string[];
}

/**
 * Contexto que la web enseña y envía, ya dentro de los límites del Worker:
 * filtros limpios y recortados; si hay más de los admitidos, el último resume
 * los que faltan. Una vista o instalación que no cumplan el formato se omiten
 * en lugar de bloquear el envío.
 */
export function prepareFeedbackContext(
  context: FeedbackContext,
): FeedbackContext {
  const { filtersMax, filterMax, viewMax, stationIdMax } = FEEDBACK_LIMITS;
  const filters = context.filters
    .map((filter) => clip(cleanText(filter).trim(), filterMax))
    .filter((filter) => filter !== "");
  const kept =
    filters.length <= filtersMax
      ? filters
      : [
          ...filters.slice(0, filtersMax - 1),
          `+${filters.length - (filtersMax - 1)} filtros más`,
        ];
  const stationId =
    context.stationId !== null &&
    context.stationId.length <= stationIdMax &&
    STATION_ID_PATTERN.test(context.stationId)
      ? context.stationId
      : null;
  const view =
    context.view.length <= viewMax && VIEW_PATTERN.test(context.view)
      ? context.view
      : "/";
  return { view, filters: kept, stationId };
}

/** Envío tal como lo manda la web: mismo texto normalizado que guarda el Worker. */
export function prepareFeedback(input: {
  category: FeedbackCategory;
  message: string;
  email: string;
  emailConsent: boolean;
  context: FeedbackContext | null;
  images?: readonly string[];
  turnstileToken: string;
}): FeedbackSubmission {
  const email = input.email.trim();
  return {
    category: input.category,
    message: normalizeMessage(input.message),
    email: email === "" ? null : email,
    emailConsent: email !== "" && input.emailConsent,
    context: input.context ? prepareFeedbackContext(input.context) : null,
    images: [...(input.images ?? [])],
    turnstileToken: input.turnstileToken,
  };
}

/** Bytes del cuerpo JSON que recibe el Worker (`maxBodyBytes`). */
export function feedbackBodyBytes(payload: unknown): number {
  return new TextEncoder().encode(JSON.stringify(payload)).byteLength;
}

/** Valida y normaliza un envío recibido como JSON (cliente o Worker). */
export function validateFeedback(raw: unknown): FeedbackValidation {
  if (!isRecord(raw))
    return { ok: false, errors: { message: "Envío no válido." } };
  const errors: Partial<Record<FeedbackField | "turnstileToken", string>> = {};

  const category = FEEDBACK_CATEGORIES.find((item) => item === raw.category);
  if (!category) errors.category = "Elige un tipo.";

  const message = typeof raw.message === "string" ? raw.message : "";
  const messageProblem = messageError(message);
  if (messageProblem) errors.message = messageProblem;

  let email: string | null = null;
  if (raw.email !== null && raw.email !== undefined) {
    if (typeof raw.email !== "string") {
      errors.email = "Revisa el correo o déjalo vacío.";
    } else {
      const problem = emailError(raw.email);
      if (problem) errors.email = problem;
      email = raw.email.trim() === "" ? null : raw.email.trim();
      if (!problem && email !== null && raw.emailConsent !== true)
        errors.email = EMAIL_CONSENT_ERROR;
    }
  }

  const context = parseContext(raw.context);
  if (context === undefined) errors.context = "Contexto no válido.";

  const images = parseImages(raw.images);
  if (images === undefined) errors.images = "Alguna imagen no es válida.";

  const token = raw.turnstileToken;
  if (
    typeof token !== "string" ||
    token.length > FEEDBACK_LIMITS.turnstileTokenMax ||
    !TOKEN_PATTERN.test(token)
  ) {
    errors.turnstileToken = "Completa la verificación antispam.";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      category: category!,
      message: normalizeMessage(message),
      email,
      emailConsent: email !== null,
      context: context ?? null,
      images: images ?? [],
      turnstileToken: token as string,
    },
  };
}

/** Respuestas del Worker, con el texto que muestra la web. */
export type FeedbackErrorCode =
  | "invalid"
  | "verification-failed"
  | "rate-limited"
  | "disabled"
  | "unavailable";

export const FEEDBACK_ERROR_MESSAGES: Record<FeedbackErrorCode, string> = {
  invalid: "Revisa los campos marcados.",
  "verification-failed":
    "No se pudo completar la verificación antispam. Inténtalo de nuevo.",
  "rate-limited":
    "Has enviado varias sugerencias seguidas. Inténtalo de nuevo más tarde.",
  disabled: "El envío de sugerencias no está disponible ahora mismo.",
  unavailable:
    "No se pudo enviar la sugerencia. Comprueba la conexión e inténtalo de nuevo.",
};
