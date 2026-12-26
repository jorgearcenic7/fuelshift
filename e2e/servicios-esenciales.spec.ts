import { expect, test, type Page } from "./fixtures";
import { mockCharging } from "./charging-mock";
import { mockFeedback, type FeedbackScenario } from "./feedback-mock";
import { isMobileProject, waitForMapApp } from "./helpers";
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

/** Preferencias de analítica en Privacidad (ADR 0021): no hay aviso. */
const consentPanel = (page: Page) =>
  page.getByRole("region", { name: "Analítica opcional" });

async function chooseAnalytics(page: Page, choice: "Aceptar" | "Rechazar") {
  await consentPanel(page).getByRole("button", { name: choice }).click();
  await expect(
    page.getByText(
      choice === "Aceptar" ? "Estado: Aceptada" : "Estado: Rechazada",
    ),
  ).toBeVisible();
}

/** Sin aceptación previa (ADR 0017): «Enviar» carga Turnstile y envía. */
async function acceptVerification(dialog: ReturnType<Page["getByRole"]>) {
  await expect(
    dialog.getByText(/Al pulsar «Enviar», Cloudflare/),
  ).toBeVisible();
}

async function sent(
  page: Page,
  events: Record<string, unknown>[],
  match: (event: Record<string, unknown>) => boolean,
) {
  await flush(page);
  return events.some(match);
}

test("ON: Rutas usa toda la pantalla y cuenta la visita sin aviso ni terceros", async ({
  page,
}) => {
  test.skip(!enabled, "Solo build de simuladores ON");
  const log = await setup(page);
  await page.goto("/rutas/");
  await expect(page.locator(".route-workspace")).toBeVisible();
  await expect(consentPanel(page)).toHaveCount(0);
  await expect
    .poll(() =>
      sent(
        page,
        log.events,
        (event) => event.event === "page_view" && event.page === "rutas",
      ),
    )
    .toBe(true);
  for (const event of ["visit_source", "visit_device"])
    expect(log.events.filter((item) => item.event === event)).toHaveLength(1);
  // Pasar a otra sección es la misma visita.
  await page.getByRole("link", { name: "Comparador" }).first().click();
  await page.waitForURL("**/comparador/");
  await expect
    .poll(() => sent(page, log.events, (event) => event.page === "comparador"))
    .toBe(true);
  expect(
    log.events.filter((item) => item.event === "visit_source"),
  ).toHaveLength(1);
  expect(log.externalScripts).toEqual([]);
  // El recuento propio no guarda nada en el navegador.
  expect(
    await page.evaluate(() => localStorage.getItem("fuelshift.analitica")),
  ).toBeNull();
});

test("ON: la invitación acepta Web Analytics o se descarta sin insistir", async ({
  page,
}, testInfo) => {
  test.skip(!enabled, "Solo build de simuladores ON");
  const log = await setup(page);
  const invite = page.getByRole("region", {
    name: "Ayuda a mejorar FuelShift",
  });
  await page.goto("/");
  await waitForMapApp(page);
  if (isMobileProject(testInfo.project.name))
    await page.locator("[data-sheet-toggle]").click();
  await invite.scrollIntoViewIfNeeded();
  const [yes, no] = await Promise.all(
    ["Aceptar", "No, gracias"].map((name) =>
      invite.getByRole("button", { name }).boundingBox(),
    ),
  );
  expect(no?.width).toBeCloseTo(yes?.width ?? 0, 0);
  await page.screenshot({ path: testInfo.outputPath("invitacion.png") });
  await invite.getByRole("button", { name: "No, gracias" }).click();
  await page.goto("/estadisticas/");
  await expect(page.getByRole("contentinfo")).toBeVisible();
  await expect(invite).toHaveCount(0);
  expect(log.externalScripts).toEqual([]);
  // Descartarla no detiene el recuento propio.
  await expect
    .poll(() =>
      sent(page, log.events, (event) => event.page === "estadisticas"),
    )
    .toBe(true);

  await page.evaluate(() => localStorage.clear());
  await page.goto("/comparador/");
  await invite.getByRole("button", { name: "Aceptar" }).click();
  await expect(page.getByText("Gracias. Puedes cambiarlo en")).toBeVisible();
  await expect.poll(() => log.externalScripts.length).toBe(1);
});

