/**
 * Límites y conservación del Worker de sugerencias (ADR 0013). Plazos
 * aprobados por el responsable; deben coincidir con la política de privacidad
 * publicada al activar el servicio.
 *
 * Conservación efectiva: la purga corre cada `purgeEveryHours`, así que cada
 * dato se borra como mucho esa hora después de cumplir su plazo. Lo borrado
 * sigue además 7 días en el historial de D1 (Time Travel, siempre activo en
 * Free), recuperable solo restaurando la base entera.
 */
export const FEEDBACK_POLICY = {
  /** Envíos guardados por visitante seudónimo. */
  visitor: { perTenMinutes: 3, perDay: 10 },
  /**
   * Envíos guardados en todo el servicio cada 24 h. Muy por debajo de las
   * 100 000 escrituras diarias de D1 Free: protege la cuota y el buzón.
   */
  globalPerDay: 300,
  /** Techo de sugerencias conservadas, de cualquier estado (ADR 0015). */
  maxStoredSuggestions: 5_000,
  /** Aviso de la auditoría privada (80 % del techo); no limita la recepción. */
  warnStoredSuggestions: 4_000,
  /**
   * Techo de imágenes conservadas (ADR 0023): unos 133 MB de los 500 MB de D1
   * Free. Al llegar, el mensaje se guarda igual y las imágenes no.
   */
  maxStoredImages: 400,
  /** Imágenes: se borran mucho antes que el mensaje. */
  imageRetentionDays: 90,
  /** Sugerencias: se borran pasado este plazo. */
  retentionDays: 365,
  /** Correos: se eliminan antes que el mensaje. */
  emailRetentionDays: 180,
  /** Registro seudónimo del límite de envíos. */
  logRetentionHours: 24,
  /** Frecuencia de la purga; debe coincidir con `crons` de wrangler.toml. */
  purgeEveryHours: 1,
  /** Historial de D1 en Workers Free tras cualquier borrado. */
  timeTravelDays: 7,
} as const;

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
