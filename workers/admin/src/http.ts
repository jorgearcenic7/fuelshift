import type { Source } from "../contract";
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function invalid(message = "Datos de la petición no válidos."): never {
  throw new HttpError(400, message);
}
export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function fields(
  value: unknown,
  keys: string[],
): Record<string, unknown> {
  if (!record(value) || Object.keys(value).some((k) => !keys.includes(k)))
    invalid();
  return value;
}
export async function boundedBytes(
  response: Request | Response,
  limit: number,
): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(response.headers.get("content-length")) > limit)
    throw new HttpError(413, "Contenido demasiado grande.");
  const reader = response.body?.getReader();
  if (!reader) invalid();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new HttpError(413, "Contenido demasiado grande.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
export async function readJson(
  response: Request | Response,
  limit: number,
): Promise<unknown> {
  const bytes = await boundedBytes(response, limit);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return invalid("JSON no válido.");
  }
}
export const missing = (reason: string): { ok: false; reason: string } => ({
  ok: false,
  reason,
});
export const available = <T>(data: T): Source<T> => ({ ok: true, data });
export async function source<T>(work: () => Promise<T>): Promise<Source<T>> {
  try {
    return available(await work());
  } catch (error) {
    return missing(
      error instanceof SourceError
        ? error.message
        : "La fuente no ha proporcionado datos válidos.",
    );
  }
}
export class SourceError extends Error {}
export function upstreamStatus(status: number): never {
  if (status === 401 || status === 403)
    throw new SourceError(
      "La fuente ha denegado la lectura. Revisa los permisos.",
    );
  if (status === 429)
    throw new SourceError("La fuente ha alcanzado su límite de consultas.");
  throw new SourceError("La fuente no está disponible (HTTP " + status + ").");
}
