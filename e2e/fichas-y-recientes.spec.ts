import { expect, test, type Page } from "./fixtures";
import { isMobileProject, waitForMapApp } from "./helpers";

test.use({ syntheticMap: true });

const KEY = "fuelshift:lugares:v1";
const stored = (page: Page) =>
  page.evaluate((key) => localStorage.getItem(key), KEY);

async function openMap(page: Page, mobile: boolean) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await waitForMapApp(page);
  if (mobile) await page.locator("[data-sheet-toggle]").click();
}

test("búsquedas recientes: repetir, borrar una y borrar todas", async ({
  page,
}, testInfo) => {
  await page.addInitScript((key) => {
    // Solo la primera carga: así se comprueba que el borrado persiste.
    if (sessionStorage.getItem("sembrado")) return;
    sessionStorage.setItem("sembrado", "1");
    localStorage.setItem(
      key,
      JSON.stringify(["Alicante", "Cuenca", "40.4168, -3.7038"]),
    );
  }, KEY);
  const mobile = isMobileProject(testInfo.project.name);
  await openMap(page, mobile);
  const search = page.getByRole("searchbox", {
    name: /Estación, operador, dirección o municipio/,
  });
  await page.getByText("Búsquedas recientes", { exact: true }).click();
  await expect(page.getByText("40.4168")).toHaveCount(0);

  await page.getByRole("button", { name: "Cuenca", exact: true }).click();
  await expect(search).toHaveValue("Cuenca");
  await search.fill("");

  await page.getByText("Búsquedas recientes", { exact: true }).click();
  await page.getByRole("button", { name: "Eliminar búsqueda Cuenca" }).click();
  expect(await stored(page)).toBe('["Alicante"]');
  await page.getByRole("button", { name: "Borrar historial" }).click();
  expect(await stored(page)).toBeNull();
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForMapApp(page);
  await expect(page.getByText("Búsquedas recientes")).toHaveCount(0);
});

test("la ficha separa las tres fechas y cambia el periodo del histórico", async ({
  page,
}, testInfo) => {
  await openMap(page, isMobileProject(testInfo.project.name));
  const row = page.locator("[data-station-row]").first();
  const id = await row.getAttribute("data-station-row");
  // Tres días con un hueco: las provincias publicadas varían según el conjunto.
  await page.route("**/data/historico/estaciones/*.json", (route) =>
    route.fulfill({
      json: {
        schema_version: "1.0.0",
        fuels: ["gasoline_95_e5", "diesel_a", "gasoline_98_e5"],
        dates: ["2026-12-01", "2026-12-20", "2026-12-22"],
        stations: { [id!]: Array(3).fill([1499, 1479, 1489]) },
      },
    }),
  );
  await row.click();
  await expect(
    page.getByText(/Precios del conjunto comunicados a MITECO/),
  ).toBeVisible();
  await expect(page.getByText(/Consulta oficial/)).toBeVisible();
  await expect(page.getByText(/Publicación de FuelShift/)).toBeVisible();
  await expect(
    page.getByText(
      "La fuente no indica cuándo comunicó el precio esta estación.",
    ),
  ).toBeVisible();

  const periods = page.getByRole("group", { name: "Precio de esta estación" });
  for (const days of [7, 14, 21, 28, 90]) {
    const button = periods.getByRole("button", { name: `${days} días` });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    const points = days <= 21 ? 2 : 3;
    await expect(periods).toContainText(`${points} de ${days} días con datos`);
  }
});
