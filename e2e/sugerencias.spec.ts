import { expect, test, type Page } from "./fixtures";

import { mockCharging } from "./charging-mock";
import {
  mockFeedback,
  type FeedbackScenario,
  type TurnstileScenario,
} from "./feedback-mock";
import { isMobileProject, waitForMapApp } from "./helpers";
import { mockRouting } from "./routing-mock";

// Formulario de sugerencias con el Worker y Turnstile simulados: accesos,
// diálogo accesible (foco, Esc), validación, contexto y estados de envío.

test.use({ syntheticMap: true });

const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "Sugerencias" });
const MESSAGE = "Sería útil filtrar por gasolineras abiertas 24 horas.";

/**
 * Sin aceptación previa (ADR 0017): «Enviar» carga Turnstile y envía al
 * recibir el token. Se mantiene el paso para que las pruebas lean igual.
 */
async function acceptVerification(form: ReturnType<typeof dialog>) {
  await expect(form.getByText(/Al pulsar «Enviar», Cloudflare/)).toBeVisible();
}

async function openHome(
  page: Page,
  scenario: FeedbackScenario = "ok",
  turnstile: TurnstileScenario = "ok",
  images = 0,
) {
  const log = await mockFeedback(page, scenario, turnstile, images);
  await mockCharging(page);
  await mockRouting(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await waitForMapApp(page);
  return log;
}

test("la cabecera abre el diálogo, atrapa el foco y se cierra con Esc", async ({
  page,
}, testInfo) => {
  await openHome(page);
  const trigger = page
    .getByRole("banner")
    .getByRole("button", { name: "Sugerencias" });
  await expect(trigger).toBeVisible();
  if (isMobileProject(testInfo.project.name)) {
    // En móvil solo el icono, con nombre accesible.
    await expect(trigger.getByText("Sugerencias")).toBeHidden();
  }
  await trigger.click();
  await expect(dialog(page)).toBeVisible();
  await acceptVerification(dialog(page));

  // El foco no sale del diálogo modal.
  for (let i = 0; i < 25; i += 1) {
    await page.keyboard.press("Tab");
    const inside = await page.evaluate(
      () => document.activeElement?.closest("dialog") !== null,
    );
    expect(inside).toBe(true);
  }

  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(trigger).toBeFocused();
});

// Privacidad (ADR 0013 y 0017): Turnstile guarda datos técnicos en el
// navegador, así que no se descarga nada de Cloudflare Challenges hasta que la
// persona pulsa «Enviar» con la información a la vista.
test("Turnstile solo se descarga al pulsar «Enviar»", async ({ page }) => {
  const log = await openHome(page);
  const trigger = page
    .getByRole("banner")
    .getByRole("button", { name: "Sugerencias" });
  await expect(trigger).toBeVisible();
  await page.waitForLoadState("load");
  const challenges = page.locator(
    'script[src*="challenges.cloudflare.com"], iframe[src*="challenges.cloudflare.com"]',
  );
  expect(log.turnstileRequests).toEqual([]);
  await expect(challenges).toHaveCount(0);

  // Abrir el formulario y escribir tampoco lo carga.
  await trigger.click();
  const form = dialog(page);
  await expect(form.getByText("challenges.cloudflare.com")).toBeVisible();
  await expect(form.getByRole("link", { name: /@/ })).toHaveAttribute(
    "href",
    /^mailto:/,
  );
  await form.getByLabel("Mensaje").fill(MESSAGE);
  await expect(form.getByText(/Al pulsar «Enviar», Cloudflare/)).toBeVisible();
  expect(log.turnstileRequests).toEqual([]);
  await expect(challenges).toHaveCount(0);
  expect(log.bodies).toHaveLength(0);

  // Pulsar «Enviar» carga la verificación y envía al recibir el token.
  await form.getByRole("button", { name: "Enviar" }).click();
  await expect(form.getByText("Gracias, lo revisamos.")).toBeVisible();
  expect(log.turnstileRequests).toHaveLength(1);
  expect(log.turnstileRequests[0]).toContain("/turnstile/v0/api.js");
  expect(log.bodies[0]).toMatchObject({ email: null, emailConsent: false });
});

test("valida el mensaje y envía tipo, correo y contexto sin ubicación", async ({
  page,
}, testInfo) => {
  const log = await openHome(page);
  if (isMobileProject(testInfo.project.name)) {
    await page.locator("[data-sheet-toggle]").click();
  }
  await page.getByRole("searchbox").first().fill("Calle Mayor 1, Madrid");
  await page
    .getByRole("button", { name: "¿Ideas o fallos? Cuéntanoslo" })
    .click();
  const form = dialog(page);
  await acceptVerification(form);

  // El contexto visible no incluye el texto buscado.
  await expect(form.getByText("Combustible: Gasolina 95 E5")).toBeVisible();
  await expect(form.getByText("Búsqueda activa")).toBeVisible();
  await expect(form).not.toContainText("Calle Mayor");

  await form.getByLabel("Mensaje").fill("corto");
  await form.getByRole("button", { name: "Enviar" }).click();
  await expect(form.getByText("Escribe al menos 10 caracteres.")).toBeVisible();
  await expect(form.getByLabel("Mensaje")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  expect(log.bodies).toHaveLength(0);

  await form.getByText("Otro", { exact: true }).click();
  await form.getByLabel("Mensaje").fill(MESSAGE);
  await form.getByLabel("Correo (opcional)").fill("persona@ejemplo.es");
  // Sin la casilla propia el correo no se envía.
  await form.getByRole("button", { name: "Enviar" }).click();
  await expect(
    form.getByText("Marca la casilla para que podamos usar tu correo"),
  ).toBeVisible();
  expect(log.bodies).toHaveLength(0);
  await form
    .getByRole("checkbox", { name: /acepto que FuelShift lo use/ })
    .check();
  await form.getByRole("button", { name: "Enviar" }).click();
  await expect(form.getByText("Gracias, lo revisamos.")).toBeVisible();

  expect(log.bodies).toHaveLength(1);
  const sent = log.bodies[0]!;
  expect(sent).toMatchObject({
    category: "other",
    message: MESSAGE,
    email: "persona@ejemplo.es",
    emailConsent: true,
    turnstileToken: "token-e2e",
    website: "",
  });
  const context = sent.context as { view: string; filters: string[] };
  expect(context.view).toBe("/");
  expect(JSON.stringify(sent)).not.toMatch(/Calle Mayor|lat|lng|lon/);

  await form.getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect(form).toBeHidden();
  // El foco vuelve al acceso del pie del panel.
  await expect(
    page.getByRole("button", { name: "¿Ideas o fallos? Cuéntanoslo" }),
  ).toBeFocused();
});

test("se puede enviar sin contexto", async ({ page }) => {
  const log = await openHome(page);
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Sugerencias" })
    .click();
  const form = dialog(page);
  await acceptVerification(form);
  await form.getByLabel("Incluir el contexto de la página").uncheck();
  await form.getByLabel("Mensaje").fill(MESSAGE);
  await form.getByRole("button", { name: "Enviar" }).click();
  await expect(form.getByText("Gracias, lo revisamos.")).toBeVisible();
  expect(log.bodies[0]).toMatchObject({ context: null, email: null });
});

test("muestra el estado de envío y los errores sin perder el texto", async ({
  page,
}) => {
  await openHome(page, "rate-limited");
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Sugerencias" })
    .click();
  const form = dialog(page);
  await acceptVerification(form);
  await form.getByLabel("Mensaje").fill(MESSAGE);
  await form.getByRole("button", { name: "Enviar" }).click();
  await expect(form.getByRole("alert")).toContainText(
    "Has enviado varias sugerencias seguidas",
  );
  await expect(form.getByLabel("Mensaje")).toHaveValue(MESSAGE);
});

test("mientras envía, el botón queda ocupado", async ({ page }) => {
  await openHome(page, "slow");
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Sugerencias" })
    .click();
  const form = dialog(page);
  await acceptVerification(form);
  await form.getByLabel("Mensaje").fill(MESSAGE);
  await form.getByRole("button", { name: "Enviar" }).click();
  await expect(form.getByRole("button", { name: "Enviando…" })).toBeDisabled();
  await expect(form.getByText("Gracias, lo revisamos.")).toBeVisible();
});

test("la ficha de una gasolinera rellena su identificador", async ({
  page,
}, testInfo) => {
  const log = await openHome(page);
  if (isMobileProject(testInfo.project.name)) {
    await page.locator("[data-sheet-toggle]").click();
  }
  const row = page.locator("[data-station-row]").first();
  await row.click();
  await page.getByRole("button", { name: "Reportar un problema" }).click();
  const form = dialog(page);
  await acceptVerification(form);
  await form
    .getByLabel("Problema en la instalación")
    .selectOption("Horario incorrecto");
  await expect(form.getByText("Instalación", { exact: true })).toBeVisible();
  await form.getByLabel("Mensaje").fill("El horario del cartel es distinto.");
  await form.getByRole("button", { name: "Enviar" }).click();
  await expect(form.getByText("Gracias, lo revisamos.")).toBeVisible();
  const context = log.bodies[0]!.context as { stationId: string };
  expect(context.stationId).toMatch(/^\d+$/);
  expect(context).toMatchObject({
    filters: ["Incidencia: Horario incorrecto"],
  });
});

for (const [turnstile, alert] of [
  ["load-fails-once", "No se pudo cargar la verificación antispam"],
  ["error-once", "La verificación antispam ha fallado."],
] as const) {
  test(`Turnstile (${turnstile}): explica el fallo y se recupera sin perder el texto`, async ({
    page,
  }) => {
    const log = await openHome(page, "ok", turnstile);
    await page
      .getByRole("banner")
      .getByRole("button", { name: "Sugerencias" })
      .click();
    const form = dialog(page);
    await form.getByLabel("Mensaje").fill(MESSAGE);
    await form.getByRole("button", { name: "Enviar" }).click();
    await expect(form.getByRole("alert")).toContainText(alert);

    // Sin token no se envía nada al Worker y el botón vuelve a estar libre.
    expect(log.bodies).toHaveLength(0);
    await expect(form.getByRole("button", { name: "Enviar" })).toBeEnabled();

    await form
      .getByRole("button", { name: "Reintentar la verificación" })
      .click();
    await expect(
      form.getByText("Verificación simulada", { exact: true }),
    ).toBeVisible();
    await expect(form.getByText(alert)).toBeHidden();
    await expect(form.getByLabel("Mensaje")).toHaveValue(MESSAGE);
    await form.getByRole("button", { name: "Enviar" }).click();
    await expect(form.getByText("Gracias, lo revisamos.")).toBeVisible();
    expect(log.bodies).toHaveLength(1);
  });
}

test("envía el mensaje normalizado y el contexto recortado que enseña", async ({
  page,
}) => {
  const log = await openHome(page);
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Sugerencias" })
    .click();
  const form = dialog(page);
  await acceptVerification(form);
  // Emojis de 2 unidades UTF-16 y «é» descompuesta: cuentan como en el Worker.
  const message = `${"😀".repeat(1990)} Cafe\u0301s`;
  await form.getByLabel("Mensaje").fill(`  ${message}  `);
  // 1990 + espacio + «Cafés» (5); es-ES no agrupa los números de cuatro cifras.
  await expect(form.getByText("1996 / 2000")).toBeVisible();
  await form.getByRole("button", { name: "Enviar" }).click();
  await expect(form.getByText("Gracias, lo revisamos.")).toBeVisible();
  expect(log.bodies[0]!.message).toBe(message.normalize("NFC"));
});

/** Captura grande de verdad, generada en la propia página. */
async function bigPng(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1800;
    canvas.height = 2400;
    const context = canvas.getContext("2d")!;
    for (let k = 0; k < 4000; k += 1) {
      context.fillStyle = `hsl(${(k * 47) % 360} 70% 50%)`;
      context.fillRect((k * 97) % 1800, (k * 61) % 2400, 60, 40);
    }
    return canvas.toDataURL("image/png").split(",")[1];
  });
  return Buffer.from(base64, "base64");
}

