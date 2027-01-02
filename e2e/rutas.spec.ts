import { expect, test, type Page } from "./fixtures";

import {
  choosePlace,
  expectDepartureLevel,
  isMobileProject,
  openPlanner,
  placeInput,
  placeSuggestions,
  planMadridBarcelona,
  planTrip,
  setVehicle,
  showVehicleButton,
  SMALL_TANK,
  stableBox,
} from "./helpers";
import type { RoutingScenario } from "./routing-mock";

// El planificador no verifica cartografía: fondo sintético y sin red externa,
// salvo la prueba de atribución, que necesita el estilo real.
test.use({ syntheticMap: true });

// Planificador de varias paradas con el servicio simulado. Cada prueba parte
// de una página nueva: sin vehículo guardado ni contexto del mapa.

const panel = (page: Page) =>
  page.getByRole("region", { name: "Viaje", exact: true });
const headline = (page: Page) => page.locator("[data-trip-headline]");
const stops = (page: Page) => page.locator("[data-trip-stop]");
const confirmButton = (page: Page) =>
  page.getByRole("button", { name: "Confirmar con la ruta real" });

/** En móvil, lleva la hoja a pantalla completa con el teclado. */
async function expandPanel(page: Page, mobile: boolean) {
  if (!mobile) return;
  const handle = page.getByRole("button", { name: /Panel del viaje/ });
  await handle.focus();
  await handle.press("Home");
  await expect(panel(page)).toHaveAttribute("data-snap", "full");
}

/** Abre un desplegable del viaje: nacen cerrados para no saturar el panel. */
async function openSection(page: Page, title: RegExp) {
  await panel(page).locator("summary").filter({ hasText: title }).click();
}

/** Pulsa en el mapa la parada indicada, centrándola antes en el lienzo. */
async function clickStopOnMap(page: Page, stationId: string) {
  await expect(page.locator("[data-map-ready=true]")).toBeAttached();
  const point = await page.evaluate((id) => {
    type Feature = {
      properties: { stationId?: string; kind: string };
      geometry: { coordinates: [number, number] };
    };
    const map = (
      window as unknown as {
        __fuelshiftRouteMap: {
          project: (c: [number, number]) => { x: number; y: number };
          getContainer: () => HTMLElement;
          jumpTo: (o: unknown) => void;
          querySourceFeatures: (source: string) => Feature[];
        };
      }
    ).__fuelshiftRouteMap;
    const feature = map
      .querySourceFeatures("trip")
      .find(
        (item) =>
          item.properties.kind === "stop" && item.properties.stationId === id,
      );
    if (!feature) return null;
    map.jumpTo({ center: feature.geometry.coordinates, zoom: 12 });
    const rect = map.getContainer().getBoundingClientRect();
    const projected = map.project(feature.geometry.coordinates);
    return { x: rect.left + projected.x, y: rect.top + projected.y };
  }, stationId);
  expect(point).not.toBeNull();
  await page.waitForTimeout(300);
  await page.mouse.click(point!.x, point!.y);
}

