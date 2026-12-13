import { mkdirSync } from "node:fs";

import { expect, test, type Page } from "./fixtures";

import {
  choosePlace,
  openPlanner,
  placeInput,
  placeSuggestions,
  planTrip,
  setVehicle,
  SMALL_TANK,
  waitForMapApp,
} from "./helpers";

// Capturas reales de Mapa y Rutas en las resoluciones de referencia. Solo se
// generan con CAPTURAS=1; no comparan píxeles (las teselas del mapa base
// cambian), sirven para la revisión visual de la PR.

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

    test.beforeEach(({}, testInfo) => {
      // Las resoluciones móviles solo en proyectos móviles y viceversa.
      test.skip(
        testInfo.project.name.includes("movil") !== mobile,
        "Resolución de otro tipo de dispositivo",
      );
      mkdirSync(OUTPUT, { recursive: true });
    });

    const prefixFor = (project: string) =>
      `${OUTPUT}/${project}-${viewport.name}`;

    test("planificador de varias paradas", async ({ page }, testInfo) => {
      const prefix = prefixFor(testInfo.project.name);
      const shot = async (state: string) => {
        await settle(page);
        await page.screenshot({ path: `${prefix}-${state}.png` });
      };

      await openPlanner(page, { delayMs: 600 });
      await shot("01-inicial");

      await setVehicle(page, SMALL_TANK);
      await choosePlace(page, "Salida", "Madrid");
      const destination = placeInput(page, "Destino");
      await destination.fill("Barcelona");
      await page
        .getByRole("button", { name: "Buscar direcciones para destino" })
        .click();
      const options = placeSuggestions(page, "Destino").getByRole("option", {
        name: /dirección del servicio externo/,
      });
      await expect(options.first()).toBeVisible();
      await shot("02-busqueda");
      await options.first().click();

      await page.getByRole("button", { name: "Calcular" }).click();
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${prefix}-03-calculando.png` });
      await expect(page.locator("[data-trip-headline]")).toBeVisible();
      await shot("04-resultado");

      const handle = page.getByRole("button", { name: /Panel del viaje/ });
      if (mobile) {
        await handle.click();
        await shot("05-panel-medio");
        await handle.click();
        await shot("06-panel-expandido");
      }

      await page
        .getByRole("button", { name: "Confirmar con la ruta real" })
        .click();
      await expect(
        page.locator(".trip-validation[data-status=confirmed]"),
      ).toBeVisible();
      await shot("07-confirmado");

      await page.getByText("Más económica", { exact: true }).click();
      await shot("08-economica");

      if (mobile) {
        await handle.press("End");
        await shot("09-panel-contraido");
        await page.getByRole("button", { name: /Editar el viaje/ }).click();
      } else {
        await page.getByRole("button", { name: "Detalle del viaje" }).click();
        await shot("09-panel-contraido");
      }
      await page.getByRole("button", { name: /Vehículo/ }).click();
      await shot("10-vehiculo");
    });

    test("error del servicio", async ({ page }, testInfo) => {
      await openPlanner(page, { scenario: "quota" });
      await planTrip(page, "Madrid", "Barcelona", { expectPlan: false });
      await expect(
        page.getByText("Cuota diaria agotada").first(),
      ).toBeVisible();
      await settle(page);
      await page.screenshot({
        path: `${prefixFor(testInfo.project.name)}-11-error-cuota.png`,
      });
    });

    test("mapa principal y encuadre de territorios", async ({
      page,
    }, testInfo) => {
      const prefix = prefixFor(testInfo.project.name);
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await waitForMapApp(page);
      await expect(page.getByText(/gasolineras en España/)).toBeVisible({
        timeout: 30_000,
      });
      await settle(page);
      await page.screenshot({ path: `${prefix}-12-mapa.png` });
      await page
        .getByRole("button", { name: "Encuadrar España o un territorio" })
        .click();
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${prefix}-13-territorios.png` });
      await page.getByRole("button", { name: "Canarias" }).click();
      await settle(page);
      await page.screenshot({ path: `${prefix}-14-canarias.png` });
    });
  });
}
