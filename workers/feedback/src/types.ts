/**
 * Subconjunto de la API de D1 que usa el Worker de sugerencias. Se declara aquí
 * para no añadir dependencias de tipos y poder probar en Node con SQLite.
 * Firmas según https://developers.cloudflare.com/d1/worker-api/.
 */
export type D1Value = string | number | null;

export interface D1PreparedStatementLike {
  bind(...values: D1Value[]): D1PreparedStatementLike;
  first<T = Record<string, D1Value>>(): Promise<T | null>;
  /** `meta.changes`: filas modificadas por la sentencia (D1Result). */
  run(): Promise<{ meta: { changes: number } }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  /** Ejecuta las sentencias en una transacción: si una falla, ninguna se aplica. */
  batch(statements: D1PreparedStatementLike[]): Promise<unknown[]>;
}

export interface Env {
  /** Interruptor general: cualquier valor distinto de "true" lo desactiva. */
  FEEDBACK_ENABLED?: string;
  /** Orígenes de la web separados por comas; el resto no puede enviar. */
  ALLOWED_ORIGINS?: string;
  /** Secreto del widget Turnstile (wrangler secret put). */
  TURNSTILE_SECRET_KEY?: string;
  /** Secreto para seudonimizar la red de origen en el límite de envíos. */
  VISITOR_SALT?: string;
  FEEDBACK_DB?: D1DatabaseLike;
}

export interface Deps {
  fetch: typeof fetch;
  now: () => number;
  randomId: () => string;
}