test("ON: decisiones iguales en Privacidad y mapa libre", async ({ page }) => {
  test.skip(!enabled, "Solo build de simuladores ON");
  const log = await setup(page);
  await page.goto("/");
  await waitForMapApp(page);
  await expect(consentPanel(page)).toHaveCount(0);
  await page.goto("/privacidad/");
  const panel = consentPanel(page);
  await expect(panel).toBeVisible();
  expect(await panel.boundingBox()).not.toBeNull();
  const accept = panel.getByRole("button", { name: "Aceptar" });
  const reject = panel.getByRole("button", { name: "Rechazar" });
  const [yes, no] = await Promise.all([
    accept.boundingBox(),
    reject.boundingBox(),
  ]);
  expect(yes?.height).toBeGreaterThanOrEqual(44);
  expect(no?.height).toBe(yes?.height);
  expect(no?.width).toBeCloseTo(yes?.width ?? 0, 0);
  expect(log.externalScripts).toHaveLength(0);
  expect(log.feedback.turnstileRequests).toHaveLength(0);
  await chooseAnalytics(page, "Rechazar");
  const before = log.events.length;
  await page.goto("/");
  await waitForMapApp(page);
  await flush(page);
  expect(log.events).toHaveLength(before);
  await expect(consentPanel(page)).toHaveCount(0);
});

test("ON: sugerencia realista y eventos cerrados, sin contenido privado", async ({
  page,
}) => {
  test.skip(!enabled, "Solo build de simuladores ON");
  const log = await setup(page);
  await page.goto("/");
  await waitForMapApp(page);
  // Antes de elegir: sin aviso ni script de Web Analytics.
  await expect(consentPanel(page)).toHaveCount(0);
  expect(log.externalScripts).toHaveLength(0);
  await page.goto("/privacidad/");
  await chooseAnalytics(page, "Aceptar");
  await expect.poll(() => log.externalScripts.length).toBe(1);
  await page.goto("/");
  await waitForMapApp(page);
  await expect
    .poll(() => sent(page, log.events, (event) => event.event === "page_view"))
    .toBe(true);
  // Una carga por página: Privacidad y, después, el mapa.
  await expect.poll(() => log.externalScripts.length).toBe(2);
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
  await acceptVerification(dialog);
  await dialog
    .getByLabel("Mensaje")
    .fill("Sugerencia simulada para comprobar el cierre del bloque.");
  await dialog.getByLabel("Correo (opcional)").fill("prueba@example.invalid");
  await dialog
    .getByRole("checkbox", { name: /acepto que FuelShift lo use/ })
    .check();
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
  await page.goto("/privacidad/");
  await chooseAnalytics(page, "Aceptar");
  await page.goto("/");
  await waitForMapApp(page);
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Sugerencias" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Sugerencias" });
  await acceptVerification(dialog);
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
  // Con GPC no se pregunta: la sección lo explica y no ofrece elegir.
  await expect(consentPanel(page).getByRole("button")).toHaveCount(0);
  await expect(
    page.getByText("Tu navegador envía Do Not Track o GPC"),
  ).toBeVisible();
});

test("ON: rechazar se recuerda y retirar desde Privacidad detiene la analítica", async ({
  page,
}) => {
  test.skip(!enabled, "Solo build de simuladores ON");
  const log = await setup(page);
  await page.goto("/privacidad/");
  await chooseAnalytics(page, "Rechazar");
  await page.reload();
  await expect(page.getByText("Estado: Rechazada")).toBeVisible();
  await flush(page);
  expect(log.events).toHaveLength(0);
  expect(log.externalScripts).toHaveLength(0);

  await chooseAnalytics(page, "Aceptar");
  await expect
    .poll(() => sent(page, log.events, (event) => event.event === "page_view"))
    .toBe(true);
  await expect.poll(() => log.externalScripts.length).toBe(1);

  // ...y retirarla, con el mismo número de pasos, la detiene: como el script
  // de Web Analytics ya estaba cargado, la página se recarga sola.
  const before = log.events.length;
  await expect(
    consentPanel(page).getByText("la página se recargará", { exact: false }),
  ).toBeVisible();
  await Promise.all([
    page.waitForEvent("load"),
    consentPanel(page).getByRole("button", { name: "Rechazar" }).click(),
  ]);
  await expect(page.getByText("Estado: Rechazada")).toBeVisible();
  await expect(consentPanel(page)).toBeVisible();
  await flush(page);
  expect(log.events).toHaveLength(before);
  // Tras recargar no se vuelve a insertar el script.
  expect(log.externalScripts).toHaveLength(1);
});

