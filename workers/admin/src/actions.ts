import { readJson, record, SourceError } from "./http";
import type { Fetcher } from "./types";

export type Workflow =
  | "deploy-cloudflare.yml"
  | "update-ripree.yml"
  | "vigilancia-produccion.yml";

export interface ActionsPause {
  until: number;
  reason: string;
}

const limit = "GitHub Actions ha alcanzado el límite de consultas.";
const unavailable = "GitHub Actions no está disponible.";
const invalid = "Respuesta de GitHub Actions no válida.";

function retryAt(headers: Headers, now: number) {
  const retry = headers.get("Retry-After");
  const reset = headers.get("X-RateLimit-Reset");
  const after =
    retry && /^\d+$/.test(retry)
      ? now + Number(retry) * 1000
      : Date.parse(retry ?? "");
  const quota =
    headers.get("X-RateLimit-Remaining") === "0" && reset && /^\d+$/.test(reset)
      ? Number(reset) * 1000
      : 0;
  return Math.max(
    Number.isSafeInteger(after) ? after : 0,
    Number.isSafeInteger(quota) ? quota : 0,
  );
}

export async function workflowRuns(
  file: Workflow,
  now: number,
  network: Fetcher,
  token: string | undefined,
  pause: ActionsPause,
) {
  if (pause.until > now) throw new SourceError(pause.reason);
  if (token !== undefined && !/^github_pat_[a-zA-Z0-9_]+$/.test(token))
    throw new SourceError(
      "El secreto de GitHub Actions no tiene formato fine-grained.",
    );

  const url =
    "https://api.github.com/repos/jorgearcenic7/fuelshift/actions/workflows/" +
    file +
    "/runs?branch=main&status=completed&per_page=1";
  const headers = new Headers({
    "User-Agent": "FuelShift-Admin",
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2026-03-10",
  });
  if (token) headers.set("Authorization", "Bearer " + token);
  let response: Response;
  try {
    response = await network(url, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(6000),
      headers,
    });
  } catch {
    throw new SourceError(unavailable);
  }

  const { status } = response;
  const until = retryAt(response.headers, now);
  const exhausted = response.headers.get("X-RateLimit-Remaining") === "0";
  let limited = status === 429 || (status === 403 && exhausted);
  if (status === 403 && !limited) {
    // Los límites secundarios pueden carecer de cabeceras. Solo se clasifica el mensaje.
    const body = await readJson(response, 16 * 1024).catch(() => null);
    limited =
      response.headers.has("Retry-After") ||
      (record(body) &&
        typeof body.message === "string" &&
        /rate limit/i.test(body.message));
  }
  if (limited || exhausted || until > now || status === 401) {
    const reason =
      status === 401
        ? "GitHub Actions rechazó la autenticación."
        : limited || exhausted
          ? limit
          : unavailable;
    const next = Math.max(until, now + 60_000);
    if (next > pause.until) Object.assign(pause, { until: next, reason });
  }
  if (status !== 200) {
    if (!response.bodyUsed)
      await response.body?.cancel().catch(() => undefined);
    if (status === 401)
      throw new SourceError("GitHub Actions rechazó la autenticación.");
    if (limited) throw new SourceError(limit);
    if (status === 403)
      throw new SourceError(
        "GitHub Actions denegó el acceso. Revisa los permisos.",
      );
    throw new SourceError(
      status >= 500 || status === 404 ? unavailable : invalid,
    );
  }
  return readJson(response, 128 * 1024).catch(() => {
    throw new SourceError(invalid);
  });
}
