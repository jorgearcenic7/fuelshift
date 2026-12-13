import { expect, type Locator, type Page } from "@playwright/test";

import { mockRouting, type RoutingMockOptions } from "./routing-mock";

export const isMobileProject = (name: string) => name.includes("movil");

/**
 * Espera a que la pantalla de carga de la portada se retire: hasta entonces la
 * aplicación es inerte y no recibe clics ni texto.
 */
export async function waitForMapApp(page: Page) {
  await expect(page.locator('[data-boot="done"]')).toBeAttached({
    timeout: 45_000,
  });
}

/** Abre el planificador con el servicio simulado y espera a los precios oficiales. */
export async function openPlanner(
  page: Page,
  options: RoutingMockOptions = {},
) {
  const log = await mockRouting(page, options);
  await page.goto("/rutas/", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("status").filter({ hasText: /Elige la salida/ }),
  ).toBeVisible({ timeout: 45_000 });
  return log;
}

/** Campo de salida o destino del planificador (combobox con sugerencias). */
export const placeInput = (page: Page, label: "Salida" | "Destino") =>
  page.getByRole("combobox", { name: label });

/** Lista de sugerencias de un campo del planificador. */
export const placeSuggestions = (page: Page, label: "Salida" | "Destino") =>
  page.getByRole("listbox", {
    name: `Sugerencias para ${label.toLowerCase()}`,
  });

/**
 * Busca y elige una dirección del autocompletado simulado. La lupa la pide
 * siempre al servicio de rutas; Intro elegiría antes un municipio local.
 */
export async function choosePlace(
  page: Page,
  label: "Salida" | "Destino",
  text: string,
) {
  const input = placeInput(page, label);
  await input.fill(text);
  await page
    .getByRole("button", {
      name: `Buscar direcciones para ${label.toLowerCase()}`,
    })
    .click();
  await placeSuggestions(page, label)
    .getByRole("option", { name: /dirección del servicio externo/ })
    .first()
    .click();
  await expect(
    page.getByRole("button", {
      name: `Cambiar ${label.toLowerCase()}`,
      exact: true,
    }),
  ).toBeVisible();
}

export interface VehicleInput {
  fuel?: string;
  tank?: string;
  consumption?: string;
  reserve?: string;
  percent?: string;
}

/**
 * Nivel al salir: es una condición del viaje y se cambia en el buscador, no
 * en el perfil del vehículo.
 */
export async function setDepartureLevel(page: Page, percent: string) {
  const edit = page.getByRole("button", { name: /Editar el viaje/ });
  if (await edit.isVisible()) await edit.click();
  const range = page.locator("#route-departure-level");
  await range.fill(percent);
  await expect(range).toHaveValue(percent);
}

/**
 * Abre el diálogo del vehículo, cambia los campos indicados del perfil
 * elegido y guarda; el nivel al salir se ajusta después en el buscador.
 */
export async function setVehicle(page: Page, input: VehicleInput) {
  const edit = page.getByRole("button", { name: /Editar el viaje/ });
  if (await edit.isVisible()) await edit.click();
  await page.getByRole("button", { name: /Vehículo/ }).click();
  const dialog = page.getByRole("dialog", { name: "Tu vehículo" });
  if (input.fuel)
    await dialog.getByLabel("Combustible").selectOption(input.fuel);
  if (input.tank) await dialog.getByLabel(/^Depósito/).fill(input.tank);
  if (input.consumption)
    await dialog.getByLabel(/Consumo medio/).fill(input.consumption);
  if (input.reserve)
    await dialog.getByLabel(/Reserva mínima/).fill(input.reserve);
  await dialog.getByRole("button", { name: "Guardar vehículo" }).click();
  await expect(dialog).toBeHidden();
  // La aplicación devuelve el foco al botón del vehículo en el siguiente
  // fotograma; escribir antes en otro campo haría que lo perdiera.
  await expect(page.getByRole("button", { name: /Vehículo/ })).toBeFocused();
  if (input.percent) await setDepartureLevel(page, input.percent);
}

/** Calcula el viaje entre dos lugares y espera al resumen o a un aviso. */
export async function planTrip(
  page: Page,
  from: string,
  to: string,
  { expectPlan = true }: { expectPlan?: boolean } = {},
) {
  await choosePlace(page, "Salida", from);
  await choosePlace(page, "Destino", to);
  await page.getByRole("button", { name: "Calcular" }).click();
  if (expectPlan) {
    await expect(page.locator("[data-trip-headline]")).toBeVisible();
  }
}

/** Madrid → Barcelona con el vehículo por defecto (sale al 50 %: una parada). */
export async function planMadridBarcelona(page: Page) {
  await planTrip(page, "Madrid", "Barcelona");
}

/** Vehículo de depósito pequeño: Madrid → Barcelona exige varias paradas. */
export const SMALL_TANK: VehicleInput = {
  tank: "30",
  consumption: "8",
  reserve: "4",
  percent: "40",
};

/**
 * Caja de un elemento cuando deja de moverse: dos medidas iguales separadas
 * 120 ms. Tras calcular, el buscador se recoge y la hoja se reposiciona con
 * una transición; un gesto medido antes caería fuera de ella.
 */
export async function stableBox(locator: Locator) {
  let previous = await locator.boundingBox();
  await expect
    .poll(
      async () => {
        await locator.page().waitForTimeout(120);
        const current = await locator.boundingBox();
        const same =
          previous !== null &&
          current !== null &&
          Math.abs(previous.y - current.y) < 0.5 &&
          Math.abs(previous.height - current.height) < 0.5;
        previous = current;
        return same;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  return previous!;
}
