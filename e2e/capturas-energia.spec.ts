import { mkdirSync } from "node:fs";

import { expect, test, type Page } from "./fixtures";
import { waitForMapApp } from "./helpers";

// Capturas del mapa energético con los datos reales del build (MITECO y
// RIPREE preparado en out/data/recarga). Solo con CAPTURAS=1; no comparan
// píxeles.

const OUTPUT = ".screenshots/mapa-energetico";

test.skip(!process.env.CAPTURAS, "Capturas solo bajo demanda (CAPTURAS=1).");
test.setTimeout(180_000);

async function idle(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const map = (
          window as unknown as {
            __fuelshiftMap: {
              loaded: () => boolean;
              once: (type: string, fn: () => void) => void;
            };
          }
        ).__fuelshiftMap;
        if (map.loaded()) setTimeout(resolve, 900);
        else map.once("idle", () => setTimeout(resolve, 900));
      }),
  );
}

test("mapa energético con datos reales", async ({ page }, testInfo) => {
  const mobile = testInfo.project.name.includes("movil");
  const prefix = `${OUTPUT}/${testInfo.project.name}`;
  mkdirSync(OUTPUT, { recursive: true });
  const shot = async (state: string) => {
    await idle(page);
    await page.screenshot({ path: `${prefix}-${state}.png` });
  };

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await waitForMapApp(page);
  await expect(page.getByText(/gasolineras en España/)).toBeVisible({
    timeout: 90_000,
  });
  await expect(
    page.getByText(/\d+ emplazamientos de recarga en España/),
  ).toBeVisible({
    timeout: 60_000,
  });
  await page.waitForFunction(
    () =>
      (
        window as { __fuelshiftMap?: { loaded: () => boolean } }
      ).__fuelshiftMap?.loaded(),
    null,
    { timeout: 90_000 },
  );
  await shot("01-espana");

  await page.evaluate(() =>
    (
      window as unknown as { __fuelshiftMap: { jumpTo: (o: unknown) => void } }
    ).__fuelshiftMap.jumpTo({ center: [-3.6925, 40.4185], zoom: 14.5 }),
  );
  await shot("02-madrid");

  if (mobile) await page.locator("[data-sheet-toggle]").click();
  await page.getByRole("button", { name: /^Filtros/ }).click();
  await page.getByLabel("Potencia mínima").selectOption("150");
  await page.getByRole("radio", { name: "Cargadores" }).check({ force: true });
  await page
    .getByRole("heading", { name: "Resultados" })
    .scrollIntoViewIfNeeded();
  await shot("03-filtros-y-lista");

  await page.locator("[data-charging-row]").first().click();
  await expect(
    page.locator("[data-charging-detail] .charging-evse").first(),
  ).toBeVisible({ timeout: 30_000 });
  await shot("04-ficha-recarga");

  // Potencia declarada incoherente (1000 kW con 1000 V y 200 A en RIPREE).
  await page
    .locator("[data-charging-detail]")
    .getByRole("button", { name: "Volver a la lista" })
    .click();
  await page.getByRole("button", { name: "Limpiar filtros" }).click();
  await page
    .getByRole("searchbox", {
      name: "Estación, operador, dirección o municipio",
    })
    .fill("CONSUM SAN VICENT");
  await page
    .locator('input[name="results-tab"][value="charging"]')
    .check({ force: true });
  const row = page.locator("[data-charging-row]").first();
  await expect(row.locator("[data-power-warning]")).toBeVisible();
  await row.scrollIntoViewIfNeeded();
  await shot("05-potencia-declarada-lista");
  await row.click();
  await expect(
    page.locator("[data-charging-detail] .charging-evse").first(),
  ).toBeVisible({ timeout: 30_000 });
  await shot("06-potencia-declarada-ficha");
});
