import { expect, test, type Page } from "./fixtures";
import { mockCharging } from "./charging-mock";
import { mockFeedback, type FeedbackScenario } from "./feedback-mock";
import { waitForMapApp } from "./helpers";
import { mockRouting } from "./routing-mock";

test.use({ syntheticMap: true });
const enabled = process.env.FUELSHIFT_E2E_SERVICES === "on";
const PRIVATE_TEXT = "Una dirección privada que no debe llegar a la analítica.";

async function setup(page: Page, scenario: FeedbackScenario = "ok") {
  const events: Record<string, unknown>[] = [];
  const headers: Record<string, string>[] = [];
  const externalScripts: string[] = [];
  const feedback = await mockFeedback(page, scenario);
  await mockCharging(page);
  await mockRouting(page);
  await page.route("https://analitica.e2e.test/**", async (route) => {
    if (route.request().method() === "POST") {
      // El cliente agrupa eventos en lotes; se desagregan para las aserciones.
      const batch = JSON.parse(route.request().postData() ?? "{}");
      events.push(...(batch.events ?? []));
      headers.push(await route.request().allHeaders());
    }
    await route.fulfill({
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "http://127.0.0.1:4173",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
      },
    });
  });
  await page.route(
    "https://static.cloudflareinsights.com/**",
    async (route) => {
      externalScripts.push(route.request().url());
      await route.fulfill({
        contentType: "application/javascript",
        body: "window.__rumSimulado = true;",
      });
    },
  );
  await page.route("https://cloudflareinsights.com/**", (route) =>
    route.fulfill({ status: 204 }),
  );
  return { events, headers, externalScripts, feedback };
}

/** Simula ocultar la página: el cliente envía el lote pendiente. */
async function flush(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
}

async function sent(
  page: Page,
  events: Record<string, unknown>[],
  match: (event: Record<string, unknown>) => boolean,
) {
  await flush(page);
  return events.some(match);
}

test("ON: sugerencia realista y eventos cerrados, sin contenido privado", async ({
  page,
}) => {
  test.skip(!enabled, "Solo build de simuladores ON");
  const log = await setup(page);
  await page.goto("/");
  await waitForMapApp(page);
  await expect
    .poll(() => sent(page, log.events, (event) => event.event === "page_view"))
    .toBe(true);
  await expect.poll(() => log.externalScripts.length).toBe(1);
  await page.getByRole("searchbox").first().fill(PRIVATE_TEXT);
  await expect
    .poll(() =>
      sent(page, log.events, (event) => event.event === "search_empty"),
    )
    .toBe(true);
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Sugerencias" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Sugerencias" });
  await expect(
    dialog.getByText("Verificación simulada", { exact: true }),
  ).toBeVisible();
  await dialog
    .getByLabel("Mensaje")
    .fill("Sugerencia simulada para comprobar el cierre del bloque.");
  await dialog.getByLabel("Correo (opcional)").fill("prueba@example.invalid");
  await dialog.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(dialog.getByText("Gracias, lo revisamos.")).toBeVisible();
  await expect
    .poll(() =>
      sent(
        page,
        log.events,
        (event) =>
          event.event === "feedback_used" && event.detail === "submitted",
      ),
    )
    .toBe(true);
  expect(log.feedback.bodies).toHaveLength(1);
  expect(JSON.stringify(log.events)).not.toMatch(
    /dirección|prueba@example|Sugerencia simulada|latitude|longitude|token|message/i,
  );
  for (const event of log.events)
    expect(Object.keys(event).sort()).toEqual([
      "count",
      "detail",
      "event",
      "page",
    ]);
  for (const headers of log.headers) {
    expect(headers.cookie).toBeUndefined();
    expect(headers.referer).toBeUndefined();
  }
});

test("ON: capacidad agotada no muestra éxito ni pierde el mensaje", async ({
  page,
}) => {
  test.skip(!enabled, "Solo build de simuladores ON");
  const log = await setup(page, "capacity");
  await page.goto("/");
  await waitForMapApp(page);
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Sugerencias" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Sugerencias" });
  await expect(
    dialog.getByText("Verificación simulada", { exact: true }),
  ).toBeVisible();
  await dialog.getByLabel("Mensaje").fill(PRIVATE_TEXT);
  await dialog.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(dialog.getByText("Gracias, lo revisamos.")).toHaveCount(0);
  await expect(dialog.getByLabel("Mensaje")).toHaveValue(PRIVATE_TEXT);
  await expect
    .poll(() =>
      sent(
        page,
        log.events,
        (event) => event.event === "feedback_used" && event.detail === "failed",
      ),
    )
    .toBe(true);
  expect(log.feedback.bodies).toHaveLength(1);
});

test("ON: privacidad y CSP coherentes; GPC impide analítica", async ({
  page,
}) => {
  test.skip(!enabled, "Solo build de simuladores ON");
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "globalPrivacyControl", {
      get: () => true,
    }),
  );
  const log = await setup(page);
  const response = await page.goto("/privacidad/");
  await expect(page.locator("#analitica")).toBeVisible();
  await expect(page.locator("#sugerencias")).toBeVisible();
  await expect(page.getByText("Tres meses", { exact: true })).toBeVisible();
  const csp = response?.headers()["content-security-policy"] ?? "";
  expect(csp).toContain("https://analitica.e2e.test");
  expect(csp).toContain("https://static.cloudflareinsights.com");
  expect(csp).toContain("frame-src https://challenges.cloudflare.com");
  // Espera hidratar: la página puede tardar en montar el proveedor sin cambiar el HTML.
  await expect(
    page.getByRole("banner").getByRole("button", { name: "Sugerencias" }),
  ).toBeVisible();
  await flush(page);
  expect(log.events).toHaveLength(0);
  expect(log.externalScripts).toHaveLength(0);
});

test("OFF: sin accesos, peticiones, tratamientos futuros ni CSP ampliada", async ({
  page,
}) => {
  test.skip(
    process.env.FUELSHIFT_E2E_SERVICES !== "off",
    "Solo build de simuladores OFF",
  );
  const log = await setup(page);
  await page.goto("/");
  await waitForMapApp(page);
  await expect(
    page.getByRole("button", { name: "Sugerencias", exact: true }),
  ).toHaveCount(0);
  const response = await page.goto("/privacidad/");
  await expect(page.locator("#analitica")).toHaveCount(0);
  await expect(page.locator("#sugerencias")).toHaveCount(0);
  await expect(
    page.getByText("No carga herramientas de analítica.", { exact: false }),
  ).toBeVisible();
  const csp = response?.headers()["content-security-policy"] ?? "";
  expect(csp).toContain("https://rutas.e2e.test");
  expect(csp).not.toMatch(
    /cloudflareinsights|challenges.cloudflare|analitica.e2e|sugerencias.e2e/,
  );
  expect(log.events).toHaveLength(0);
  expect(log.externalScripts).toHaveLength(0);
  expect(log.feedback.bodies).toHaveLength(0);
});
