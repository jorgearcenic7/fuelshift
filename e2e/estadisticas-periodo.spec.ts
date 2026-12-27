import { expect, test } from "./fixtures";

const fuel = { mean: 1.5, min: 1.2, max: 2, count: 9_000, excluded: 100 };
const history = {
  schema_version: "1.0.0",
  source: null,
  discarded: 0,
  entries: Array.from({ length: 40 }, (_, index) => {
    const date = new Date(Date.UTC(2026, 10, 1 + index))
      .toISOString()
      .slice(0, 10);
    const day = { ...fuel, mean: 1.5 + index / 1_000 };
    return {
      date,
      retrieved_at: `${date}T14:00:00Z`,
      station_count: 11_000,
      fuels: { gasoline_95_e5: day, gasoline_98_e5: day, diesel_a: day },
    };
  }),
};

test("cambiar de periodo tras tocar la gráfica conserva la página", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/data/historico/nacional.json", (route) =>
    route.fulfill({ json: history }),
  );
  await page.goto("/estadisticas/");
  const section = page.locator('section[aria-labelledby="history-title"]');
  const chart = section.locator('svg[role="img"]');
  await expect(chart).toBeVisible();

  // Solo el evento, sin foco: en iOS tocar otro control no borra la selección.
  await chart.evaluate((svg) => {
    const box = svg.getBoundingClientRect();
    svg.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        pointerType: "touch",
        clientX: box.right - 15,
        clientY: box.top + 90,
      }),
    );
  });
  await expect(section.locator('p[aria-live="polite"]')).not.toBeEmpty();
  await section
    .locator('input[name="history-period"][value="7"]')
    .evaluate((input: HTMLInputElement) => input.click());

  await expect(chart).toHaveAttribute("aria-label", /: 7 observaciones/);
  await expect(section.locator('p[aria-live="polite"]')).toBeEmpty();
  expect(errors).toEqual([]);
});