test("adjunta imágenes reducidas y permite quitarlas", async ({ page }) => {
  const log = await openHome(page, "ok", "ok", 2);
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Sugerencias" })
    .click();
  const form = dialog(page);
  const file = {
    name: "captura.png",
    mimeType: "image/png",
    buffer: await bigPng(page),
  };
  const input = form.locator('input[type="file"]');
  await input.setInputFiles([file, file]);
  await expect(form.getByRole("img", { name: "Imagen 2" })).toBeVisible();
  await expect(form.getByText("Añadir imagen")).toBeHidden();
  await form.getByRole("button", { name: "Quitar la imagen 2" }).click();
  await expect(form.getByText("Añadir imagen")).toBeVisible();

  await input.setInputFiles({
    name: "roto.png",
    mimeType: "image/png",
    buffer: Buffer.from("no es una imagen"),
  });
  await expect(form.getByText(/No se ha podido leer/)).toBeVisible();

  await form.getByLabel("Mensaje").fill(MESSAGE);
  await form.getByRole("button", { name: "Enviar" }).click();
  await expect(form.getByText("Gracias, lo revisamos.")).toBeVisible();
  const images = log.bodies[0]!.images as string[];
  expect(images).toHaveLength(1);
  const jpeg = Buffer.from(images[0]!, "base64");
  expect([...jpeg.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  expect(jpeg.length).toBeLessThanOrEqual(250_000);
});

test("no ofrece imágenes si el servicio publicado no las admite", async ({
  page,
}) => {
  await openHome(page);
  const asked = page.waitForResponse(
    (response) =>
      response.url().endsWith("/sugerencias") && response.status() === 404,
  );
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Sugerencias" })
    .click();
  await asked;
  await expect(dialog(page).getByText("Añadir imagen")).toHaveCount(0);
});
