import { expect, type Page } from "@playwright/test";

import { mockRouting, type RoutingScenario } from "./routing-mock";

export const isMobileProject = (name: string) => name.includes("movil");

/** Abre el planificador con el servicio simulado y espera a los precios oficiales. */
export async function openPlanner(
  page: Page,
  options: { scenario?: RoutingScenario; delayMs?: number } = {},
) {
  const log = await mockRouting(page, options);
  await page.goto("/rutas/", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("status").filter({ hasText: /Elige la salida/ }),
  ).toBeVisible({ timeout: 45_000 });
  return log;
}

/** Busca y elige una dirección con el autocompletado simulado. */
export async function choosePlace(
  page: Page,
  label: "Salida" | "Destino",
  text: string,
) {
  const input = page.getByRole("searchbox", { name: label });
  await input.fill(text);
  await input.press("Enter");
  await page
    .getByRole("list", { name: `Sugerencias para ${label.toLowerCase()}` })
    .getByRole("button")
    .first()
    .click();
  await expect(
    page.getByRole("button", {
      name: `Cambiar ${label.toLowerCase()}`,
      exact: true,
    }),
  ).toBeVisible();
}

/** Madrid → Barcelona y cálculo; devuelve cuando el resumen está a la vista. */
export async function planMadridBarcelona(page: Page) {
  await choosePlace(page, "Salida", "Madrid");
  await choosePlace(page, "Destino", "Barcelona");
  await page.getByRole("button", { name: "Calcular" }).click();
  await expect(page.getByText("conducción sin paradas")).toBeVisible();
}
