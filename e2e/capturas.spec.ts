import { mkdirSync } from "node:fs";

import { expect, test, type Page } from "./fixtures";

import { choosePlace, openPlanner, planMadridBarcelona } from "./helpers";

// Capturas reales de los estados del planificador en las resoluciones de
// referencia. Solo se generan con CAPTURAS=1; no comparan píxeles (las teselas
// del mapa base cambian), sirven para la revisión visual de la PR.

const OUTPUT = ".screenshots/rutas";
const VIEWPORTS = [
  { name: "1920x1080", width: 1920, height: 1080 },
  { name: "1440x900", width: 1440, height: 900 },
  { name: "768x1024", width: 768, height: 1024 },
  { name: "390x844", width: 390, height: 844 },
  { name: "375x667", width: 375, height: 667 },
];

test.skip(!process.env.CAPTURAS, "Capturas solo bajo demanda (CAPTURAS=1).");

async function settle(page: Page) {
  // Teselas del mapa base y transiciones de los paneles.
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(900);
}

for (const viewport of VIEWPORTS) {
  test.describe(viewport.name, () => {
    const mobile = viewport.width < 768;
    test.use({
      viewport: { width: viewport.width, height: viewport.height },
      ...(mobile ? { isMobile: true, hasTouch: true } : {}),
    });

    test("estados del planificador", async ({ page }, testInfo) => {
      // Las resoluciones móviles solo en proyectos móviles y viceversa.
      test.skip(
        testInfo.project.name.includes("movil") !== mobile,
        "Resolución de otro tipo de dispositivo",
      );
      const prefix = `${OUTPUT}/${testInfo.project.name}-${viewport.name}`;
      mkdirSync(OUTPUT, { recursive: true });
      const shot = async (state: string) => {
        await settle(page);
        await page.screenshot({ path: `${prefix}-${state}.png` });
      };

      await openPlanner(page, { delayMs: 600 });
      await shot("01-inicial");

      await choosePlace(page, "Salida", "Madrid");
      const destination = page.getByRole("searchbox", { name: "Destino" });
      await destination.fill("Barcelona");
      await destination.press("Enter");
      await expect(
        page.getByRole("list", { name: "Sugerencias para destino" }),
      ).toBeVisible();
      await shot("02-busqueda");
      await page
        .getByRole("list", { name: "Sugerencias para destino" })
        .getByRole("button")
        .first()
        .click();

      await page.getByRole("button", { name: "Calcular" }).click();
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${prefix}-03-calculando.png` });
      await expect(page.getByText("conducción sin paradas")).toBeVisible();
      await shot("04-resultado");

      if (mobile) {
        const handle = page.getByRole("button", { name: /Panel del viaje/ });
        await handle.click();
        await shot("05-panel-medio");
        await handle.click();
        await shot("06-panel-expandido");
        await handle.click();
        await shot("07-panel-contraido");
      } else {
        await page.getByRole("button", { name: "Ocultar detalle" }).click();
        await shot("05-panel-contraido");
        await page.getByRole("button", { name: "Ver detalle" }).click();
        await page
          .locator("[data-refuel-row]")
          .nth(1)
          .getByRole("button")
          .first()
          .click();
        await shot("06-parada-elegida");
      }

      if (mobile) {
        await page.getByRole("button", { name: /Editar el viaje/ }).click();
      }
      await page.getByRole("button", { name: /Vehículo/ }).click();
      await shot("08-vehiculo");
    });

    test("error y sin resultados", async ({ page }, testInfo) => {
      test.skip(
        testInfo.project.name.includes("movil") !== mobile,
        "Resolución de otro tipo de dispositivo",
      );
      const prefix = `${OUTPUT}/${testInfo.project.name}-${viewport.name}`;
      mkdirSync(OUTPUT, { recursive: true });
      await openPlanner(page, { scenario: "quota" });
      await planMadridBarcelonaExpectingNotice(page);
      await settle(page);
      await page.screenshot({ path: `${prefix}-09-error-cuota.png` });
    });
  });
}

async function planMadridBarcelonaExpectingNotice(page: Page) {
  await choosePlace(page, "Salida", "Madrid");
  await choosePlace(page, "Destino", "Barcelona");
  await page.getByRole("button", { name: "Calcular" }).click();
  await expect(page.getByText("Cuota agotada").first()).toBeVisible();
}

export { planMadridBarcelona };
