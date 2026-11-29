import { expect, test } from "./fixtures";

import { isMobileProject } from "./helpers";
import { mockRouting, PLACES } from "./routing-mock";

// Regresiones de las secciones existentes tras añadir Rutas.

test("el mapa sigue cargando gasolineras y su panel de viaje", async ({
  page,
}, testInfo) => {
  const mobile = isMobileProject(testInfo.project.name);
  const log = await mockRouting(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-station-row]").first()).toBeVisible({
    timeout: 45_000,
  });
  if (mobile) {
    await page.locator("[data-sheet-toggle]").click();
  }
  await page.getByRole("button", { name: "En un viaje" }).click();
  await expect(
    page.getByRole("heading", { name: "¿Dónde compensa repostar?" }),
  ).toBeVisible();

  // El contexto viaja al planificador por la sesión, no por la URL.
  // El radio es visualmente oculto: se pulsa su etiqueta, como una persona.
  await page.locator("label").filter({ hasText: "Otra dirección" }).click();
  const origin = page.getByLabel("Dirección de salida");
  await origin.fill("Madrid");
  await origin.press("Enter");
  await page.getByRole("button", { name: PLACES.madrid.label }).click();
  const destination = page.getByLabel("Destino");
  await destination.fill("Zaragoza");
  await destination.press("Enter");
  await page.getByRole("button", { name: PLACES.zaragoza.label }).click();
  expect(log.autocomplete).toBe(2);

  await page
    .getByRole("link", { name: /Planificar el viaje completo en Rutas/ })
    .click();
  await expect(page).toHaveURL(/\/rutas\/$/);
  const places = page.locator(".route-places .place-row");
  await expect(places.first()).toContainText("Madrid");
  await expect(places.last()).toContainText("Zaragoza");
  // Se lee una sola vez: no queda en la sesión ni en la dirección.
  expect(
    await page.evaluate(() =>
      window.sessionStorage.getItem("fuelshift:rutas:contexto"),
    ),
  ).toBeNull();
  expect(new URL(page.url()).search).toBe("");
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
