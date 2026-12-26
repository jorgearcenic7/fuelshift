import { expect, test, type Page } from "./fixtures";

import {
  mockCharging,
  SHARED_POINT,
  type ChargingScenario,
} from "./charging-mock";
import { isMobileProject, waitForMapApp } from "./helpers";
import { mockRouting } from "./routing-mock";

// Mapa energético: gasolineras (datos MITECO del build) y puntos de recarga
// simulados. Ninguna prueba descarga el catálogo RIPREE real ni llama a
// servicios externos.

const fuelToggle = (page: Page) =>
  page.getByRole("button", { name: /^Gasolineras/ });
const chargingToggle = (page: Page) =>
  page.getByRole("button", { name: /^Cargadores/ });
const chargingRows = (page: Page) => page.locator("[data-charging-row]");

async function openMap(
  page: Page,
  mobile: boolean,
  scenario: ChargingScenario = "ok",
) {
  const charging = await mockCharging(page, scenario);
  const routing = await mockRouting(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await waitForMapApp(page);
  await expect(page.locator("[data-station-row]").first()).toBeAttached({
    timeout: 45_000,
  });
  if (mobile) await page.locator("[data-sheet-toggle]").click();
  return { charging, routing };
}

async function openFilters(page: Page) {
  const toggle = page.getByRole("button", { name: /^Filtros/ });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") {
    await toggle.click();
  }
}

async function showChargingList(page: Page) {
  // Selector CSS directo: con miles de nodos y WebGL por software, resolver el
  // rol y el nombre accesible tarda hasta 2 s por intento. La entrada es
  // sr-only y, en móvil, la hoja puede estar aún moviéndose: si el clic cae
  // fuera, se reintenta hasta que la pestaña queda marcada.
  const tab = page.locator('input[name="results-tab"][value="charging"]');
  if (!(await tab.count())) return;
  await expect(async () => {
    await tab.check({ force: true, timeout: 5_000 });
  }).toPass({ timeout: 30_000 });
}

