import { useEffect, useState } from "react";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function request<T>(
  url: string,
  {
    method = "GET",
    json,
    signal,
  }: { method?: string; json?: string; signal?: AbortSignal } = {},
): Promise<T> {
  const response = await fetch(url, {
    method,
    body: json,
    headers:
      json === undefined
        ? { Accept: "application/json" }
        : {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-FuelShift-Admin": "1",
          },
    credentials: "same-origin",
    mode: "same-origin",
    cache: "no-store",
    redirect: "manual",
    referrerPolicy: "no-referrer",
    signal,
  });
  if (!response.ok) {
    if (
      !signal?.aborted &&
      (response.type === "opaqueredirect" ||
        response.status === 401 ||
        response.status === 403)
    ) {
      window.dispatchEvent(new Event("admin-access-denied"));
    }
    const error = await response.json().catch(() => null);
    throw new ApiError(
      response.status,
      typeof error?.error === "string"
        ? error.error
        : "La consulta no se pudo completar.",
    );
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}

export function messageOf(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : "No se pudo contactar con el panel. Comprueba la conexión o vuelve a abrir la sesión.";
}

export type Load<T> =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; data: T };

/** No muestra la respuesta anterior mientras cambian el registro, el periodo o los filtros. */
export function useResource<T>(
  url: string,
  generation = 0,
  json?: string,
): Load<T> {
  const key = JSON.stringify([url, generation, json]);
  const [result, setResult] = useState<{ key: string; load: Load<T> } | null>(
    null,
  );
  useEffect(() => {
    const controller = new AbortController();
    request<T>(url, {
      method: json === undefined ? "GET" : "POST",
      json,
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted)
          setResult({ key, load: { state: "ready", data } });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setResult({
            key,
            load: { state: "error", message: messageOf(error) },
          });
      });
    return () => controller.abort();
  }, [url, json, key]);
  return result?.key === key ? result.load : { state: "loading" };
}
