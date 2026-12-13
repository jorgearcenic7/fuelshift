import type { Page, Route } from "@playwright/test";

// Worker de sugerencias y widget Turnstile simulados. Debe coincidir con
// E2E_FEEDBACK_URL de e2e/build.mjs (no se importa: ese módulo lanza el build).
export const FEEDBACK_URL = "https://sugerencias.e2e.test";

/**
 * Widget mínimo: entrega un token de prueba en cuanto se monta. Con
 * `failFirst`, el primer widget informa de un error (error-callback) y los
 * siguientes funcionan.
 */
const turnstileStub = (failFirst: boolean) => `
let renders = 0;
window.turnstile = {
  render(element, options) {
    renders += 1;
    const box = document.createElement("p");
    const fail = ${failFirst} && renders === 1;
    box.textContent = fail ? "Verificación simulada con error" : "Verificación simulada";
    element.append(box);
    setTimeout(
      () => (fail ? options["error-callback"]() : options.callback("token-e2e")),
      0,
    );
    return "simulado-" + renders;
  },
  remove() {},
};
`;

export type FeedbackScenario =
  | "ok"
  | "rate-limited"
  | "error"
  | "slow"
  | "capacity";

/**
 * Turnstile simulado: "ok"; "load-fails-once", el primer intento de descargar
 * el script falla; "error-once", el primer widget informa de un error.
 */
export type TurnstileScenario = "ok" | "load-fails-once" | "error-once";

export interface FeedbackLog {
  bodies: Record<string, unknown>[];
  /** Toda petición a challenges.cloudflare.com (script, marco o recursos). */
  turnstileRequests: string[];
}

export async function mockFeedback(
  page: Page,
  scenario: FeedbackScenario = "ok",
  turnstile: TurnstileScenario = "ok",
): Promise<FeedbackLog> {
  const log: FeedbackLog = { bodies: [], turnstileRequests: [] };
  page.on("request", (request) => {
    if (new URL(request.url()).hostname === "challenges.cloudflare.com")
      log.turnstileRequests.push(request.url());
  });
  let scriptRequests = 0;
  await page.route(
    "https://challenges.cloudflare.com/turnstile/v0/api.js*",
    (route) => {
      scriptRequests += 1;
      if (turnstile === "load-fails-once" && scriptRequests === 1) {
        return route.abort("failed");
      }
      return route.fulfill({
        contentType: "application/javascript",
        body: turnstileStub(turnstile === "error-once"),
      });
    },
  );
  await page.route(`${FEEDBACK_URL}/**`, async (route: Route) => {
    const request = route.request();
    const cors = {
      "Access-Control-Allow-Origin": new URL(page.url()).origin,
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    };
    if (request.method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers: cors });
    }
    log.bodies.push(request.postDataJSON() as Record<string, unknown>);
    if (scenario === "slow")
      await new Promise((done) => setTimeout(done, 1_500));
    const status =
      scenario === "rate-limited"
        ? 429
        : scenario === "error"
          ? 500
          : scenario === "capacity"
            ? 503
            : 201;
    return route.fulfill({
      status,
      headers: { ...cors, "Content-Type": "application/json" },
      body: JSON.stringify(
        status === 201
          ? { ok: true }
          : { error: scenario === "capacity" ? "disabled" : "x" },
      ),
    });
  });
  return log;
}