test("ON: retirar en otra pestaña detiene la analítica en esta", async ({
  page,
  context,
}) => {
  test.skip(!enabled, "Solo build de simuladores ON");
  const log = await setup(page);
  await page.goto("/privacidad/");
  await chooseAnalytics(page, "Aceptar");
  await expect
    .poll(() => sent(page, log.events, (event) => event.event === "page_view"))
    .toBe(true);
  await expect.poll(() => log.externalScripts.length).toBe(1);

  const other = await context.newPage();
  await setup(other);
  await other.goto("/privacidad/");
  await expect(other.getByText("Estado: Aceptada")).toBeVisible();

  // La primera pestaña recarga al recibir la retirada (evento `storage`).
  const before = log.events.length;
  const reloaded = page.waitForEvent("load");
  await Promise.all([
    other.waitForEvent("load"),
    consentPanel(other).getByRole("button", { name: "Rechazar" }).click(),
  ]);
  await reloaded;
  await expect(page.getByText("Estado: Rechazada")).toBeVisible();
  await flush(page);
  await flush(other);
  expect(log.events).toHaveLength(before);
  expect(log.externalScripts).toHaveLength(1);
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
  await expect(consentPanel(page)).toHaveCount(0);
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

test("ON: la cabecera conserva un foco visible en tableta", async ({
  page,
  browserName,
}, testInfo) => {
  test.skip(!enabled, "Solo build de simuladores ON");
  const nativeLinkTraversal =
    browserName !== "webkit" || process.platform !== "win32";
  const tabKey = browserName === "webkit" ? "Alt+Tab" : "Tab";
  if (!nativeLinkTraversal) {
    // El puerto Windows omite enlaces también en un HTML mínimo, con Tab y
    // Alt+Tab. Se verifica aquí el foco visible, no ese recorrido nativo.
    testInfo.annotations.push({
      type: "limitación",
      description:
        "WebKit Windows: foco y geometría; recorrido de enlaces cubierto en Chromium y pendiente en Safari real.",
    });
  }

  for (const width of [390, 768, 820, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/comparador/");
    await expect(
      page.getByRole("banner").getByRole("button", { name: "Sugerencias" }),
    ).toBeVisible();

    const skipLink = page.getByRole("link", { name: "Saltar al contenido" });
    const brandLink = page
      .getByRole("banner")
      .getByRole("link", { name: "FuelShift" });
    await page.keyboard.press(nativeLinkTraversal ? tabKey : "Tab");
    if (!nativeLinkTraversal) await skipLink.focus();
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toBeVisible();
    if (nativeLinkTraversal) await page.keyboard.press(tabKey);
    else await brandLink.focus();
    await expect(brandLink).toBeFocused();
    await expect
      .poll(() =>
        brandLink.evaluate((element) => element.matches(":focus-visible")),
      )
      .toBe(true);
    const logoBox = await brandLink.boundingBox();
    expect(
      logoBox?.width ?? 0,
      `logo visible a ${width} px`,
    ).toBeGreaterThanOrEqual(44);

    const nav = page.getByRole("navigation", { name: "Navegación principal" });
    await expect(
      nav.getByRole("link", { name: "Mapa", exact: true }),
    ).toBeVisible();
    if (width >= 768) {
      const navBox = await nav.boundingBox();
      expect(navBox?.x ?? 0).toBeGreaterThanOrEqual(
        (logoBox?.x ?? 0) + (logoBox?.width ?? 0),
      );
      const feedbackBox = await page
        .getByRole("banner")
        .getByRole("button", { name: "Sugerencias" })
        .boundingBox();
      expect(feedbackBox?.x ?? 0).toBeGreaterThanOrEqual(
        (navBox?.x ?? 0) + (navBox?.width ?? 0),
      );
    }
  }
});