test.describe("planificador de rutas", () => {
  test("ofrece las cuatro secciones con Rutas activa", async ({ page }) => {
    await page.goto("/rutas/", { waitUntil: "domcontentloaded" });
    const nav = page.locator('nav[aria-label="Navegación principal"]:visible');
    await expect(nav.getByRole("link")).toHaveText([
      "Mapa",
      "Rutas",
      "Comparador",
      "Estadísticas",
    ]);
    await expect(nav.getByRole("link", { name: "Rutas" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(
      page.getByRole("heading", { level: 1, name: /Planificar una ruta/ }),
    ).toBeAttached();
  });

  test("empieza sin resultados ni consultas", async ({ page }, testInfo) => {
    const log = await openPlanner(page);
    // En móvil «Calcular» llega con los dos lugares puestos.
    const submit = page.getByRole("button", { name: "Calcular" });
    if (isMobileProject(testInfo.project.name))
      await expect(submit).toHaveCount(0);
    else await expect(submit).toBeDisabled();
    await expect(panel(page)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Ver todo el recorrido" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Intercambiar salida y destino" }),
    ).toBeDisabled();
    expect(log).toEqual({ route: 0, legs: 0, autocomplete: 0, itinerary: 0 });
  });

  test("en móvil el buscador crece por pasos y deja ver el mapa", async ({
    page,
  }, testInfo) => {
    test.skip(!isMobileProject(testInfo.project.name), "Solo móvil");
    await openPlanner(page);
    const card = page.locator("form.route-search");
    const rest = page.getByRole("button", { name: "¿A dónde vas?" });
    // Tocar el mapa con los campos vacíos vuelve a la línea de reposo.
    await showVehicleButton(page);
    await expect(rest).toBeVisible();
    expect((await card.boundingBox())!.height).toBeLessThan(80);
    await rest.click();
    await expect(placeInput(page, "Salida")).toBeFocused();
    await expect(page.getByRole("button", { name: "Calcular" })).toHaveCount(0);
    await choosePlace(page, "Salida", "Madrid");
    await choosePlace(page, "Destino", "Barcelona");
    await expect(page.getByRole("button", { name: "Calcular" })).toBeVisible();
    const map = (await page.locator(".route-workspace").boundingBox())!;
    expect((await card.boundingBox())!.height).toBeLessThan(map.height / 2);
  });

  test("sugiere municipios locales al escribir sin consultar el servicio", async ({
    page,
  }) => {
    const log = await openPlanner(page);
    const input = placeInput(page, "Salida");
    await input.pressSequentially("Gi", { delay: 40 });
    const list = placeSuggestions(page, "Salida");
    await expect(
      list.getByRole("option", { name: /Gijón, Asturias/ }),
    ).toBeVisible();
    // Un municipio resuelve lo escrito: ni con la pausa se consulta fuera.
    await input.pressSequentially("jón", { delay: 40 });
    await page.waitForTimeout(1200);
    expect(log.autocomplete).toBe(0);
    await expect(page.getByText("Powered by", { exact: false })).toHaveCount(0);

    // Teclado: flechas y Intro eligen la sugerencia activa.
    await input.press("ArrowDown");
    await expect(input).toHaveAttribute("aria-activedescendant", /.+/);
    await input.press("Enter");
    await expect(
      page.getByRole("button", { name: "Cambiar salida", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Gijón, Asturias")).toBeVisible();
    expect(log.autocomplete).toBe(0);

    // Intro sin opción activa elige el municipio que ya responde a lo escrito
    // en vez de gastar una consulta de la cuota compartida.
    const destination = placeInput(page, "Destino");
    await destination.fill("Oviedo");
    await destination.press("Enter");
    await expect(
      page.getByRole("button", { name: "Cambiar destino", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Oviedo, Asturias")).toBeVisible();
    await page.waitForTimeout(1000);
    expect(log.autocomplete).toBe(0);
  });

  test("consulta direcciones tras una pausa, una vez y con caché", async ({
    page,
  }) => {
    const log = await openPlanner(page);
    const input = placeInput(page, "Salida");
    // No es un municipio: al dejar de escribir, una sola consulta.
    await input.pressSequentially("Comunidad de Madrid", { delay: 30 });
    const remote = placeSuggestions(page, "Salida").getByRole("option", {
      name: /dirección del servicio externo/,
    });
    await expect(remote.first()).toBeVisible();
    expect(log.autocomplete).toBe(1);
    await expect(page.getByText("Powered by", { exact: false })).toBeVisible();

    // El mismo texto otra vez (con otras mayúsculas) sale de la caché.
    await input.fill("");
    await input.pressSequentially("comunidad de MADRID", { delay: 30 });
    await expect(remote.first()).toBeVisible();
    await page.waitForTimeout(1000);
    expect(log.autocomplete).toBe(1);

    // Intro con texto nuevo consulta al momento; Escape cierra la lista.
    await input.fill("Aragón, España");
    await input.press("Enter");
    await expect(remote.first()).toContainText("Zaragoza");
    expect(log.autocomplete).toBe(2);
    await input.press("Escape");
    await expect(placeSuggestions(page, "Salida")).toHaveCount(0);
  });

  test("salida y destino comparten el máximo de 8 consultas automáticas", async ({
    page,
  }) => {
    const log = await openPlanner(page);
    // Textos distintos que no son municipios: cada uno, una consulta tras la
    // pausa. Se alternan los campos para comprobar que el límite es común.
    for (let index = 1; index <= 8; index += 1) {
      const field = index % 2 === 1 ? "Salida" : "Destino";
      await placeInput(page, field).fill(`Calle inventada ${index}`);
      await expect.poll(() => log.autocomplete, { timeout: 5000 }).toBe(index);
    }
    // La novena ya no sale sola, ni en el otro campo…
    const input = placeInput(page, "Salida");
    await input.fill("Calle inventada 9");
    await expect(
      page.getByRole("status").filter({
        hasText:
          "Ningún municipio coincide. Pulsa Intro para buscar direcciones.",
      }),
    ).toBeVisible();
    await page.waitForTimeout(1500);
    expect(log.autocomplete).toBe(8);
    // …pero Intro la pide al momento: el límite es solo de las automáticas.
    await input.press("Enter");
    await expect.poll(() => log.autocomplete, { timeout: 5000 }).toBe(9);
  });

  test("descarta respuestas de un texto anterior", async ({ page }) => {
    const log = await openPlanner(page, { delayMs: 1500 });
    const input = placeInput(page, "Salida");
    await input.fill("Comunidad de Madrid");
    // Sale la consulta automática de este texto…
    await expect.poll(() => log.autocomplete, { timeout: 5000 }).toBe(1);
    // …pero llega tarde: entretanto se escribe otra cosa.
    await input.fill("Cataluña, España");
    await input.press("Enter");
    const remote = placeSuggestions(page, "Salida").getByRole("option", {
      name: /dirección del servicio externo/,
    });
    await expect(remote.first()).toContainText("Barcelona", {
      timeout: 10_000,
    });
    await page.waitForTimeout(800);
    await expect(remote).toHaveCount(1);
    await expect(remote.first()).not.toContainText("Madrid");
  });

  test("avisa de la cuota agotada y deja de consultar solo", async ({
    page,
  }) => {
    const log = await openPlanner(page);
    let calls = 0;
    await page.route("**/v1/autocomplete**", (route) => {
      calls += 1;
      return route.fulfill({
        status: 429,
        contentType: "application/json",
        headers: { "Access-Control-Allow-Origin": "*" },
        body: JSON.stringify({ error: "quota", message: "quota" }),
      });
    });
    const input = placeInput(page, "Salida");
    await input.pressSequentially("Calle inventada 1", { delay: 20 });
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: /cuota|límite|diari/i })
        .first(),
    ).toBeVisible();
    expect(calls).toBe(1);
    // Ya no hay consultas automáticas en la visita; los municipios siguen.
    await input.fill("");
    await input.pressSequentially("Otra calle inventada", { delay: 20 });
    await page.waitForTimeout(1200);
    expect(calls).toBe(1);
    await input.fill("Ovied");
    await expect(
      placeSuggestions(page, "Salida").getByRole("option", { name: /Oviedo/ }),
    ).toBeVisible();
    expect(log.autocomplete).toBe(0);
  });

  test("no calcula con la salida y el destino en el mismo punto", async ({
    page,
  }) => {
    await openPlanner(page);
    await choosePlace(page, "Salida", "Madrid");
    await choosePlace(page, "Destino", "Madrid");
    await expect(
      page.getByText("La salida y el destino coinciden."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Calcular" })).toBeDisabled();
  });

  test("intercambia salida y destino", async ({ page }) => {
    await openPlanner(page);
    await choosePlace(page, "Salida", "Madrid");
    await choosePlace(page, "Destino", "Barcelona");
    await page
      .getByRole("button", { name: "Intercambiar salida y destino" })
      .click();
    const places = page.locator(".route-places .place-row");
    await expect(places.first()).toContainText("Barcelona");
    await expect(places.last()).toContainText("Madrid");
  });

  test("una parada: estimado, confirmación con `via` y enlaces de navegación", async ({
    page,
  }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    const log = await openPlanner(page);
    await planMadridBarcelona(page);
    expect(log).toMatchObject({ route: 1, legs: 1, itinerary: 0 });

    await expect(headline(page)).toContainText("Estimado");
    await expect(headline(page)).toContainText("1 repostaje");
    await expect(
      page.getByRole("button", { name: "Ver todo el recorrido" }),
    ).toBeVisible();

    await expandPanel(page, mobile);
    await expect(stops(page)).toHaveCount(1);
    await expect(panel(page)).toContainText("Itinerario");
    await expect(panel(page)).toContainText("Powered by");
    await openSection(page, /Depósito y descansos/);
    await expect(
      panel(page).getByRole("img", { name: /Nivel del depósito/ }),
    ).toBeVisible();

    // Confirmar una parada usa el contrato previo (`via`), no `vias`.
    await confirmButton(page).click();
    await expect(headline(page)).toContainText("Confirmado");
    expect(log).toMatchObject({ route: 2, legs: 1, itinerary: 0 });
    // Ya confirmado: no se ofrece repetir la consulta.
    await expect(confirmButton(page)).toHaveCount(0);

    const google = panel(page).getByRole("link", { name: /Google Maps/ });
    await expect(google).toHaveAttribute("href", /google\.com\/maps\/dir/);
    await expect(google).toHaveAttribute("href", /waypoints=/);
    await expect(google).toHaveAttribute("rel", /noopener/);
    await expect(
      panel(page).getByRole("link", { name: /Waze/ }),
    ).toHaveAttribute("href", /waze\.com\/ul\?ll=/);
    await expect(
      panel(page).getByRole("link", { name: /Apple Maps/ }),
    ).toHaveAttribute("href", /maps\.apple\.com\/\?daddr=/);
    for (const label of ["Ir con Google Maps", "Waze", "Apple Maps"]) {
      const link = panel(page).getByRole("link", {
        name: `${label} (servicio externo, se abre en otra pestaña)`,
        exact: true,
      });
      await expect(link.getByText(label, { exact: true })).toBeVisible();
      await expect(
        link.locator('svg[aria-hidden="true"][focusable="false"]'),
      ).toBeVisible();
    }
  });

  test("varias paradas: estrategias, recálculo local y confirmación con `vias`", async ({
    page,
  }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    const log = await openPlanner(page);
    await setVehicle(page, SMALL_TANK);
    await planMadridBarcelona(page);
    expect(log).toMatchObject({ route: 1, legs: 1, itinerary: 0 });

    await expandPanel(page, mobile);
    await openSection(page, /Otras opciones/);
    // Equilibrada por defecto, entre las tres estrategias.
    const strategies = panel(page).getByRole("radio");
    await expect(strategies).toHaveCount(3);
    await expect(
      panel(page).getByRole("radio", { name: /Equilibrada/ }),
    ).toBeChecked();
    expect(await stops(page).count()).toBeGreaterThan(1);
    // Paradas numeradas en orden cronológico.
    await expect(stops(page).locator(".trip-stop-badge")).toHaveText(
      Array.from({ length: await stops(page).count() }, (_, index) =>
        String(index + 1),
      ),
    );

    // El deslizador y la estrategia se recalculan sin consultas.
    const slider = panel(page).getByRole("slider", {
      name: /Tiempo extra que aceptas/,
    });
    await slider.focus();
    await slider.press("End");
    await expect(slider).toHaveAttribute("aria-valuetext", "60 minutos");
    await panel(page).getByText("Más económica", { exact: true }).click();
    await expect(
      panel(page).getByRole("radio", { name: /Más económica/ }),
    ).toBeChecked();
    expect(log).toMatchObject({ route: 1, legs: 1, itinerary: 0 });

    // Confirmar: una sola ruta con todas las paradas y sus legs reales.
    await confirmButton(page).click();
    await expect(headline(page)).toContainText("Confirmado");
    expect(log).toMatchObject({ route: 2, legs: 1, itinerary: 1 });
    await expect(confirmButton(page)).toHaveCount(0);
  });

  test("el Worker anterior rechaza `vias`: sigue estimado y sin coste", async ({
    page,
  }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    const log = await openPlanner(page, { legacyWorker: true });
    await setVehicle(page, SMALL_TANK);
    await planMadridBarcelona(page);
    await expandPanel(page, mobile);
    await confirmButton(page).click();
    await expect(headline(page)).toContainText("Pendiente de confirmar");
    await expect(panel(page)).toContainText(
      "No se puede confirmar este itinerario",
    );
    expect(log.itinerary).toBe(1);
  });

  test("un fallo al confirmar no presenta la estimación como confirmada", async ({
    page,
  }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    await openPlanner(page, { validationScenario: "unavailable" });
    await setVehicle(page, SMALL_TANK);
    await planMadridBarcelona(page);
    await expandPanel(page, mobile);
    await confirmButton(page).click();
    await expect(headline(page)).toContainText("Pendiente de confirmar");
    await expect(panel(page)).toContainText("Servicio de rutas no disponible");
    await expect(headline(page)).not.toContainText("Confirmado");
  });

  test("mapa e itinerario se sincronizan", async ({ page }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    await openPlanner(page);
    await setVehicle(page, SMALL_TANK);
    await planMadridBarcelona(page);
    const second = await stops(page).nth(1).getAttribute("data-trip-stop");
    if (mobile) {
      const handle = page.getByRole("button", { name: /Panel del viaje/ });
      await handle.focus();
      await handle.press("End");
      await expect(panel(page)).toHaveAttribute("data-snap", "peek");
    } else {
      await page.getByRole("button", { name: "Detalle del viaje" }).click();
    }
    await page.waitForTimeout(600);
    await clickStopOnMap(page, second!);
    if (!mobile)
      await page.getByRole("button", { name: "Detalle del viaje" }).click();
    await expect(
      page.locator(`[data-trip-stop="${second}"] .trip-stop-card`),
    ).toHaveAttribute("aria-pressed", "true");
  });

  test("cambiar consumo y combustible al salir se recalcula sin consultas", async ({
    page,
  }) => {
    const log = await openPlanner(page);
    await planMadridBarcelona(page);
    const before = await headline(page).innerText();
    await setVehicle(page, { consumption: "9", percent: "20" });
    await expect(headline(page)).not.toHaveText(before);
    expect(log).toMatchObject({ route: 1, legs: 1, itinerary: 0 });
  });

  test("pide recalcular si cambia el combustible", async ({ page }) => {
    await openPlanner(page);
    await planMadridBarcelona(page);
    await setVehicle(page, { fuel: "diesel_a" });
    await expect(panel(page)).toContainText("Vuelve a calcular");
    await expect(stops(page)).toHaveCount(0);
  });

  test("valida, guarda y recuerda el vehículo", async ({ page }) => {
    await openPlanner(page);
    const vehicle = await showVehicleButton(page);
    await vehicle.click();
    const dialog = page.getByRole("dialog", { name: "Tu vehículo" });
    await expect(dialog).toBeVisible();
    // El foco empieza en el perfil elegido de la lista.
    await expect(dialog.getByRole("radio", { name: /Mi coche/ })).toBeFocused();

    const consumption = dialog.getByLabel(/Consumo medio/);
    await consumption.fill("99");
    await dialog.getByRole("button", { name: "Guardar vehículo" }).click();
    await expect(consumption).toHaveAttribute("aria-invalid", "true");
    await expect(dialog).toBeVisible();

    await consumption.fill("5,2");
    await dialog.getByLabel("Combustible").selectOption("diesel_a");
    await dialog.getByRole("button", { name: "Guardar vehículo" }).click();
    await expect(dialog).toBeHidden();
    await expect(vehicle).toBeFocused();
    await expect(vehicle).toContainText("Gasóleo A");
    await expect(vehicle).toContainText("5,2 L/100 km");

    await vehicle.click();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(vehicle).toBeFocused();

    await page.reload();
    await expect(page.getByRole("button", { name: /Vehículo/ })).toContainText(
      "Gasóleo A",
    );
  });

  test("migra el vehículo guardado y gestiona varios perfiles", async ({
    page,
  }) => {
    // Registro de la versión anterior (un único vehículo de combustión). Solo
    // se siembra si no hay nada, para que la recarga lea lo ya migrado.
    await page.addInitScript(() => {
      const key = "fuelshift:planificador:vehiculos";
      if (localStorage.getItem(key)) return;
      localStorage.setItem(
        key,
        JSON.stringify({
          version: 1,
          kind: "combustion",
          combustion: {
            fuel: "diesel_a",
            tankCapacity: 62,
            consumptionPer100Km: 7.3,
            reserve: 5,
            initialPercent: 30,
            avoidSmallStops: true,
          },
          electric: null,
        }),
      );
    });
    await openPlanner(page);
    const vehicle = await showVehicleButton(page);
    await expect(vehicle).toContainText("Mi coche");
    await expect(vehicle).toContainText("Gasóleo A · 62 L");
    await expectDepartureLevel(page, "30");

    await vehicle.click();
    const dialog = page.getByRole("dialog", { name: "Tu vehículo" });
    await dialog
      .getByRole("button", { name: "Duplicar perfil Mi coche" })
      .click();
    await expect(
      dialog.getByRole("radio", { name: /Copia de Mi coche/ }),
    ).toBeChecked();
    await dialog.getByLabel("Nombre del perfil").fill("Furgoneta");
    await dialog.getByLabel(/^Depósito/).fill("80");
    await dialog.getByRole("button", { name: "Guardar vehículo" }).click();
    await expect(dialog).toBeHidden();
    await expect(vehicle).toContainText("Furgoneta");
    await expect(vehicle).toContainText("80 L");

    await vehicle.click();
    await expect(dialog.getByRole("radio")).toHaveCount(2);
    await dialog.getByRole("radio", { name: /Mi coche/ }).check();
    await dialog
      .getByRole("button", { name: "Eliminar perfil Mi coche" })
      .click();
    await dialog
      .getByRole("button", { name: "Sí, eliminar «Mi coche»" })
      .click();
    await expect(dialog.getByRole("radio")).toHaveCount(1);
    await expect(
      dialog.getByRole("radio", { name: /Furgoneta/ }),
    ).toBeChecked();
    await dialog.getByRole("button", { name: "Cerrar sin guardar" }).click();
    await expect(dialog).toBeHidden();

    await page.reload();
    await expect(page.getByRole("button", { name: /Vehículo/ })).toContainText(
      "Furgoneta",
    );
    const stored = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("fuelshift:planificador:vehiculos")!),
    );
    expect(stored.version).toBe(2);
    expect(stored.profiles).toHaveLength(1);
    expect(stored.profiles[0]).toMatchObject({
      name: "Furgoneta",
      combustion: { tankCapacity: 80, fuel: "diesel_a" },
    });
  });

  test("retira el itinerario al cambiar el destino y prepara la vuelta", async ({
    page,
  }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    const log = await openPlanner(page);
    await planMadridBarcelona(page);
    await page.getByRole("button", { name: "Planificar la vuelta" }).click();
    await expect(
      page.getByText(/Vuelta preparada como viaje independiente/),
    ).toBeVisible();
    await expect(headline(page)).toHaveCount(0);
    await expect(stops(page)).toHaveCount(0);
    const card = page.getByRole("form", { name: "Salida, destino y vehículo" });
    await expect(card).toContainText("Salida: Barcelona");
    await expect(card).toContainText("Destino: Madrid");
    await expect(
      mobile
        ? page.getByRole("button", { name: "Reserva", exact: true })
        : page.locator("#route-departure-level"),
    ).toBeFocused();
    // La vuelta no se calcula sola: solo con «Calcular».
    expect(log.route).toBe(1);

    await page.getByRole("button", { name: "Calcular" }).click();
    await expect(headline(page)).toBeVisible();
    await page.getByRole("button", { name: /Editar el viaje/ }).click();
    await page
      .getByRole("button", { name: "Cambiar destino", exact: true })
      .click();
    await choosePlace(page, "Destino", "Zaragoza");
    await expect(
      page.getByText(/Has cambiado los datos del viaje/),
    ).toBeVisible();
    await expect(headline(page)).toHaveCount(0);
    expect(log.route).toBe(2);
  });

  const failures: [RoutingScenario, string][] = [
    ["quota", "Cuota diaria agotada"],
    ["rate-limited", "Límite temporal de búsquedas"],
    ["no-route", "Sin ruta por carretera"],
    ["unavailable", "Servicio de rutas no disponible"],
    ["disabled", "Servicio desactivado"],
  ];
  for (const [scenario, title] of failures) {
    test(`informa del fallo del servicio: ${scenario}`, async ({ page }) => {
      await openPlanner(page, { scenario });
      await planTrip(page, "Madrid", "Barcelona", { expectPlan: false });
      await expect(panel(page)).toContainText(title);
      await expect(stops(page)).toHaveCount(0);
      await expect(
        page.getByRole("button", {
          name: /Detalle del viaje|Panel del viaje/,
        }),
      ).toHaveCount(0);
    });
  }

  test("avisa si no hay gasolineras con ese combustible", async ({ page }) => {
    await openPlanner(page);
    await setVehicle(page, { fuel: "ammonia" });
    await planTrip(page, "Madrid", "Barcelona", { expectPlan: false });
    await expect(panel(page)).toContainText("Sin gasolineras candidatas");
  });

  test("cancela un cálculo en curso sin pedir los tramos", async ({ page }) => {
    const log = await openPlanner(page, { delayMs: 4000 });
    await choosePlace(page, "Salida", "Madrid");
    await choosePlace(page, "Destino", "Barcelona");
    await page.getByRole("button", { name: "Calcular" }).click();
    await expect(panel(page)).toContainText("Calculando el viaje");
    await page.getByRole("button", { name: "Cancelar" }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Calcular" })).toBeEnabled();
    await page.waitForTimeout(5000);
    await expect(panel(page)).toHaveCount(0);
    expect(log).toMatchObject({ route: 1, legs: 0 });
  });

  test("un doble clic en Calcular hace un solo cálculo", async ({ page }) => {
    const log = await openPlanner(page, { delayMs: 800 });
    await choosePlace(page, "Salida", "Madrid");
    await choosePlace(page, "Destino", "Barcelona");
    await page.locator("#route-submit").dblclick();
    await expect(headline(page)).toBeVisible();
    expect(log).toMatchObject({ route: 1, legs: 1 });
  });

  test("cambiar el destino durante el cálculo lo cancela", async ({ page }) => {
    const log = await openPlanner(page, { delayMs: 3000 });
    await choosePlace(page, "Salida", "Madrid");
    await choosePlace(page, "Destino", "Barcelona");
    await page.getByRole("button", { name: "Calcular" }).click();
    await expect(panel(page)).toContainText("Calculando el viaje");
    await page
      .getByRole("button", { name: "Cambiar destino", exact: true })
      .click();
    await expect(panel(page)).toHaveCount(0);
    await page.waitForTimeout(4000);
    await expect(panel(page)).toHaveCount(0);
    expect(log).toMatchObject({ route: 1, legs: 0 });
  });

  test("cambiar el destino retira el resultado anterior", async ({ page }) => {
    await openPlanner(page);
    await planMadridBarcelona(page);
    await page.getByRole("button", { name: /Editar el viaje/ }).click();
    await page
      .getByRole("button", { name: "Cambiar destino", exact: true })
      .click();
    await expect(panel(page)).toHaveCount(0);
    await choosePlace(page, "Destino", "Zaragoza");
    await expect(page.getByRole("button", { name: "Calcular" })).toBeEnabled();
  });
});

test.describe("hallazgos de la revisión", () => {
  test("el ahorro sigue siendo estimado si la referencia lo es", async ({
    page,
  }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    await openPlanner(page);
    await setVehicle(page, SMALL_TANK);
    await planMadridBarcelona(page);
    await expect(headline(page)).toContainText("Ahorro estimado");
    await expandPanel(page, mobile);
    await confirmButton(page).click();
    // El itinerario está confirmado, pero la referencia (la más rápida, sin
    // confirmar) usa tramos aproximados: el ahorro no deja de ser estimado.
    await expect(headline(page)).toContainText("Confirmado");
    await expect(headline(page)).toContainText("Ahorro estimado");
    await expect(headline(page)).not.toContainText("Ahorras");
  });

  test("ninguna parada compra menos del mínimo y se puede llenar el depósito", async ({
    page,
  }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    const log = await openPlanner(page);
    await setVehicle(page, SMALL_TANK);
    await planMadridBarcelona(page);
    await expandPanel(page, mobile);
    const purchases = async () =>
      (await stops(page).allInnerTexts()).map((text) =>
        Number(/([\d.,]+)\sL/.exec(text)![1].replace(",", ".")),
      );
    const just = await purchases();
    expect(just.length).toBeGreaterThan(1);
    expect(Math.min(...just)).toBeGreaterThanOrEqual(10);

    // Se recalcula en local: ni una consulta más al servicio de rutas.
    await panel(page).getByLabel("Llenar el depósito en cada parada").check();
    await expect(headline(page)).toContainText("Llegas con");
    for (const text of await stops(page).allInnerTexts())
      expect(text).toMatch(/a 30,0\sL/);
    expect(log).toMatchObject({ route: 1, legs: 1, itinerary: 0 });
  });

  test("saliendo con la reserva justa propone una gasolinera cercana", async ({
    page,
  }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    await openPlanner(page);
    await setVehicle(page, {
      tank: "40",
      consumption: "5,5",
      reserve: "10",
      percent: "25",
    });
    await planMadridBarcelona(page);
    await expandPanel(page, mobile);
    await expect(page.locator("[data-reserve-notice]")).toContainText(
      "Sales con muy poco",
    );
    await expect(stops(page).first()).toBeVisible();
  });

  test("solo propone gasolineras abiertas a la hora de llegada", async ({
    page,
  }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    await page.clock.setFixedTime("2027-01-04T22:30:00Z");
    const log = await openPlanner(page);
    await setVehicle(page, { percent: "25" });
    await planMadridBarcelona(page);
    await expandPanel(page, mobile);
    const arrivals = panel(page).locator("[data-arrival-state]");
    await expect(arrivals.first()).toContainText(
      /Llegas a las? \d\d:\d\d|Llegas el /,
    );
    for (const state of await arrivals.evaluateAll((list) =>
      list.map((item) => (item as HTMLElement).dataset.arrivalState),
    ))
      expect(["open", "unknown"]).toContain(state);
    expect(log).toMatchObject({ route: 1, legs: 1, itinerary: 0 });

    // Otra hora de salida retira el resultado; una pasada no se calcula.
    await page.getByRole("button", { name: /Editar el viaje/ }).click();
    await page.getByRole("button", { name: "Otra hora" }).click();
    await expect(page.getByText(/pulsa «Calcular»/).first()).toBeVisible();
    await expect(arrivals).toHaveCount(0);
    await page.getByLabel("Día y hora de salida").fill("2027-01-04T08:00");
    await page.getByRole("button", { name: "Calcular" }).click();
    await expect(page.getByText(/ya ha pasado/).first()).toBeVisible();
    expect(log).toMatchObject({ route: 1, legs: 1, itinerary: 0 });
  });

  test("sin créditos para los desvíos sigue con desvíos aproximados", async ({
    page,
  }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    const log = await openPlanner(page, { legsQuota: true });
    await setVehicle(page, { percent: "25" });
    await planMadridBarcelona(page);
    await expandPanel(page, mobile);
    const notice = panel(page).locator("[data-approximate-notice]");
    await expect(notice).toContainText("Desvíos aproximados");
    await expect(stops(page).first()).toContainText(/unos \d+ min de desvío/);
    await expect(panel(page).getByText("Estimado").first()).toBeVisible();
    expect(log).toMatchObject({ route: 1, legs: 1, itinerary: 0 });
  });

  test("avisa si falta alguna provincia", async ({ page }, testInfo) => {
    const mobile = isMobileProject(testInfo.project.name);
    // Soria no se descarga: el plan solo compara las provincias cargadas.
    await page.route("**/data/miteco/provinces/42.json", (route) =>
      route.fulfill({ status: 503, body: "" }),
    );
    const log = await openPlanner(page);
    await choosePlace(page, "Salida", "Madrid");
    await choosePlace(page, "Destino", "Barcelona");
    await expect(page.getByText(/sin datos de 1 provincia/)).toBeVisible();
    await page.getByRole("button", { name: "Calcular" }).click();
    await expect(headline(page)).toBeVisible();
    await expandPanel(page, mobile);
    const notice = panel(page).locator("[data-coverage-notice]");
    await expect(notice).toContainText("Cobertura incompleta");
    await expect(notice).toContainText("1 provincia (SORIA)");
    // El aviso no añade consultas.
    expect(log).toMatchObject({ route: 1, legs: 1, itinerary: 0 });
  });

  test("un resultado nuevo encuadra el mapa una sola vez", async ({ page }) => {
    await openPlanner(page, { delayMs: 1200 });
    await expect(page.locator("[data-map-ready=true]")).toBeAttached();
    await choosePlace(page, "Salida", "Madrid");
    await choosePlace(page, "Destino", "Barcelona");
    // Cuenta los movimientos que cambian centro o zoom: el `resize` de
    // MapLibre al cerrarse el teclado también emite movestart, sin mover nada.
    await page.evaluate(() => {
      type Camera = {
        on: (type: string, fn: () => void) => void;
        getCenter: () => { lng: number; lat: number };
        getZoom: () => number;
      };
      const target = window as unknown as {
        __fuelshiftRouteMap: Camera;
        __moves: number;
      };
      const map = target.__fuelshiftRouteMap;
      let start = { lng: 0, lat: 0, zoom: 0 };
      target.__moves = 0;
      map.on("movestart", () => {
        start = { ...map.getCenter(), zoom: map.getZoom() };
      });
      map.on("moveend", () => {
        const centre = map.getCenter();
        const moved =
          Math.abs(centre.lng - start.lng) > 1e-6 ||
          Math.abs(centre.lat - start.lat) > 1e-6 ||
          Math.abs(map.getZoom() - start.zoom) > 1e-6;
        if (moved) target.__moves += 1;
      });
    });
    await page.getByRole("button", { name: "Calcular" }).click();
    // Se cuenta desde que el cálculo está en curso: antes, en reposo, cerrar el
    // teclado puede reencuadrar España bajo el buscador (comportamiento previsto).
    await expect(panel(page)).toContainText("Calculando el viaje");
    await page.evaluate(() => {
      (window as unknown as { __moves: number }).__moves = 0;
    });
    await expect(headline(page)).toBeVisible();
    await page.waitForTimeout(1500);
    expect(
      await page.evaluate(
        () => (window as unknown as { __moves: number }).__moves,
      ),
    ).toBe(1);
  });
});

test.describe("navegación libre del mapa de rutas", () => {
  test("España es el encuadre inicial, no un límite", async ({ page }) => {
    await openPlanner(page);
    await expect(page.locator("[data-map-ready=true]")).toBeAttached();
    const camera = await page.evaluate(() => {
      const map = (
        window as unknown as {
          __fuelshiftRouteMap: {
            getMaxBounds: () => unknown;
            getMinZoom: () => number;
            jumpTo: (o: unknown) => void;
            getCenter: () => { lng: number; lat: number };
          };
        }
      ).__fuelshiftRouteMap;
      // París: fuera de los antiguos límites de navegación.
      map.jumpTo({ center: [2.35, 48.86], zoom: 6 });
      return {
        maxBounds: map.getMaxBounds(),
        minZoom: map.getMinZoom(),
        center: map.getCenter(),
      };
    });
    expect(camera.maxBounds).toBeNull();
    expect(camera.minZoom).toBeLessThanOrEqual(2);
    expect(camera.center.lat).toBeCloseTo(48.86, 1);
  });

  test("el control de encuadre lleva a Canarias y vuelve a la península", async ({
    page,
  }) => {
    await openPlanner(page);
    await expect(page.locator("[data-map-ready=true]")).toBeAttached();
    const picker = page.getByRole("button", {
      name: "Encuadrar España o un territorio",
    });
    await picker.click();
    await expect(picker).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("button", { name: "Canarias" }).click();
    await expect(picker).toHaveAttribute("aria-expanded", "false");
    await expect(picker).toBeFocused();
    // El encuadre deja el territorio en el hueco libre (en móvil, bajo el
    // buscador): se comprueba que el punto queda a la vista.
    const visible = (longitude: number, latitude: number) =>
      page.evaluate(
        ([lng, lat]) =>
          (
            window as unknown as {
              __fuelshiftRouteMap: {
                getBounds: () => { contains: (p: [number, number]) => boolean };
              };
            }
          ).__fuelshiftRouteMap
            .getBounds()
            .contains([lng, lat]),
        [longitude, latitude] as [number, number],
      );
    await expect
      .poll(() => visible(-15.43, 28.1), { timeout: 5000 })
      .toBe(true); // Las Palmas
    await expect.poll(() => visible(-3.7, 40.42)).toBe(false); // Madrid
    // Escape cierra la lista sin mover el mapa.
    await picker.click();
    await page.keyboard.press("Escape");
    await expect(picker).toHaveAttribute("aria-expanded", "false");
    await picker.click();
    await page.getByRole("button", { name: "Península y Baleares" }).click();
    await expect.poll(() => visible(-3.7, 40.42), { timeout: 5000 }).toBe(true);
  });
});

test.describe("escritorio", () => {
  test.skip(({ isMobile }) => isMobile, "Solo escritorio");

  test("el panel del viaje se pliega y conserva el resumen", async ({
    page,
  }) => {
    await openPlanner(page);
    await planMadridBarcelona(page);
    const toggle = page.getByRole("button", { name: "Detalle del viaje" });
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#route-dock-details")).toBeHidden();
    await expect(headline(page)).toBeVisible();
  });

  test("enfocar una parada no acumula margen en los encuadres siguientes", async ({
    page,
  }) => {
    await openPlanner(page);
    await setVehicle(page, SMALL_TANK);
    await planMadridBarcelona(page);
    await expect(page.locator("[data-map-ready=true]")).toBeAttached();
    type CameraMap = {
      jumpTo: (o: unknown) => void;
      getPadding: () => Record<string, number>;
      getBounds: () => { contains: (p: [number, number]) => boolean };
    };
    const map = "__fuelshiftRouteMap";
    // Lejos del recorrido: enfocar una parada obliga a mover la cámara.
    await page.evaluate(
      (key) =>
        (window as unknown as Record<string, CameraMap>)[key].jumpTo({
          center: [2.35, 48.86],
          zoom: 9,
        }),
      map,
    );
    await stops(page).first().locator(".trip-stop-card").click();
    await page.waitForTimeout(700);
    const padding = await page.evaluate(
      (key) =>
        (window as unknown as Record<string, CameraMap>)[key].getPadding(),
      map,
    );
    expect(Object.values(padding).every((value) => value === 0)).toBe(true);
    await page.getByRole("button", { name: "Ver todo el recorrido" }).click();
    const sees = (point: [number, number]) =>
      page.evaluate(
        ([key, p]) =>
          (window as unknown as Record<string, CameraMap>)[key as string]
            .getBounds()
            .contains(p as [number, number]),
        [map, point] as const,
      );
    await expect.poll(() => sees([-3.7, 40.42]), { timeout: 5000 }).toBe(true);
    await expect.poll(() => sees([2.17, 41.39])).toBe(true);
  });

  test("cambiar estrategia o tiempo extra no recentra un mapa movido", async ({
    page,
  }) => {
    await openPlanner(page);
    await setVehicle(page, SMALL_TANK);
    await planMadridBarcelona(page);
    await page.waitForTimeout(1200);
    // Arrastre del usuario sobre la zona libre del mapa.
    await page.mouse.move(1100, 520);
    await page.mouse.down();
    await page.mouse.move(950, 420, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(1500);
    const centre = () =>
      page.evaluate(() =>
        (
          window as unknown as {
            __fuelshiftRouteMap: {
              getCenter: () => { lng: number; lat: number };
            };
          }
        ).__fuelshiftRouteMap.getCenter(),
      );
    const before = await centre();
    await openSection(page, /Otras opciones/);
    await panel(page).getByText("Más económica", { exact: true }).click();
    const slider = panel(page).getByRole("slider", {
      name: /Tiempo extra que aceptas/,
    });
    await slider.focus();
    await slider.press("End");
    await page.waitForTimeout(900);
    const after = await centre();
    expect(after.lng).toBeCloseTo(before.lng, 4);
    expect(after.lat).toBeCloseTo(before.lat, 4);
  });

  test("el panel va en la columna del buscador y deja el mapa libre", async ({
    page,
  }) => {
    await openPlanner(page);
    await planMadridBarcelona(page);
    const card = (await page.locator(".route-search").boundingBox())!;
    const dock = (await panel(page).boundingBox())!;
    expect(Math.abs(dock.x - card.x)).toBeLessThan(2);
    expect(dock.y).toBeGreaterThan(card.y + card.height);
  });
});

test.describe("móvil", () => {
  test.skip(({ isMobile }) => !isMobile, "Solo móvil");

  test("hoja de tres posiciones accesible sin gestos", async ({ page }) => {
    await openPlanner(page);
    await planMadridBarcelona(page);
    const sheet = panel(page);
    const handle = page.getByRole("button", { name: /Panel del viaje/ });
    await expect(sheet).toHaveAttribute("data-snap", "peek");
    await handle.click();
    await expect(sheet).toHaveAttribute("data-snap", "half");
    await handle.click();
    await expect(sheet).toHaveAttribute("data-snap", "full");
    await handle.press("ArrowDown");
    await expect(sheet).toHaveAttribute("data-snap", "half");
    await handle.press("End");
    await expect(sheet).toHaveAttribute("data-snap", "peek");

    // El resumen queda visible por encima de la barra de navegación.
    const tabbar = page.locator(
      'nav[aria-label="Navegación principal"]:visible',
    );
    const summaryBox = (await headline(page).boundingBox())!;
    const tabbarBox = (await tabbar.boundingBox())!;
    expect(summaryBox.y + summaryBox.height).toBeLessThanOrEqual(tabbarBox.y);
  });

  test("el buscador se recoge al calcular y se puede editar", async ({
    page,
  }) => {
    await openPlanner(page);
    await planMadridBarcelona(page);
    const edit = page.getByRole("button", { name: /Editar el viaje/ });
    await expect(edit).toContainText("Madrid");
    await expect(edit).toContainText("Barcelona");
    await edit.click();
    await expect(page.getByRole("button", { name: "Calcular" })).toBeVisible();
    await expect(panel(page)).toHaveAttribute("data-snap", "peek");
  });

  test("el encuadre inicial deja España a la vista bajo el buscador", async ({
    page,
  }) => {
    await openPlanner(page);
    await expect(page.locator("[data-map-ready=true]")).toBeAttached();
    const card = (await page.locator(".route-search").boundingBox())!;
    await expect
      .poll(() =>
        page.evaluate(() => {
          const map = (
            window as unknown as {
              __fuelshiftRouteMap: {
                project: (c: [number, number]) => { y: number };
                getContainer: () => HTMLElement;
              };
            }
          ).__fuelshiftRouteMap;
          const top = map.getContainer().getBoundingClientRect().top;
          // Cantábrico (Santander): el borde norte de la península.
          return top + map.project([-3.8, 43.46]).y;
        }),
      )
      .toBeGreaterThan(card.y + card.height);
  });

  test("asa y gráfico cumplen los tamaños mínimos de DESIGN.md", async ({
    page,
  }) => {
    await openPlanner(page);
    await planMadridBarcelona(page);
    const handle = page.getByRole("button", { name: /Panel del viaje/ });
    expect((await stableBox(handle)).height).toBeGreaterThanOrEqual(44);
    await expandPanel(page, true);
    await openSection(page, /Depósito y descansos/);
    const chart = panel(page).getByRole("img", { name: /Nivel del depósito/ });
    await expect(chart).toBeVisible();
    const sizes = await chart.evaluate((svg) =>
      Array.from(svg.querySelectorAll("text")).map((text) =>
        parseFloat(getComputedStyle(text).fontSize),
      ),
    );
    expect(sizes.length).toBeGreaterThan(0);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(11);
  });

  test.describe("375 × 667", () => {
    // Verifica la atribución del mapa real: el estilo sintético no declara
    // fuentes, MapLibre ocultaría su control y la comprobación de que la hoja
    // lo sustituye pasaría sin probar nada. El Worker y Geoapify siguen
    // bloqueados por el fixture común.
    test.use({ viewport: { width: 375, height: 667 }, syntheticMap: false });

    test("los créditos del mapa son visibles y accesibles en las tres posiciones", async ({
      page,
    }) => {
      await openPlanner(page);
      // Sin hoja: el control de MapLibre está a la vista.
      await expect(page.locator(".maplibregl-ctrl-attrib")).toBeVisible();
      await planMadridBarcelona(page);
      const sheet = panel(page);
      const handle = page.getByRole("button", { name: /Panel del viaje/ });
      const tabbar = page.locator(
        'nav[aria-label="Navegación principal"]:visible',
      );
      for (const key of ["End", "ArrowUp", "Home"] as const) {
        await handle.focus();
        await handle.press(key);
        await expect(sheet).toHaveAttribute(
          "data-snap",
          key === "End" ? "peek" : key === "ArrowUp" ? "half" : "full",
        );
        const credits = sheet.locator("[data-map-credits]");
        const box = await stableBox(credits);
        const bar = (await tabbar.boundingBox())!;
        // Dentro de la pantalla y por encima de la barra de navegación.
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
        await expect(
          credits.getByRole("link", { name: "© OpenStreetMap" }),
        ).toHaveAttribute("href", "https://www.openstreetmap.org/copyright");
        // El control de MapLibre, que la hoja taparía, no se muestra a la vez.
        await expect(page.locator(".maplibregl-ctrl-attrib")).toBeHidden();
      }
      // Los enlaces de los créditos se alcanzan con el teclado.
      const link = sheet.getByRole("link", { name: "OpenFreeMap" });
      await link.focus();
      await expect(link).toBeFocused();
    });
  });

  test("arrastrar el asa cambia la posición de la hoja", async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== "chromium",
      "El gesto táctil se simula con CDP, que solo ofrece Chromium.",
    );
    await openPlanner(page);
    await planMadridBarcelona(page);
    const sheet = panel(page);
    const handle = page.getByRole("button", { name: /Panel del viaje/ });
    // El buscador ya recogido y la hoja quieta: el toque cae sobre el asa.
    await expect(
      page.getByRole("button", { name: /Editar el viaje/ }),
    ).toBeVisible();
    const box = await stableBox(handle);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const touch = (
      type: "touchStart" | "touchMove" | "touchEnd",
      points: { x: number; y: number }[],
    ) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: points,
      });
    await touch("touchStart", [{ x, y }]);
    for (let step = 1; step <= 12; step += 1) {
      await touch("touchMove", [{ x, y: y - step * 30 }]);
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(200);
    await touch("touchEnd", []);
    await expect(sheet).not.toHaveAttribute("data-snap", "peek");
    const raised = await sheet.getAttribute("data-snap");

    // Hacia abajo, rápido: baja un nivel. Antes, la hoja termina de subir.
    const top = await stableBox(handle);
    await touch("touchStart", [{ x, y: top.y + 10 }]);
    for (let step = 1; step <= 4; step += 1) {
      await touch("touchMove", [{ x, y: top.y + 10 + step * 40 }]);
    }
    await touch("touchEnd", []);
    // Baja respecto a donde estaba (uno o más niveles según la velocidad).
    await expect(sheet).not.toHaveAttribute("data-snap", raised!);
  });
});
