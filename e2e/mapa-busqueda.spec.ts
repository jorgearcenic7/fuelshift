import { expect, test, type Page } from "./fixtures";

import { mockCharging } from "./charging-mock";
import { isMobileProject, waitForMapApp } from "./helpers";
import { mockRouting } from "./routing-mock";

// Bloque 2: búsqueda normalizada, sugerencias locales, filtros activos,
// contadores, ranking, favoritos locales y enlaces para compartir. Gasolineras
// del build (MITECO) y cargadores simulados; ninguna llamada externa real.

test.use({ syntheticMap: true });

/** Gasolinera real del conjunto publicado (Aldea del Fresno, Madrid). */
const STATION_ID = "520";
/** Datos de su provincia, para simular un fallo de carga parcial. */
const MADRID_PROVINCE = "**/data/miteco/provinces/28.json";

const search = (page: Page) =>
  page.getByRole("searchbox", {
    name: "Estación, operador, dirección o municipio",
  });
const stationRows = (page: Page) => page.locator("[data-station-row]");
const resultsCount = (page: Page) =>
  page.locator("#results-title").locator("xpath=..").locator("span.num");

async function openMap(page: Page, mobile: boolean, path = "/") {
  await mockCharging(page);
  const routing = await mockRouting(page);
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await waitForMapApp(page);
  await expect(stationRows(page).first()).toBeAttached({ timeout: 45_000 });
  if (mobile) await page.locator("[data-sheet-toggle]").click();
  return { routing };
}

async function favoritesTab(page: Page) {
  const tab = page.locator('input[name="results-tab"][value="favorites"]');
  await expect(async () => {
    await tab.check({ force: true, timeout: 5_000 });
  }).toPass({ timeout: 30_000 });
}

test.describe("búsqueda y filtros", () => {
  test("normaliza tildes, mayúsculas y espacios y muestra filtrados de total", async ({
    page,
  }, testInfo) => {
    const { routing } = await openMap(
      page,
      isMobileProject(testInfo.project.name),
    );
    const total = await resultsCount(page).innerText();
    expect(total).toMatch(/^\d[\d.]*/);

    await search(page).fill("  ALDEA   del fresno ");
    await expect(stationRows(page).first()).toBeVisible();
    const normalized = await stationRows(page).count();
    await search(page).fill("aldea del fresno");
    await expect(stationRows(page)).toHaveCount(normalized);
    // «N de total» con los filtros activos.
    await expect(resultsCount(page)).toContainText(" de ");

    // El filtro activo se ve y se quita con su propio botón.
    const chip = page.getByRole("button", {
      name: /Texto: «aldea del fresno»: quitar este filtro/,
    });
    await expect(chip).toBeVisible();
    await chip.click();
    await expect(search(page)).toHaveValue("");
    await expect(resultsCount(page)).not.toContainText(" de ");
    await expect(
      page.getByRole("button", { name: "Limpiar filtros" }),
    ).toBeDisabled();
    // Filtrar no consulta el servicio externo de direcciones.
    expect(routing.autocomplete).toBe(0);
  });

  test("las sugerencias locales se distinguen de las direcciones y no gastan cuota", async ({
    page,
  }, testInfo) => {
    const { routing } = await openMap(
      page,
      isMobileProject(testInfo.project.name),
    );
    await search(page).fill("toled");
    const local = page.getByRole("list", {
      name: "Coincidencias en los datos de FuelShift",
    });
    await expect(local).toBeVisible();
    await local
      .getByRole("button", { name: /^Toledo.*Provincia/ })
      .first()
      .click();
    await expect(
      page.getByText("Mapa centrado en Toledo (provincia)."),
    ).toBeVisible();
    await expect(search(page)).toHaveValue("");
    expect(routing.autocomplete).toBe(0);

    // Una marca pasa a ser un filtro de marca visible.
    await search(page).fill("repsol");
    await local
      .getByRole("button", { name: /^REPSOL/ })
      .first()
      .click();
    await expect(
      page.getByRole("button", { name: /Marca: REPSOL: quitar este filtro/ }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /^Filtros/ })).toContainText(
      "1",
    );
    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    await expect(
      page.getByRole("button", { name: /Marca: REPSOL/ }),
    ).toHaveCount(0);

    // Intro sí consulta el servicio externo, en una lista aparte.
    await search(page).fill("Madrid");
    await search(page).press("Enter");
    await expect(
      page.getByRole("list", { name: "Direcciones del servicio externo" }),
    ).toBeVisible();
    expect(routing.autocomplete).toBe(1);
  });

  test("el ranking ordena por precio, indica su ámbito y abre la estación", async ({
    page,
  }, testInfo) => {
    await openMap(page, isMobileProject(testInfo.project.name));
    const ranking = page.getByRole("list", { name: "Estaciones más baratas" });
    // Se pulsa la etiqueta visible: el radio es `sr-only` y, en la hoja móvil,
    // forzar el clic en sus coordenadas puede caer fuera del panel.
    const allScope = page.locator('input[name="ranking-scope"][value="all"]');
    await page.locator("label", { has: allScope }).click();
    await expect(allScope).toBeChecked();
    await expect(ranking.getByRole("button")).toHaveCount(5);
    await expect(page.getByText(/estaciones en toda España\./)).toBeVisible();
    // Fecha de los precios: el conjunto del build es antiguo y se dice.
    await expect(
      page.getByText(/Precios comunicados a MITECO hasta el/),
    ).toBeVisible();
    const prices = await ranking
      .locator("span.num.text-positive")
      .allInnerTexts();
    const values = prices.map((text) =>
      Number(text.replace(/[^\d,]/g, "").replace(",", ".")),
    );
    expect(values.every((value) => value > 0)).toBe(true);
    expect([...values].sort((a, b) => a - b)).toEqual(values);

    await ranking.getByRole("button").first().click();
    await expect(page.locator("#station-detail-title")).toBeFocused();
  });

  test("el mapa de calor sigue funcionando con filtros activos", async ({
    page,
  }, testInfo) => {
    await openMap(page, isMobileProject(testInfo.project.name));
    await search(page).fill("madrid");
    await page.locator('input[name="map-view"][value="heat"]').check({
      force: true,
    });
    await expect(page.getByText(/Mapa de calor|calor/i).first()).toBeVisible();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.waitForTimeout(1_000);
    expect(errors).toEqual([]);
  });
});

