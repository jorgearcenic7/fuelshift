import { CHARGERS, mockCharging } from "./charging-mock";
import { expect, test } from "./fixtures";
import { waitForMapApp } from "./helpers";

// El build de pruebas habilita la lectura DGT, nunca el build de producción.
test.use({ syntheticMap: true });

const date = "2026-12-15T09:00:00Z";
const dgt = {
  schema_version: "1.0.0",
  source: "dgt-datex-ii",
  generation: "abcde000000000000000",
  reported_at: date,
  provinces: { 28: "Madrid" },
  sites: [
    {
      id: CHARGERS[0].id,
      province_id: "28",
      latitude: CHARGERS[0].latitude,
      longitude: CHARGERS[0].longitude,
      name: CHARGERS[0].name,
      operator: CHARGERS[0].operator,
      municipality: CHARGERS[0].municipality,
      address: CHARGERS[0].address,
      groups: [
        {
          standard: "IEC_62196_T2",
          power_type: "AC_3_PHASE",
          max_power_kw: 22,
        },
        { standard: "IEC_62196_T2_COMBO", power_type: "DC", max_power_kw: 50 },
      ],
    },
  ],
};

test("comparte el mapa y conserva un enlace ausente al volver a RIPREE", async ({
  page,
}) => {
  const ripree = await mockCharging(page);
  let usingDiscovery = true;
  await page.route("**/data/recarga/index.json", (route) =>
    usingDiscovery ? route.fulfill({ json: dgt }) : route.fallback(),
  );
  await page.goto("/?cargador=E2E-SOL-B", { waitUntil: "domcontentloaded" });
  await waitForMapApp(page);
  await expect(page.locator("[data-charging-discovery]")).toContainText(
    "Recarga en modo reducido (DGT)",
  );
  await expect(
    page.getByText(/No se pudo verificar el cargador del enlace/),
  ).toBeAttached();
  expect(new URL(page.url()).searchParams.get("cargador")).toBe("E2E-SOL-B");
  expect(ripree.provinces).toEqual([]);

  const favorites = '{"v":1,"ids":["c:E2E-SOL-A","c:E2E-SOL-B"]}';
  const preference = '{"version":2,"profiles":[]}';
  await page.evaluate(
    ({ favorites, preference }) => {
      localStorage.setItem("fuelshift.favoritos", favorites);
      localStorage.setItem("fuelshift:planificador:vehiculos", preference);
    },
    { favorites, preference },
  );
  usingDiscovery = false;
  await page.reload({ waitUntil: "domcontentloaded" });
  const detail = page.locator("[data-charging-detail]");
  await expect(detail).toContainText("Recarga Sol Sur");
  await expect(detail).toContainText("Fuente: registro RIPREE");
  await expect(page.locator("[data-charging-discovery]")).toHaveCount(0);
  expect(
    await page.evaluate(() => [
      localStorage.getItem("fuelshift.favoritos"),
      localStorage.getItem("fuelshift:planificador:vehiculos"),
    ]),
  ).toEqual([favorites, preference]);
});

test("la ficha reducida mantiene el ID de emplazamiento sin cargar detalles de otra generación", async ({
  page,
}) => {
  const log = await mockCharging(page);
  await page.route("**/data/recarga/index.json", (route) =>
    route.fulfill({ json: dgt }),
  );
  await page.goto("/?cargador=E2E-SOL-A", { waitUntil: "domcontentloaded" });
  const detail = page.locator("[data-charging-detail]");
  await expect(detail).toContainText("Recarga Sol Norte");
  await expect(detail).toContainText("Horario no confirmado");
  await expect(detail).toContainText("DGT (DATEX II)");
  await expect(detail).toContainText("Tipo 2 22 kW");
  await expect(detail).not.toContainText("× Tipo 2");
  expect(log.provinces).toEqual([]);
});
