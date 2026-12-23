import { defineConfig, devices } from "@playwright/test";

// Pruebas E2E sobre la exportación estática (`npm run build:e2e`), servida en
// local. El servicio de rutas siempre está simulado (e2e/routing-mock.ts).
// Los proyectos cubren Chromium y WebKit en escritorio y móvil; WebKit emula
// el motor de Safari, no un iPhone real (ver docs/rutas-research.md).

const PORT = 4173;
const iPhone = devices["iPhone 13"];
// Chromium sin pantalla necesita WebGL por software para pintar MapLibre.
const chromiumLaunch = {
  args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
};

export default defineConfig({
  testDir: "e2e",
  testIgnore: ["**/admin/**"],
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  // Cada página carga MapLibre con WebGL por software y unos 4 MB de precios:
  // más navegadores en paralelo saturan la CPU y vuelven las pruebas inestables.
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: "es-ES",
    timezoneId: "Europe/Madrid",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium-escritorio",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
        launchOptions: chromiumLaunch,
      },
    },
    {
      name: "webkit-escritorio",
      use: {
        ...devices["Desktop Safari"],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: "chromium-movil",
      use: {
        browserName: "chromium",
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
        userAgent: iPhone.userAgent,
        launchOptions: chromiumLaunch,
      },
    },
    {
      // Zona visible real de Safari en un iPhone 13 con sus barras (390 × 664).
      name: "webkit-movil",
      use: { ...iPhone },
    },
  ],
  webServer: {
    command: `node e2e/static-server.mjs out ${PORT}`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
