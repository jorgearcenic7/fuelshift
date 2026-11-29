import { test as base } from "@playwright/test";

export { expect, type Page } from "@playwright/test";

/**
 * Todas las pruebas E2E parten de aquí: cualquier petición al Worker real o
 * a Geoapify se aborta en cada página, también en las que no simulan el
 * servicio de rutas. Es una segunda barrera además del build de pruebas.
 */
export const test = base.extend<{ blockRealRouting: void }>({
  blockRealRouting: [
    async ({ context }, use) => {
      await context.route(/workers\.dev|geoapify\.com/, (route) =>
        route.abort(),
      );
      await use();
    },
    { auto: true },
  ],
});
