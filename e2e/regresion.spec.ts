import { expect, test } from "./fixtures";

import { isMobileProject, waitForMapApp } from "./helpers";
import { mockRouting } from "./routing-mock";

// Regresiones de las secciones existentes tras añadir Rutas.

test("el mapa conserva «Cerca de mí» y lleva los viajes a Rutas", async ({
  page,
}, testInfo) => {
  const mobile = isMobileProject(testInfo.project.name);
  const log = await mockRouting(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await waitForMapApp(page);
  await expect(page.locator("[data-station-row]").first()).toBeVisible({
    timeout: 45_000,
  });
  if (mobile) {
    await page.locator("[data-sheet-toggle]").click();
  }
  // «Durante un viaje» ya no está en el mapa: se planifica en Rutas.
  await expect(page.getByRole("button", { name: "En un viaje" })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Cerca de mí", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "¿Dónde compensa repostar?" }),
  ).toBeVisible();
  await expect(page.getByLabel("Dirección de salida")).toHaveCount(0);
  expect(log).toEqual({ route: 0, legs: 0, autocomplete: 0, itinerary: 0 });

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await waitForMapApp(page);
  if (mobile) {
    await page.locator("[data-sheet-toggle]").click();
  }
  await page.getByRole("link", { name: "Planificar un viaje" }).click();
  await expect(page).toHaveURL(/\/rutas\/$/);
});

test("el mapa principal se navega libremente y vuelve a España", async ({
  page,
}) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await waitForMapApp(page);
  // Con el estilo cargado: los controles y la cámara ya responden.
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (
              window as {
                __fuelshiftMap?: { isStyleLoaded: () => boolean };
              }
            ).__fuelshiftMap?.isStyleLoaded() === true,
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
  const camera = await page.evaluate(() => {
    const map = (
      window as unknown as {
        __fuelshiftMap: {
          getMaxBounds: () => unknown;
          getMinZoom: () => number;
          jumpTo: (o: unknown) => void;
          getCenter: () => { lng: number; lat: number };
        };
      }
    ).__fuelshiftMap;
    map.jumpTo({ center: [-0.12, 51.5], zoom: 6 }); // Londres
    return {
      maxBounds: map.getMaxBounds(),
      minZoom: map.getMinZoom(),
      center: map.getCenter(),
    };
  });
  expect(camera.maxBounds).toBeNull();
  expect(camera.minZoom).toBeLessThanOrEqual(2);
  expect(camera.center.lat).toBeCloseTo(51.5, 1);

  await page
    .getByRole("button", { name: "Encuadrar España o un territorio" })
    .click();
  await page.getByRole("button", { name: "Melilla" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const centre = (
          window as unknown as {
            __fuelshiftMap: { getCenter: () => { lng: number; lat: number } };
          }
        ).__fuelshiftMap.getCenter();
        return Math.round(centre.lat * 10) / 10;
      }),
    )
    .toBeCloseTo(35.3, 0);
});

for (const [path, heading] of [
  ["/comparador/", /Cuánto te cuesta conducir/],
  ["/estadisticas/", /Estadísticas|precio/i],
] as const) {
  test(`${path} sigue disponible con la navegación ampliada`, async ({
    page,
  }) => {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      heading,
    );
    const nav = page.locator('nav[aria-label="Navegación principal"]:visible');
    await expect(nav.getByRole("link", { name: "Rutas" })).toHaveAttribute(
      "href",
      "/rutas/",
    );
  });
}