test.describe("mapa energético", () => {
  test("abre con los dos tipos y solo descarga el índice de recarga", async ({
    page,
  }, testInfo) => {
    const { charging } = await openMap(
      page,
      isMobileProject(testInfo.project.name),
    );
    await expect(
      page.getByText("4 emplazamientos de recarga en España"),
    ).toBeVisible();
    await expect(fuelToggle(page)).toHaveAttribute("aria-pressed", "true");
    await expect(chargingToggle(page)).toHaveAttribute("aria-pressed", "true");
    await expect(chargingToggle(page)).toHaveAccessibleName(
      /^Cargadores\s*, 4$/,
    );
    await expect(
      chargingToggle(page).locator(".type-toggle-count"),
    ).toHaveAttribute("aria-hidden", "true");
    // El ranking y el mapa de calor de carburantes siguen ahí.
    await expect(
      page.getByRole("heading", { name: "Ranking por precio" }),
    ).toBeVisible();
    await showChargingList(page);
    await expect(chargingRows(page)).toHaveCount(4);
    expect(charging).toEqual({ index: 1, provinces: [] });
  });

  test("los filtros de recarga exigen el mismo conector y no ocultan gasolineras", async ({
    page,
  }, testInfo) => {
    await openMap(page, isMobileProject(testInfo.project.name));
    await expect(
      page.getByText("4 emplazamientos de recarga en España"),
    ).toBeVisible();
    // El recuento de gasolineras aparece al terminar la carga provincial.
    await expect(page.getByText(/gasolineras en España/)).toBeVisible({
      timeout: 45_000,
    });
    const fuelCount = (await fuelToggle(page).textContent()) ?? "";
    await openFilters(page);

    // Tipo 2 existe (22 kW) y 50 kW existe (CCS2), pero no en el mismo conector.
    await page
      .getByLabel("Conector", { exact: true })
      .selectOption("IEC_62196_T2");
    await page.getByLabel("Potencia mínima").selectOption("50");
    await showChargingList(page);
    await expect(chargingRows(page)).toHaveCount(0);
    await expect(
      page.getByText("No hay puntos de recarga que cumplan estos filtros."),
    ).toBeVisible();

    await page
      .getByLabel("Conector", { exact: true })
      .selectOption("IEC_62196_T2_COMBO");
    await expect(chargingRows(page)).toHaveCount(3);
    await page.getByRole("button", { name: "AC", exact: true }).click();
    await expect(chargingRows(page)).toHaveCount(0);

    // Las gasolineras no cambian con los filtros de recarga.
    await expect(fuelToggle(page)).toHaveText(fuelCount);
    await expect(fuelToggle(page)).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    await expect(chargingRows(page)).toHaveCount(4);
  });

  test("la ficha eléctrica se carga bajo demanda y reutiliza la provincia", async ({
    page,
  }, testInfo) => {
    const { charging } = await openMap(
      page,
      isMobileProject(testInfo.project.name),
    );
    await showChargingList(page);
    await chargingRows(page).filter({ hasText: "Retiro Rápida" }).click();

    const detail = page.locator("[data-charging-detail]");
    await expect(
      page.getByRole("heading", { level: 2, name: "Retiro Rápida" }),
    ).toBeFocused();
    await expect(detail).toContainText("ELECTROVÍA");
    await expect(detail).toContainText("Lunes: 08:00–22:00");
    await expect(detail).toContainText("CHAdeMO 50 kW");
    // Ni precio ni disponibilidad inventados.
    await expect(detail).toContainText("PrecioNo informado");
    await expect(detail).toContainText("DisponibilidadNo informada");
    await expect(detail).toContainText("Fuente: registro RIPREE");
    await expect(detail).toContainText("20/11/2026 10:30");
    // «Cómo llegar» abre Google Maps; debajo, Waze, Apple Maps y OSM.
    await expect(
      detail.getByRole("link", { name: /Cómo llegar con Google Maps/ }),
    ).toHaveAttribute("href", /google\.com\/maps\/dir/);
    const others = detail.getByRole("navigation", {
      name: "Abrir en otra aplicación",
    });
    await expect(others.getByRole("link", { name: /Waze/ })).toHaveAttribute(
      "href",
      /waze\.com\/ul\?ll=/,
    );
    await expect(
      others.getByRole("link", { name: /Apple Maps/ }),
    ).toHaveAttribute("href", /maps\.apple\.com\/\?daddr=/);
    await expect(
      others.getByRole("link", { name: /OpenStreetMap/ }),
    ).toHaveAttribute("href", /openstreetmap\.org\/directions/);
    expect(charging.provinces).toEqual(["28"]);

    // Volver deja el foco en la fila de origen.
    await page
      .getByRole("region", { name: "Ficha del punto de recarga" })
      .getByRole("button", { name: "Volver a la lista" })
      .click();
    await expect(
      chargingRows(page).filter({ hasText: "Retiro Rápida" }),
    ).toBeFocused();

    // Misma provincia: sin otra descarga. Otra provincia: una más.
    await chargingRows(page).filter({ hasText: "Recarga Sol Sur" }).click();
    await expect(detail).toContainText("ELECTROVÍA");
    await page
      .getByRole("region", { name: "Ficha del punto de recarga" })
      .getByRole("button", { name: "Volver a la lista" })
      .click();
    await chargingRows(page).filter({ hasText: "Toledo Plaza" }).click();
    await expect(detail).toContainText("Abierto 24 horas");
    expect(charging.provinces).toEqual(["28", "45"]);
  });

  test("dos instalaciones en el mismo punto se eligen de una lista", async ({
    page,
  }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    await openMap(page, mobile);
    await expect(
      page.getByText("4 emplazamientos de recarga en España"),
    ).toBeVisible();
    // Sin gasolineras, para que solo queden los dos cargadores de Sol.
    await fuelToggle(page).click();
    if (mobile) await page.locator("[data-sheet-toggle]").click();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as { __fuelshiftMap?: { loaded: () => boolean } }
            ).__fuelshiftMap?.loaded() === true,
        ),
      )
      .toBe(true);
    const point = await page.evaluate(({ latitude, longitude }) => {
      const map = (
        window as unknown as {
          __fuelshiftMap: {
            jumpTo: (o: unknown) => void;
            project: (c: [number, number]) => { x: number; y: number };
            getContainer: () => HTMLElement;
          };
        }
      ).__fuelshiftMap;
      map.jumpTo({ center: [longitude, latitude], zoom: 17 });
      const rect = map.getContainer().getBoundingClientRect();
      const projected = map.project([longitude, latitude]);
      return { x: rect.left + projected.x, y: rect.top + projected.y };
    }, SHARED_POINT);
    // Espera a que la capa de recarga pinte los puntos.
    await expect
      .poll(() =>
        page.evaluate(({ x, y }) => {
          const map = (
            window as unknown as {
              __fuelshiftMap: {
                getContainer: () => HTMLElement;
                queryRenderedFeatures: (
                  p: [number, number],
                  o: unknown,
                ) => unknown[];
              };
            }
          ).__fuelshiftMap;
          const rect = map.getContainer().getBoundingClientRect();
          return map.queryRenderedFeatures([x - rect.left, y - rect.top], {
            layers: ["charging-points"],
          }).length;
        }, point),
      )
      .toBeGreaterThanOrEqual(2);
    await page.mouse.click(point.x, point.y);

    await expect(
      page.getByRole("heading", { name: "2 instalaciones en este punto" }),
    ).toBeFocused();
    const items = page.locator("[data-overlap-item]");
    await expect(items).toHaveCount(2);
    await expect(items.first()).toContainText(/Recarga Sol (Norte|Sur)/);
    await items.filter({ hasText: "Recarga Sol Norte" }).click();
    await expect(
      page.getByRole("heading", { level: 2, name: "Recarga Sol Norte" }),
    ).toBeVisible();
  });

  test("sin datos de recarga publicados, el mapa sigue con las gasolineras", async ({
    page,
  }, testInfo) => {
    await openMap(
      page,
      isMobileProject(testInfo.project.name),
      "index-missing",
    );
    await expect(
      page.getByText("Emplazamientos de recarga: datos aún no publicados"),
    ).toBeVisible();
    await expect(chargingToggle(page)).toBeDisabled();
    await expect(page.locator("[data-station-row]").first()).toBeVisible();
    await expect(page.getByRole("radio", { name: "Cargadores" })).toHaveCount(
      0,
    );
  });

  test("un fallo de los carburantes no tapa los cargadores", async ({
    page,
  }, testInfo) => {
    await mockCharging(page);
    await mockRouting(page);
    await page.route("**/data/miteco/manifest.json", (route) =>
      route.fulfill({ status: 500, body: "" }),
    );
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await waitForMapApp(page);
    await expect(
      page.getByRole("alert").filter({
        hasText: "Precios de carburantes no disponibles",
      }),
    ).toBeVisible({ timeout: 45_000 });
    await expect(
      page.getByText("No hay datos oficiales disponibles"),
    ).toHaveCount(0);
    if (isMobileProject(testInfo.project.name)) {
      await page.locator("[data-sheet-toggle]").click();
    }
    await expect(
      page.getByText("4 emplazamientos de recarga en España"),
    ).toBeVisible();
    await showChargingList(page);
    await chargingRows(page).filter({ hasText: "Retiro Rápida" }).click();
    await expect(page.locator("[data-charging-detail]")).toContainText(
      "Lunes: 08:00–22:00",
    );
  });

  test("un fallo del índice de recarga no afecta a las gasolineras", async ({
    page,
  }, testInfo) => {
    await openMap(page, isMobileProject(testInfo.project.name), "index-error");
    await expect(
      page.getByText("Emplazamientos de recarga no disponibles"),
    ).toBeVisible();
    await expect(page.locator("[data-station-row]").first()).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Ranking por precio" }),
    ).toBeVisible();
  });

  test("un fallo del detalle se avisa y se puede reintentar", async ({
    page,
  }, testInfo) => {
    const { charging } = await openMap(
      page,
      isMobileProject(testInfo.project.name),
      "province-error",
    );
    await showChargingList(page);
    await chargingRows(page).filter({ hasText: "Retiro Rápida" }).click();
    const alert = page
      .locator("[data-charging-detail]")
      .getByRole("alert")
      .filter({ hasText: "No se pudo cargar el detalle" });
    await expect(alert).toBeVisible();
    // Lo esencial del índice sigue visible.
    await expect(page.locator("[data-charging-detail]")).toContainText("50 kW");
    await alert.getByRole("button", { name: "Reintentar" }).click();
    await expect.poll(() => charging.provinces.length).toBe(2);
  });

  test("un detalle de una publicación nueva recarga el índice y no mezcla versiones", async ({
    page,
  }, testInfo) => {
    const { charging } = await openMap(
      page,
      isMobileProject(testInfo.project.name),
      "newer-province",
    );
    await showChargingList(page);
    await chargingRows(page).filter({ hasText: "Retiro Rápida" }).click();
    await expect(page.locator("[data-charging-detail]")).toContainText(
      "Lunes: 08:00–22:00",
    );
    expect(charging.index).toBe(2);
    // Una petición con el índice viejo y otra con el nuevo; ninguna repetida
    // mientras llega el índice, ni un aviso de error que luego se corrige.
    expect(charging.provinces).toEqual(["28", "28"]);
    await expect(
      page.locator("[data-charging-detail]").getByRole("alert"),
    ).toHaveCount(0);
  });

  test("editar el buscador descarta una búsqueda de direcciones pendiente", async ({
    page,
  }, testInfo) => {
    await mockCharging(page);
    const routing = await mockRouting(page, { delayMs: 1_500 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await waitForMapApp(page);
    await expect(page.locator("[data-station-row]").first()).toBeAttached({
      timeout: 45_000,
    });
    if (isMobileProject(testInfo.project.name)) {
      await page.locator("[data-sheet-toggle]").click();
    }
    const search = page.getByRole("searchbox", {
      name: "Estación, operador, dirección o municipio",
    });
    await search.fill("Madrid");
    await search.press("Enter");
    await expect(page.getByText("Buscando direcciones…")).toBeVisible();
    // El usuario sigue escribiendo antes de que llegue la respuesta.
    await search.fill("Madrid centro");
    await expect.poll(() => routing.autocomplete).toBe(1);
    // Pasado el retardo, la respuesta antigua no aparece.
    await page.waitForTimeout(2_500);
    await expect(
      page.getByRole("list", { name: "Direcciones del servicio externo" }),
    ).toHaveCount(0);
    await expect(page.getByText("Buscando direcciones…")).toHaveCount(0);
    await expect(search).toHaveValue("Madrid centro");
  });

  test("la búsqueda común filtra al momento y solo geocodifica con Intro", async ({
    page,
  }, testInfo) => {
    const { routing } = await openMap(
      page,
      isMobileProject(testInfo.project.name),
    );
    await expect(
      page.getByText("4 emplazamientos de recarga en España"),
    ).toBeVisible();
    const search = page.getByRole("searchbox", {
      name: "Estación, operador, dirección o municipio",
    });
    await search.fill("electrovia");
    await showChargingList(page);
    await expect(chargingRows(page)).toHaveCount(2);
    expect(routing.autocomplete).toBe(0);

    await search.fill("Madrid");
    await search.press("Enter");
    const places = page.getByRole("list", {
      name: "Direcciones del servicio externo",
    });
    await expect(places).toBeVisible();
    expect(routing.autocomplete).toBe(1);
    await places.getByRole("button").first().click();
    await expect(page.getByText(/Mapa centrado en Madrid/)).toBeVisible();
    await expect(search).toHaveValue("");
  });

  test("el mapa refleja los filtros de recarga (envío por diferencias)", async ({
    page,
  }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    await openMap(page, mobile);
    await expect(
      page.getByText("4 emplazamientos de recarga en España"),
    ).toBeVisible();
    // Toledo Plaza: Tipo 2 a 11 kW y un CCS2 incoherente; ningún CHAdeMO.
    const toledo = { latitude: 39.8628, longitude: -4.0273 };
    const rendered = () =>
      page.evaluate(({ latitude, longitude }) => {
        const map = (
          window as unknown as {
            __fuelshiftMap: {
              jumpTo: (o: unknown) => void;
              queryRenderedFeatures: (o: unknown) => {
                properties: { id: string };
              }[];
            };
          }
        ).__fuelshiftMap;
        map.jumpTo({ center: [longitude, latitude], zoom: 15 });
        return map
          .queryRenderedFeatures({ layers: ["charging-points"] })
          .filter((feature) => feature.properties.id === "c:E2E-TOLEDO").length;
      }, toledo);
    await expect.poll(rendered, { timeout: 20_000 }).toBe(1);
    await openFilters(page);
    await page.getByLabel("Conector", { exact: true }).selectOption("CHADEMO");
    await expect.poll(rendered, { timeout: 20_000 }).toBe(0);
    await page.getByLabel("Conector", { exact: true }).selectOption("");
    await expect.poll(rendered, { timeout: 20_000 }).toBe(1);
  });

  test("una potencia incoherente se muestra declarada y no cuenta para filtrar ni ordenar", async ({
    page,
  }, testInfo) => {
    await openMap(page, isMobileProject(testInfo.project.name));
    await expect(
      page.getByText("4 emplazamientos de recarga en España"),
    ).toBeVisible();
    await showChargingList(page);
    // Toledo declara 400 kW (incoherente) y 11 kW: va al final, por sus 11 kW.
    const toledo = chargingRows(page).filter({ hasText: "Toledo Plaza" });
    await expect(chargingRows(page).last()).toContainText("Toledo Plaza");
    await expect(toledo).toContainText("400 kW");
    await expect(toledo.locator("[data-power-warning]")).toContainText(
      "declarada",
    );
    await expect(toledo).toContainText("CCS2 400 kW (incoherente)");
    await expect(
      chargingRows(page).filter({ hasText: "Recarga Sol Sur" }),
    ).not.toContainText("declarada");

    // «150 kW o más»: solo Sol Sur; Toledo no entra por su cifra dudosa.
    await openFilters(page);
    await page.getByLabel("Potencia mínima").selectOption("150");
    await expect(chargingRows(page)).toHaveCount(1);
    await expect(chargingRows(page).first()).toContainText("Recarga Sol Sur");
    await page.getByLabel("Potencia mínima").selectOption("");

    await toledo.click();
    const detail = page.locator("[data-charging-detail]");
    await expect(detail).toContainText("400 kW");
    await expect(detail).toContainText("máximo declarado");
    await expect(detail.locator("[data-power-warning]").first()).toContainText(
      "Se muestra tal como la publica RIPREE, sin corregir.",
    );
    await expect(
      detail.locator(".charging-evse [data-power-warning]"),
    ).toHaveCount(1);
  });

  test("ocultar un tipo deja el otro intacto", async ({ page }, testInfo) => {
    await openMap(page, isMobileProject(testInfo.project.name));
    await expect(
      page.getByText("4 emplazamientos de recarga en España"),
    ).toBeVisible();
    await fuelToggle(page).click();
    await expect(fuelToggle(page)).toHaveAttribute("aria-pressed", "false");
    await expect(
      page.getByRole("heading", { name: "Ranking por precio" }),
    ).toHaveCount(0);
    await expect(chargingRows(page)).toHaveCount(4);
    await chargingToggle(page).click();
    await expect(
      page.getByText("Activa al menos un tipo de instalación"),
    ).toBeVisible();
    await fuelToggle(page).click();
    await expect(page.locator("[data-station-row]").first()).toBeVisible();
  });
});
