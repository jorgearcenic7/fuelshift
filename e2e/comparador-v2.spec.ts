import { expect, test } from "./fixtures";

test.use({ syntheticMap: true });

test("copia el consumo sin modificar Rutas y conserva el escenario mixto", async ({
  page,
}) => {
  const profileKey = "fuelshift:planificador:vehiculos";
  const saved = JSON.stringify({
    version: 1,
    kind: "combustion",
    electric: null,
    combustion: {
      fuel: "diesel_a",
      tankCapacity: 62,
      consumptionPer100Km: 7.3,
      reserve: 5,
      initialPercent: 30,
      avoidSmallStops: true,
    },
  });
  await page.addInitScript(
    ({ key, value }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, value);
    },
    { key: profileKey, value: saved },
  );
  await page.goto("/comparador/");
  await page.getByRole("button", { name: "Personalizado" }).click();
  await page
    .getByLabel("Vehículo compatible")
    .selectOption({ label: "Mi coche" });
  await page.getByRole("button", { name: "Usar su consumo" }).click();
  await expect(page.getByLabel("Consumo diésel (L/100 km)")).toHaveValue("7.3");
  await page.getByLabel("Modalidad de recarga").selectOption("mixed");
  await expect(
    page.getByText("Revisa los campos marcados", { exact: false }),
  ).toBeVisible();
  await page.getByLabel("Precio en casa (€/kWh)").fill("0.20");
  await page.getByLabel("Precio de recarga pública (€/kWh)").fill("0.60");
  await page.getByLabel("Porcentaje de kWh recargados en casa").fill("75");
  await expect(
    page.getByText("Precio equivalente: 0,3 €/kWh.", { exact: false }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Modalidad de recarga")).toHaveValue("mixed");
  await expect(page.getByLabel("Consumo diésel (L/100 km)")).toHaveValue("7.3");
  expect(
    await page.evaluate((key) => localStorage.getItem(key), profileKey),
  ).toBe(saved);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("el precio de un enlace sigue siendo de esta visita", async ({ page }) => {
  await page.goto("/comparador/?fuel=gasoline_95_e5&price=1.349&station=123");
  await expect(page.getByLabel("Gasolina (€/L)")).toHaveValue("1.349");
  await page.getByLabel("Kilómetros al año (km)").fill("15000");
  await expect(page.getByLabel("Kilómetros al año (km)")).toHaveValue("15000");
  await page.goto("/comparador/");
  await expect(page.getByLabel("Gasolina (€/L)")).not.toHaveValue("1.349");
  await expect(page.getByLabel("Kilómetros al año (km)")).toHaveValue("15000");
});
