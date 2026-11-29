import { expect, test, type Page } from "./fixtures";

import {
  choosePlace,
  isMobileProject,
  openPlanner,
  planMadridBarcelona,
} from "./helpers";
import type { RoutingScenario } from "./routing-mock";

// Planificador de rutas con el servicio simulado. Cada prueba parte de una
// página nueva: sin vehículo guardado ni contexto del mapa.

const panel = (page: Page) =>
  page.getByRole("region", { name: "Viaje", exact: true });

/** En móvil, lleva la hoja a pantalla completa con el teclado. */
async function expandPanel(page: Page, mobile: boolean) {
  if (!mobile) return;
  const handle = page.getByRole("button", { name: /Panel del viaje/ });
  await handle.focus();
  await handle.press("Home");
  await expect(panel(page)).toHaveAttribute("data-snap", "full");
}

test.describe("planificador de rutas", () => {
  test("ofrece las cuatro secciones con Rutas activa", async ({ page }) => {
    await page.goto("/rutas/", { waitUntil: "domcontentloaded" });
    const nav = page.locator('nav[aria-label="Navegación principal"]:visible');
    await expect(nav.getByRole("link")).toHaveText([
      "Mapa",
      "Rutas",
      "Comparador",
      "Estadísticas",
    ]);
    await expect(nav.getByRole("link", { name: "Rutas" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(
      page.getByRole("heading", { level: 1, name: /Planificar una ruta/ }),
    ).toBeAttached();
  });

  test("empieza sin resultados ni controles sin función", async ({ page }) => {
    const log = await openPlanner(page);
    await expect(page.getByRole("button", { name: "Calcular" })).toBeDisabled();
    await expect(panel(page)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Ver todo el recorrido" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Intercambiar salida y destino" }),
    ).toBeDisabled();
    expect(log).toEqual({ route: 0, legs: 0, autocomplete: 0 });
  });

  test("solo consulta direcciones al pedirlo", async ({ page }) => {
    const log = await openPlanner(page);
    const input = page.getByRole("searchbox", { name: "Salida" });
    await input.fill("Madr");
    await page.waitForTimeout(400);
    expect(log.autocomplete).toBe(0);
    await input.press("Enter");
    await expect(
      page.getByRole("list", { name: "Sugerencias para salida" }),
    ).toBeVisible();
    expect(log.autocomplete).toBe(1);
    await expect(page.getByText("Powered by", { exact: false })).toBeVisible();
    // Escape cierra las sugerencias sin elegir.
    await input.press("Escape");
    await expect(
      page.getByRole("list", { name: "Sugerencias para salida" }),
    ).toHaveCount(0);
  });

  test("no calcula con la salida y el destino en el mismo punto", async ({
    page,
  }) => {
    await openPlanner(page);
    await choosePlace(page, "Salida", "Madrid");
    await choosePlace(page, "Destino", "Madrid");
    await expect(
      page.getByText("La salida y el destino coinciden."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Calcular" })).toBeDisabled();
  });

  test("intercambia salida y destino", async ({ page }) => {
    await openPlanner(page);
    await choosePlace(page, "Salida", "Madrid");
    await choosePlace(page, "Destino", "Barcelona");
    await page
      .getByRole("button", { name: "Intercambiar salida y destino" })
      .click();
    const places = page.locator(".route-places .place-row");
    await expect(places.first()).toContainText("Barcelona");
    await expect(places.last()).toContainText("Madrid");
  });

  test("calcula el viaje y sincroniza mapa, resumen y lista", async ({
    page,
  }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    const log = await openPlanner(page);
    await planMadridBarcelona(page);
    expect(log).toMatchObject({ route: 1, legs: 1 });

    // Resumen: ruta directa del proveedor, sin presentarla como total con parada.
    await expect(panel(page)).toContainText("conducción sin paradas");
    await expect(panel(page)).toContainText("Mejor parada");
    await expect(
      page.getByRole("button", { name: "Ver todo el recorrido" }),
    ).toBeVisible();

    await expandPanel(page, mobile);
    const rows = page.locator("[data-refuel-row]");
    expect(await rows.count()).toBeGreaterThan(2);
    await expect(panel(page)).toContainText(
      "la que menos te desvía de la ruta",
    );
    await expect(panel(page)).toContainText("Powered by");

    // Lista → resumen: elegir la segunda la convierte en la parada mostrada.
    await rows.nth(1).getByRole("button").first().click();
    await expect(rows.nth(1).getByRole("button").first()).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(panel(page)).toContainText("Parada elegida");

    // Mapa → lista: pulsar el marcador n.º 3 enfoca su fila. Primero se
    // recoge el panel (la cámara vuelve a encuadrar) y después se centra el
    // marcador en el hueco libre.
    if (mobile) {
      const handle = page.getByRole("button", { name: /Panel del viaje/ });
      await handle.press("End");
      await expect(panel(page)).toHaveAttribute("data-snap", "peek");
    } else {
      await page.getByRole("button", { name: "Ocultar detalle" }).click();
    }
    await page.waitForTimeout(900);
    await expect(page.locator("[data-map-ready=true]")).toBeAttached();
    const third = await rows.nth(2).getAttribute("data-refuel-row");
    const point = await page.evaluate((stationId) => {
      type Feature = {
        properties: { stationId: string };
        geometry: { coordinates: [number, number] };
      };
      const map = (
        window as unknown as {
          __fuelshiftRouteMap: {
            project: (c: [number, number]) => { x: number; y: number };
            getContainer: () => HTMLElement;
            jumpTo: (o: unknown) => void;
            querySourceFeatures: (source: string) => Feature[];
          };
        }
      ).__fuelshiftRouteMap;
      const feature = map
        .querySourceFeatures("trip")
        .find((item) => item.properties.stationId === stationId);
      if (!feature) return null;
      // Centro del lienzo un poco por encima: lejos de buscador y panel.
      map.jumpTo({ center: feature.geometry.coordinates, zoom: 12 });
      const rect = map.getContainer().getBoundingClientRect();
      const projected = map.project(feature.geometry.coordinates);
      return { x: rect.left + projected.x, y: rect.top + projected.y };
    }, third);
    expect(point).not.toBeNull();
    await page.waitForTimeout(300);
    await page.mouse.click(point!.x, point!.y);
    await expect(panel(page)).toContainText("Parada elegida");
    // La fila correspondiente queda marcada en la lista (en escritorio, con
    // el detalle desplegado de nuevo).
    if (!mobile)
      await page.getByRole("button", { name: "Ver detalle" }).click();
    await expect(
      page.locator(`[data-refuel-row="${third}"]`).getByRole("button").first(),
    ).toHaveAttribute("aria-pressed", "true");

    // Recorrido real por la parada: una sola consulta más, bajo demanda.
    await expandPanel(page, mobile);
    await page
      .getByRole("button", { name: /Ver recorrido por la gasolinera/ })
      .click();
    await expect(
      page.getByRole("button", { name: "Recorrido por la parada en el mapa" }),
    ).toBeDisabled();
    expect(log).toMatchObject({ route: 2, legs: 1 });
  });

  test("recalcula cantidad y consumo sin nuevas consultas", async ({
    page,
  }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    const log = await openPlanner(page);
    await planMadridBarcelona(page);
    await expandPanel(page, mobile);
    const metrics = panel(page).locator("dl").first();
    const before = await metrics.innerText();

    if (mobile) {
      await page.getByRole("button", { name: /Editar el viaje/ }).click();
    }
    const vehicle = page.getByRole("button", { name: /Vehículo/ });
    await vehicle.click();
    const dialog = page.getByRole("dialog", { name: "Tu vehículo" });
    await dialog.getByLabel(/A repostar/).fill("20");
    await dialog.getByRole("button", { name: "Guardar vehículo" }).click();
    await expect(dialog).toBeHidden();
    await expandPanel(page, mobile);
    await expect(metrics).not.toHaveText(before);
    expect(log).toMatchObject({ route: 1, legs: 1 });
  });

  test("pide recalcular si cambia el combustible", async ({
    page,
  }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    await openPlanner(page);
    await planMadridBarcelona(page);
    if (mobile) {
      await page.getByRole("button", { name: /Editar el viaje/ }).click();
    }
    await page.getByRole("button", { name: /Vehículo/ }).click();
    const dialog = page.getByRole("dialog", { name: "Tu vehículo" });
    await dialog.getByLabel("Combustible").selectOption("diesel_a");
    await dialog.getByRole("button", { name: "Guardar vehículo" }).click();
    await expect(panel(page)).toContainText("Vuelve a calcular");
    await expect(page.locator("[data-refuel-row]")).toHaveCount(0);
  });

  test("valida, guarda y recuerda el vehículo", async ({ page }) => {
    await openPlanner(page);
    const vehicle = page.getByRole("button", { name: /Vehículo/ });
    await vehicle.click();
    const dialog = page.getByRole("dialog", { name: "Tu vehículo" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Combustible")).toBeFocused();

    const consumption = dialog.getByLabel(/Consumo medio/);
    await consumption.fill("99");
    await dialog.getByRole("button", { name: "Guardar vehículo" }).click();
    await expect(consumption).toHaveAttribute("aria-invalid", "true");
    await expect(dialog).toBeVisible();

    await consumption.fill("5,2");
    await dialog.getByLabel("Combustible").selectOption("diesel_a");
    await dialog.getByRole("button", { name: "Guardar vehículo" }).click();
    await expect(dialog).toBeHidden();
    await expect(vehicle).toBeFocused();
    await expect(vehicle).toContainText("Gasóleo A");
    await expect(vehicle).toContainText("5,2 L/100 km");

    // Escape cierra sin guardar y devuelve el foco.
    await vehicle.click();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(vehicle).toBeFocused();

    await page.reload();
    await expect(page.getByRole("button", { name: /Vehículo/ })).toContainText(
      "Gasóleo A",
    );
  });

  const failures: [RoutingScenario, string][] = [
    ["quota", "Cuota agotada"],
    ["rate-limited", "Demasiadas búsquedas"],
    ["no-route", "Sin ruta por carretera"],
    ["unavailable", "Servicio de rutas no disponible"],
    ["disabled", "Servicio desactivado"],
  ];
  for (const [scenario, title] of failures) {
    test(`informa del fallo del servicio: ${scenario}`, async ({ page }) => {
      await openPlanner(page, { scenario });
      await choosePlace(page, "Salida", "Madrid");
      await choosePlace(page, "Destino", "Barcelona");
      await page.getByRole("button", { name: "Calcular" }).click();
      // El aviso completo, sin lista ni controles de detalle vacíos.
      await expect(panel(page)).toContainText(title);
      await expect(page.locator("[data-refuel-row]")).toHaveCount(0);
      await expect(
        page.getByRole("button", {
          name: /Ver detalle|Ocultar detalle|Panel del viaje/,
        }),
      ).toHaveCount(0);
    });
  }

  test("avisa si no hay gasolineras con ese combustible", async ({ page }) => {
    await openPlanner(page);
    await page.getByRole("button", { name: /Vehículo/ }).click();
    const dialog = page.getByRole("dialog", { name: "Tu vehículo" });
    await dialog.getByLabel("Combustible").selectOption("ammonia");
    await dialog.getByRole("button", { name: "Guardar vehículo" }).click();
    await choosePlace(page, "Salida", "Madrid");
    await choosePlace(page, "Destino", "Barcelona");
    await page.getByRole("button", { name: "Calcular" }).click();
    await expect(panel(page)).toContainText("Sin gasolineras candidatas");
  });

  test("cancela un cálculo en curso sin pedir las matrices", async ({
    page,
  }) => {
    const log = await openPlanner(page, { delayMs: 4000 });
    await choosePlace(page, "Salida", "Madrid");
    await choosePlace(page, "Destino", "Barcelona");
    await page.getByRole("button", { name: "Calcular" }).click();
    await expect(panel(page)).toContainText("Calculando el viaje");
    await page.getByRole("button", { name: "Cancelar" }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Calcular" })).toBeEnabled();
    // Ni se repite el cálculo ni se piden las matrices tras cancelar.
    await page.waitForTimeout(5000);
    await expect(panel(page)).toHaveCount(0);
    expect(log).toMatchObject({ route: 1, legs: 0 });
  });

  test("un doble clic en Calcular hace un solo cálculo", async ({ page }) => {
    const log = await openPlanner(page, { delayMs: 800 });
    await choosePlace(page, "Salida", "Madrid");
    await choosePlace(page, "Destino", "Barcelona");
    await page.locator("#route-submit").dblclick();
    await expect(panel(page)).toContainText("conducción sin paradas");
    expect(log).toMatchObject({ route: 1, legs: 1 });
  });

  test("cambiar el destino durante el cálculo lo cancela", async ({ page }) => {
    const log = await openPlanner(page, { delayMs: 3000 });
    await choosePlace(page, "Salida", "Madrid");
    await choosePlace(page, "Destino", "Barcelona");
    await page.getByRole("button", { name: "Calcular" }).click();
    await expect(panel(page)).toContainText("Calculando el viaje");
    await page
      .getByRole("button", { name: "Cambiar destino", exact: true })
      .click();
    await expect(panel(page)).toHaveCount(0);
    await page.waitForTimeout(4000);
    await expect(panel(page)).toHaveCount(0);
    expect(log).toMatchObject({ route: 1, legs: 0 });
  });

  test("cambiar el destino retira el resultado anterior", async ({
    page,
  }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    await openPlanner(page);
    await planMadridBarcelona(page);
    if (mobile) {
      await page.getByRole("button", { name: /Editar el viaje/ }).click();
    }
    await page
      .getByRole("button", { name: "Cambiar destino", exact: true })
      .click();
    await expect(panel(page)).toHaveCount(0);
    await choosePlace(page, "Destino", "Zaragoza");
    await expect(page.getByRole("button", { name: "Calcular" })).toBeEnabled();
  });
});

test.describe("escritorio", () => {
  test.skip(({ isMobile }) => isMobile, "Solo escritorio");

  test("el panel del viaje se pliega y conserva el resumen", async ({
    page,
  }) => {
    await openPlanner(page);
    await planMadridBarcelona(page);
    const toggle = page.getByRole("button", { name: "Ocultar detalle" });
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    await expect(
      page.getByRole("button", { name: "Ver detalle" }),
    ).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#route-dock-details")).toBeHidden();
    await expect(panel(page)).toContainText("conducción sin paradas");
  });
});

test.describe("móvil", () => {
  test.skip(({ isMobile }) => !isMobile, "Solo móvil");

  test("hoja de tres posiciones accesible sin gestos", async ({ page }) => {
    await openPlanner(page);
    await planMadridBarcelona(page);
    const sheet = panel(page);
    const handle = page.getByRole("button", { name: /Panel del viaje/ });
    await expect(sheet).toHaveAttribute("data-snap", "peek");
    await handle.click();
    await expect(sheet).toHaveAttribute("data-snap", "half");
    await handle.click();
    await expect(sheet).toHaveAttribute("data-snap", "full");
    await handle.press("ArrowDown");
    await expect(sheet).toHaveAttribute("data-snap", "half");
    await handle.press("End");
    await expect(sheet).toHaveAttribute("data-snap", "peek");

    // El resumen queda visible por encima de la barra de navegación.
    const tabbar = page.locator(
      'nav[aria-label="Navegación principal"]:visible',
    );
    const summary = sheet.getByText("conducción sin paradas");
    const summaryBox = await summary.boundingBox();
    const tabbarBox = await tabbar.boundingBox();
    expect(summaryBox!.y + summaryBox!.height).toBeLessThanOrEqual(
      tabbarBox!.y,
    );
  });

  test("el buscador se recoge al calcular y se puede editar", async ({
    page,
  }) => {
    await openPlanner(page);
    await planMadridBarcelona(page);
    const edit = page.getByRole("button", { name: /Editar el viaje/ });
    await expect(edit).toContainText("Madrid");
    await expect(edit).toContainText("Barcelona");
    await edit.click();
    await expect(page.getByRole("button", { name: "Calcular" })).toBeVisible();
    await expect(panel(page)).toHaveAttribute("data-snap", "peek");
  });

  test("arrastrar el asa cambia la posición de la hoja", async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== "chromium",
      "El gesto táctil se simula con CDP, que solo ofrece Chromium.",
    );
    await openPlanner(page);
    await planMadridBarcelona(page);
    const sheet = panel(page);
    const handle = page.getByRole("button", { name: /Panel del viaje/ });
    const box = (await handle.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const touch = (
      type: "touchStart" | "touchMove" | "touchEnd",
      points: { x: number; y: number }[],
    ) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: points,
      });
    await touch("touchStart", [{ x, y }]);
    for (let step = 1; step <= 12; step += 1) {
      await touch("touchMove", [{ x, y: y - step * 30 }]);
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(200);
    await touch("touchEnd", []);
    await expect(sheet).not.toHaveAttribute("data-snap", "peek");

    // Hacia abajo, rápido: baja un nivel.
    const top = (await handle.boundingBox())!;
    await touch("touchStart", [{ x, y: top.y + 10 }]);
    for (let step = 1; step <= 4; step += 1) {
      await touch("touchMove", [{ x, y: top.y + 10 + step * 40 }]);
    }
    await touch("touchEnd", []);
    await expect(sheet).not.toHaveAttribute("data-snap", "full");
  });
});
