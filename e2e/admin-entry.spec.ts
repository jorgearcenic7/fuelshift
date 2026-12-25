import { expect, test } from "./fixtures";

test.use({ syntheticMap: true });

test("la navegación pública solo inicia el acceso privado al elegirlo", async ({
  page,
}) => {
  const destination = "https://admin.e2e.test/acceso";
  const requests: string[] = [];
  await page.route("https://admin.e2e.test/**", async (route) => {
    requests.push(route.request().url());
    await route.fulfill({
      status: 403,
      contentType: "text/plain",
      body: "Acceso denegado.",
    });
  });
  for (const path of ["/", "/rutas/", "/comparador/", "/estadisticas/"]) {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    const entry = page.getByRole("link", { name: "Acceso privado" });
    await expect(entry).toHaveAttribute("href", destination);
    await expect(entry).toBeVisible();
    await expect(page.getByText("Administración", { exact: true })).toHaveCount(
      0,
    );
    await expect(
      page
        .getByRole("navigation", { name: "Navegación principal" })
        .getByRole("link"),
    ).toHaveCount(4);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(await page.evaluate(() => document.documentElement.clientWidth));
  }
  expect(requests).toEqual([]);
  await page.getByRole("link", { name: "Acceso privado" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Acceso denegado.")).toBeVisible();
  expect(requests).toEqual([destination]);
});
