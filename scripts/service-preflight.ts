// Compartido por la vigilancia horaria y el panel. Solo comprueba el acceso CORS.
export async function servicePreflight(
  fetchImpl: typeof fetch,
  url: URL,
  origin: string,
  timeoutMs: number,
  userAgent: string,
) {
  const response = await fetchImpl(url, {
    method: "OPTIONS",
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "Content-Type",
      "User-Agent": userAgent,
    },
  });
  if (response.status !== 204) {
    await response.body?.cancel();
    return response.status;
  }
  const allows = (header: string, expected: string) =>
    (response.headers.get(header) ?? "")
      .split(",")
      .some((value) => value.trim().toLowerCase() === expected);
  return response.headers.get("Access-Control-Allow-Origin") === origin &&
    allows("Access-Control-Allow-Methods", "post") &&
    allows("Access-Control-Allow-Headers", "content-type")
    ? "ok"
    : "cors";
}
