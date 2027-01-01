import { expect, test, type Page } from "./fixtures";
import {
  choosePlace,
  openPlanner,
  planMadridBarcelona,
  setVehicle,
} from "./helpers";

test.use({ syntheticMap: true, hasTouch: true });

async function openMap(page: Page) {
  // Atribución local: reproduce el control de MapLibre sin teselas externas.
  await page.route("https://tiles.openfreemap.org/styles/positron", (route) =>
    route.fulfill({
      json: {
        version: 8,
        sources: {
          fixture: {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] },
            attribution: "Cartografía de prueba",
          },
        },
        layers: [{ id: "fixture", source: "fixture", type: "circle" }],
      },
    }),
  );
  const calls = await openPlanner(page);
  await expect(page.locator("[data-map-ready=true]")).toBeAttached();
  return calls;
}

test("permite tocar los controles y la atribución sin activar la navegación inferior", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 664 });
  const calls = await openMap(page);

  for (const [width, height] of [
    [390, 664],
    [320, 568],
    [600, 390],
    [844, 390],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    const map = page.locator(".route-workspace");
    const attribution = map.locator(".maplibregl-ctrl-attrib-button");
    const zoomIn = map.getByRole("button", { name: "Acercar el mapa" });
    const zoomOut = map.getByRole("button", { name: "Alejar el mapa" });
    const territories = map.getByRole("button", {
      name: "Encuadrar España o un territorio",
    });
    for (const control of [attribution, zoomIn, zoomOut, territories]) {
      await expect
        .poll(
          () =>
            control.evaluate((element) => {
              const { x, y, width, height } = element.getBoundingClientRect();
              return element.contains(
                document.elementFromPoint(x + width / 2, y + height / 2),
              );
            }),
          { message: `Control accesible a ${width} × ${height} px` },
        )
        .toBe(true);
    }

    await territories.tap();
    await expect(
      map.getByRole("group", { name: "Encuadrar el mapa" }),
    ).toBeVisible();
    // En horizontal la lista se desplaza por dentro: una opción fuera de su
    // área visible todavía no puede recibir un toque.
    await map
      .getByRole("button", { name: "Canarias", exact: true })
      .scrollIntoViewIfNeeded();
    await expect
      .poll(() =>
        map
          .getByRole("button", { name: "Canarias", exact: true })
          .evaluate((element) => {
            const { x, y, width, height } = element.getBoundingClientRect();
            return element.contains(
              document.elementFromPoint(x + width / 2, y + height / 2),
            );
          }),
      )
      .toBe(true);
    await page.keyboard.press("Escape");
    await expect(territories).toBeFocused();
    await expect(territories).toHaveAttribute("aria-expanded", "false");
    await expect
      .poll(() =>
        territories.evaluate((element) => element.matches(":focus-visible")),
      )
      .toBe(true);
    await expect(page).toHaveURL(/\/rutas\/$/);
  }
  expect(calls).toEqual({ route: 0, legs: 0, autocomplete: 0, itinerary: 0 });
});

test("mantiene el buscador desplazable al reducirse el viewport visual", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await openMap(page);
  await choosePlace(page, "Salida", "Madrid");
  await choosePlace(page, "Destino", "Barcelona");
  const exact = page.getByRole("button", { name: "Poner los litros exactos" });
  await exact.focus();
  // Simula la reducción del viewport visual, sin atribuirse un teclado de SO.
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", {
      configurable: true,
      get: () => 270,
    });
    viewport.dispatchEvent(new Event("resize"));
  });
  const card = page.locator("form.route-search");
  await expect(exact).toBeFocused();
  await expect
    .poll(() =>
      card.evaluate(
        (form) =>
          form.scrollHeight > form.clientHeight &&
          form.getBoundingClientRect().bottom <= 270,
      ),
    )
    .toBe(true);
  await card.evaluate((form) => {
    form.scrollTop = form.scrollHeight;
  });
  await expect
    .poll(() => card.evaluate((form) => form.scrollTop))
    .toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test("no deja botones cubiertos por la hoja del viaje en el orden de foco", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await openMap(page);
  await setVehicle(page, {
    tank: "80",
    consumption: "5",
    reserve: "5",
    percent: "100",
  });
  await planMadridBarcelona(page);
  const handle = page.getByRole("button", { name: /Panel del viaje/ });
  const sheet = page.getByRole("region", { name: "Viaje", exact: true });
  const territories = page.locator(
    ".route-controls-position button[aria-expanded]",
  );
  await expect(sheet).toHaveAttribute("data-snap", "peek");
  await expect(territories).toBeVisible();

  await handle.press("Home");
  await expect(sheet).toHaveAttribute("data-snap", "full");
  await expect(territories).toBeHidden();
  await expect(handle).toBeFocused();
  // La atribución sigue en la cabecera de la hoja.
  await expect(
    sheet.getByRole("link", { name: "© OpenStreetMap", exact: true }),
  ).toBeVisible();

  await handle.press("End");
  await expect(sheet).toHaveAttribute("data-snap", "peek");
  await expect(territories).toBeVisible();
  await territories.tap();
  await expect(
    page.getByRole("group", { name: "Encuadrar el mapa" }),
  ).toBeVisible();
});