test.describe("favoritos locales", () => {
  test("se guardan, persisten, se quitan y toleran datos inválidos", async ({
    page,
  }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    await openMap(page, mobile, `/?gasolinera=${STATION_ID}`);
    await expect(page.locator("#station-detail-title")).toBeVisible();
    await page.getByRole("button", { name: "Guardar en favoritos" }).click();
    await expect(
      page.getByRole("button", { name: "Quitar de favoritos" }),
    ).toHaveAttribute("aria-pressed", "true");
    const stored = await page.evaluate(() =>
      localStorage.getItem("fuelshift.favoritos"),
    );
    // Solo identificadores: ni coordenadas, ni búsquedas, ni fechas.
    expect(JSON.parse(stored ?? "{}")).toEqual({ v: 1, ids: [STATION_ID] });

    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForMapApp(page);
    await expect(stationRows(page).first()).toBeAttached({ timeout: 45_000 });
    if (mobile) await page.locator("[data-sheet-toggle]").click();
    await favoritesTab(page);
    const favorite = page.locator(`[data-favorite-row="${STATION_ID}"]`);
    await expect(favorite).toBeVisible();
    await favorite.click();
    await expect(page.locator("#station-detail-title")).toBeFocused();
    await page.getByRole("button", { name: "Quitar de favoritos" }).click();
    expect(
      await page.evaluate(() => localStorage.getItem("fuelshift.favoritos")),
    ).toBe(JSON.stringify({ v: 1, ids: [] }));

    // Una instalación que ya no existe se marca y se puede quitar; basura
    // en el almacenamiento no rompe la página.
    await page.evaluate(() =>
      localStorage.setItem(
        "fuelshift.favoritos",
        JSON.stringify({ v: 1, ids: ["9999999999", 42, "<script>"] }),
      ),
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForMapApp(page);
    await expect(stationRows(page).first()).toBeAttached({ timeout: 45_000 });
    if (mobile) await page.locator("[data-sheet-toggle]").click();
    await favoritesTab(page);
    await expect(
      page.getByText("Esta gasolinera ya no aparece en los datos publicados."),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Quitar de favoritos", exact: true })
      .click();
    await expect(page.getByText("Aún no tienes favoritos.")).toBeVisible();

    await page.evaluate(() =>
      localStorage.setItem("fuelshift.favoritos", "{roto"),
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForMapApp(page);
    await expect(stationRows(page).first()).toBeAttached({ timeout: 45_000 });
    if (mobile) await page.locator("[data-sheet-toggle]").click();
    await favoritesTab(page);
    await expect(page.getByText("Aún no tienes favoritos.")).toBeVisible();
  });
});

test.describe("favoritos con datos incompletos", () => {
  test("con una provincia sin cargar no se da por desaparecido", async ({
    page,
  }, testInfo) => {
    // Regresión: un fallo provincial mostraba «ya no aparece» y «Quitar».
    await page.addInitScript(() =>
      localStorage.setItem(
        "fuelshift.favoritos",
        JSON.stringify({ v: 1, ids: ["520"] }),
      ),
    );
    await page.route(MADRID_PROVINCE, (route) =>
      route.fulfill({ status: 500, body: "" }),
    );
    await openMap(page, isMobileProject(testInfo.project.name));
    await favoritesTab(page);
    await expect(
      page.getByText(
        "No se pudo comprobar: algunas provincias no han cargado.",
        {
          exact: false,
        },
      ),
    ).toBeVisible();
    await expect(page.getByText("ya no aparece")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Quitar de favoritos" }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(() => localStorage.getItem("fuelshift.favoritos")),
    ).toBe('{"v":1,"ids":["520"]}');
  });
});

test.describe("enlaces para compartir", () => {
  test("un enlace válido localiza la gasolinera y el parámetro desaparece", async ({
    page,
  }, testInfo) => {
    await openMap(
      page,
      isMobileProject(testInfo.project.name),
      `/?gasolinera=${STATION_ID}`,
    );
    await expect(page.locator("#station-detail-title")).toBeVisible();
    await expect(page.locator("#station-detail-title")).toContainText("GALP");
    await expect.poll(() => new URL(page.url()).search).toBe("");
  });

  test("abre un cargador compartido", async ({ page }, testInfo) => {
    await openMap(
      page,
      isMobileProject(testInfo.project.name),
      "/?cargador=E2E-SOL-A",
    );
    await expect(page.locator("[data-charging-detail]")).toBeVisible();
    await expect(page.locator("#station-detail-title")).toContainText(
      "Recarga Sol Norte",
    );
  });

  for (const [query, message] of [
    ["?gasolinera=abc", "El enlace compartido no es válido."],
    ["?gasolinera=1&cargador=X", "El enlace compartido no es válido."],
    [
      "?gasolinera=9999999999",
      "La gasolinera del enlace ya no aparece en los datos publicados.",
    ],
    [
      "?cargador=NOEXISTE",
      "El cargador del enlace ya no aparece en los datos publicados.",
    ],
  ] as const) {
    test(`avisa de un enlace inválido o desaparecido: ${query}`, async ({
      page,
    }, testInfo) => {
      await openMap(page, isMobileProject(testInfo.project.name), `/${query}`);
      await expect(page.getByText(message, { exact: false })).toBeVisible();
      await expect.poll(() => new URL(page.url()).search).toBe("");
      await expect(page.locator("#station-detail-title")).toHaveCount(0);
    });
  }

  test("con la provincia sin cargar conserva el enlace y recargar lo abre", async ({
    page,
  }, testInfo) => {
    // Regresión: un fallo temporal de la provincia retiraba el id de la URL.
    const mobile = isMobileProject(testInfo.project.name);
    await page.route(MADRID_PROVINCE, (route) =>
      route.fulfill({ status: 500, body: "" }),
    );
    await openMap(page, mobile, `/?gasolinera=${STATION_ID}`);
    await expect(
      page.getByText("puede estar en una provincia que no se pudo cargar", {
        exact: false,
      }),
    ).toBeVisible();
    expect(new URL(page.url()).search).toBe(`?gasolinera=${STATION_ID}`);
    await expect(page.locator("#station-detail-title")).toHaveCount(0);

    await page.unroute(MADRID_PROVINCE);
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForMapApp(page);
    await expect(page.locator("#station-detail-title")).toContainText("GALP", {
      timeout: 45_000,
    });
    await expect.poll(() => new URL(page.url()).search).toBe("");
  });

  test("compartir usa Web Share o copia solo el enlace de la instalación", async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      const shared: unknown[] = [];
      (window as unknown as { __shared: unknown[] }).__shared = shared;
      Object.defineProperty(navigator, "share", {
        configurable: true,
        value: async (data: unknown) => {
          shared.push(data);
        },
      });
    });
    await openMap(
      page,
      isMobileProject(testInfo.project.name),
      `/?gasolinera=${STATION_ID}`,
    );
    await expect(page.locator("#station-detail-title")).toBeVisible();
    await page.getByRole("button", { name: "Compartir" }).click();
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { __shared: { url: string }[] }).__shared,
        ),
      )
      .toHaveLength(1);
    const [data] = await page.evaluate(
      () => (window as unknown as { __shared: { url: string }[] }).__shared,
    );
    const url = new URL(data.url);
    expect(url.pathname).toBe("/");
    expect(url.search).toBe(`?gasolinera=${STATION_ID}`);
    expect(url.hash).toBe("");
  });
});

