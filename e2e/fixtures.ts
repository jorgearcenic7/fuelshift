import { test as base } from "@playwright/test";

export { expect, type Page } from "@playwright/test";

const isLocal = (url: URL) =>
  url.hostname === "127.0.0.1" ||
  url.hostname === "localhost" ||
  url.hostname.endsWith(".e2e.test");

/**
 * Todas las pruebas E2E parten de aquí: cualquier petición al Worker real o
 * a Geoapify se aborta en cada página, también en las que no simulan el
 * servicio de rutas. Es una segunda barrera además del build de pruebas.
 *
 * `syntheticMap` (desactivado por defecto) sustituye además el mapa base por
 * un fondo liso y aborta el resto de la red externa. Lo activan las pruebas
 * del planificador, que no verifican cartografía; las capturas conservan las
 * teselas reales. Solo intercepta hosts externos: los recursos locales no
 * pasan por el manejador.
 */
export const test = base.extend<{
  syntheticMap: boolean;
  blockRealRouting: void;
}>({
  syntheticMap: [false, { option: true }],
  blockRealRouting: [
    async ({ context, syntheticMap }, use) => {
      await context.route(/workers\.dev|geoapify\.com/, (route) =>
        route.abort(),
      );
      if (syntheticMap) {
        await context.route(
          (url) => !isLocal(url),
          (route) => {
            const url = new URL(route.request().url());
            if (
              url.hostname === "tiles.openfreemap.org" &&
              url.pathname === "/styles/positron"
            ) {
              return route.fulfill({
                contentType: "application/json",
                body: JSON.stringify({
                  version: 8,
                  sources: {},
                  layers: [
                    {
                      id: "background",
                      type: "background",
                      paint: { "background-color": "#eef2f6" },
                    },
                  ],
                }),
              });
            }
            return route.abort();
          },
        );
      }
      await use();
    },
    { auto: true },
  ],
});