test.describe("móvil sin desbordamientos", () => {
  for (const width of [320, 375, 390]) {
    test(`panel y contadores caben en ${width} px`, async ({
      page,
    }, testInfo) => {
      test.skip(
        !isMobileProject(testInfo.project.name),
        "Solo en los proyectos móviles",
      );
      await page.setViewportSize({ width, height: 720 });
      await openMap(page, true);
      await page.getByRole("button", { name: /^Filtros/ }).click();
      await search(page).fill("madrid");
      const overflow = await page.evaluate(() => {
        const offenders: string[] = [];
        const root = document.documentElement;
        if (root.scrollWidth > root.clientWidth + 1) offenders.push("html");
        for (const element of document.querySelectorAll<HTMLElement>(
          ".type-toggle, .type-toggle *, #filters-title ~ *, .map-filters button",
        )) {
          // Las vistas ocultas del panel esperan desplazadas y recortadas.
          if (element.closest('.panel-view[data-state^="hidden"]')) continue;
          const box = element.getBoundingClientRect();
          if (
            box.width > 0 &&
            (box.right > root.clientWidth + 1 || box.left < -1)
          )
            offenders.push(element.className || element.tagName);
        }
        for (const toggle of document.querySelectorAll<HTMLElement>(
          ".type-toggle",
        )) {
          if (toggle.scrollWidth > toggle.clientWidth + 1)
            offenders.push(`desborda: ${toggle.textContent}`);
        }
        return offenders;
      });
      expect(overflow).toEqual([]);
    });
  }
});
