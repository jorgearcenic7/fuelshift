import { mkdir, writeFile } from "node:fs/promises";

import { expect, test, type Page } from "./fixtures";
import { choosePlace, isMobileProject, setVehicle, stableBox } from "./helpers";
import { mockElectricRouting } from "./electric-routing-mock";
import { observeElectricPerformance } from "./electric-performance";

// El planificador no verifica cartografía: fondo sintético y sin red externa.
test.use({ syntheticMap: true });

// Las capturas y mediciones solo se guardan cuando el controlador local indica
// la carpeta de evidencias; una ejecución ordinaria no escribe archivos.
const EVIDENCE_ROOT = process.env.FUELSHIFT_E2E_EVIDENCE_ROOT;

async function saveEvidence(file: string, data: unknown) {
  if (!EVIDENCE_ROOT) return;
  await mkdir(`${EVIDENCE_ROOT}/benchmarks`, { recursive: true });
  await writeFile(
    `${EVIDENCE_ROOT}/benchmarks/${file}`,
    JSON.stringify(data, null, 2),
  );
}

async function capture(page: Page, file: string) {
  if (!EVIDENCE_ROOT) return;
  await mkdir(`${EVIDENCE_ROOT}/capturas`, { recursive: true });
  await page.screenshot({ path: `${EVIDENCE_ROOT}/capturas/${file}` });
}

const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "Tu vehículo" });
const panel = (page: Page) =>
  page.getByRole("region", { name: "Viaje", exact: true });

async function openVehicle(page: Page) {
  const edit = page.getByRole("button", { name: /Editar el viaje/ });
  if (await edit.isVisible()) await edit.click();
  await page.getByRole("button", { name: /Vehículo/ }).click();
  await expect(dialog(page)).toBeVisible();
}

async function configureElectric(page: Page) {
  await openVehicle(page);
  await dialog(page).getByLabel("Tipo de vehículo").selectOption("electric");
  await dialog(page)
    .getByLabel(/^Batería útil/)
    .fill("60");
  await dialog(page)
    .getByLabel(/^Consumo \(kWh/)
    .fill("18");
  await dialog(page)
    .getByLabel(/^Batería al salir/)
    .fill("75");
  await dialog(page)
    .getByLabel(/^Reserva mínima/)
    .fill("10");
  await dialog(page)
    .getByLabel(/^Potencia máxima DC/)
    .fill("150");
  await dialog(page)
    .getByRole("checkbox", { name: "CCS2", exact: true })
    .check();
  await dialog(page)
    .getByLabel("Referencia de las potencias")
    .selectOption("vehicle-input");
  await dialog(page).getByRole("button", { name: "Guardar vehículo" }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByRole("button", { name: /Vehículo/ })).toBeFocused();
}

async function calculate(page: Page) {
  await choosePlace(page, "Salida", "Madrid");
  await choosePlace(page, "Destino", "Barcelona");
  await page.getByRole("button", { name: "Calcular", exact: true }).click();
}

async function expand(page: Page, mobile: boolean) {
  if (mobile) {
    const handle = page.getByRole("button", { name: /Panel del viaje/ });
    await handle.focus();
    await handle.press("Home");
    await expect(panel(page)).toHaveAttribute("data-snap", "full");
  }
}

test.describe("planificador eléctrico integrado", () => {
  test("mantiene controles y fotogramas durante el cálculo con 12178 instalaciones", async ({
    page,
    context,
  }, testInfo) => {
    test.skip(
      !process.env.RENDIMIENTO,
      "Medición bajo demanda (RENDIMIENTO=1).",
    );
    const log = await mockElectricRouting(context, { catalogSize: 12_178 });
    const readWorkerPerformance = observeElectricPerformance(page);
    await page.goto("/rutas/");
    await configureElectric(page);
    await choosePlace(page, "Salida", "Madrid");
    await choosePlace(page, "Destino", "Barcelona");
    const baseline = await page.evaluate(
      () =>
        new Promise<{ samples: number; maxFrameGapMs: number }>((resolve) => {
          const gaps: number[] = [];
          const started = performance.now();
          let previous = started;
          const frame = (now: number) => {
            gaps.push(now - previous);
            previous = now;
            if (now - started < 500) requestAnimationFrame(frame);
            else
              resolve({
                samples: gaps.length,
                maxFrameGapMs: Math.max(...gaps),
              });
          };
          requestAnimationFrame(frame);
        }),
    );
    await page.evaluate(() => {
      const state = {
        running: true,
        started: performance.now(),
        last: performance.now(),
        gaps: [] as number[],
        longTasks: [] as { startTime: number; duration: number }[],
        longTasksSupported:
          PerformanceObserver.supportedEntryTypes.includes("longtask"),
        observer: null as PerformanceObserver | null,
      };
      if (state.longTasksSupported) {
        state.observer = new PerformanceObserver((list) =>
          state.longTasks.push(
            ...list.getEntries().map((entry) => ({
              startTime: entry.startTime,
              duration: entry.duration,
            })),
          ),
        );
        state.observer.observe({ type: "longtask" });
      }
      (window as unknown as { __pr6Scale: typeof state }).__pr6Scale = state;
      const frame = (now: number) => {
        state.gaps.push(now - state.last);
        state.last = now;
        if (state.running) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    await page.getByRole("button", { name: "Calcular", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Cancelar", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Acercar el mapa", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "Acercar el mapa", exact: true })
      .click();
    const completion = await expect(page.locator("[data-trip-headline]"))
      .toBeVisible()
      .then(
        () => true as const,
        (error: unknown) => error,
      );
    const measurement = await page.evaluate(() => {
      const state = (
        window as unknown as {
          __pr6Scale: {
            running: boolean;
            started: number;
            gaps: number[];
            longTasks: { startTime: number; duration: number }[];
            longTasksSupported: boolean;
            observer: PerformanceObserver | null;
          };
        }
      ).__pr6Scale;
      state.running = false;
      if (state.observer) {
        state.longTasks.push(
          ...state.observer.takeRecords().map((entry) => ({
            startTime: entry.startTime,
            duration: entry.duration,
          })),
        );
        state.observer.disconnect();
      }
      return {
        samples: state.gaps.length,
        maxFrameGapMs: Math.max(...state.gaps),
        frameGapsMs: state.gaps,
        longTasksSupported: state.longTasksSupported,
        longTasks: state.longTasks,
        uiWallMs: performance.now() - state.started,
        workerElapsedMs: Number(
          document
            .querySelector("[data-electric-elapsed-ms]")
            ?.getAttribute("data-electric-elapsed-ms"),
        ),
        viewportWidth: window.innerWidth,
        devicePixelRatio: window.devicePixelRatio,
      };
    });
    await saveEvidence(`${testInfo.project.name}-12178.json`, {
      catalogSize: 12_178,
      completed: completion === true,
      baselineIdle500Ms: baseline,
      calculation: measurement,
      worker: completion === true ? await readWorkerPerformance() : null,
      fixtureSerialization: log.serialization,
      fixtureFulfillment: log.fulfillment,
      fixtureErrors: log.errors,
      scenario:
        "Catálogo sintético; carretera y fondo cartográfico simulados; búsqueda previa fuera de la ventana medida; zoom accionado durante carga; no mide optimalidad ni hardware móvil real.",
    });
    if (completion !== true) throw completion;
    expect(log.errors).toEqual([]);
    expect(measurement.samples).toBeGreaterThan(0);
    expect(measurement.workerElapsedMs).toBeGreaterThan(0);
  });

  test("activa AC automáticamente para un vehículo exclusivamente AC", async ({
    page,
    context,
  }) => {
    const log = await mockElectricRouting(context);
    await page.goto("/rutas/");
    await configureElectric(page);
    await openVehicle(page);
    await dialog(page)
      .getByRole("checkbox", { name: "Mi vehículo carga exclusivamente en AC" })
      .check();
    await expect(dialog(page).getByLabel(/^Potencia máxima DC/)).toHaveCount(0);
    await dialog(page)
      .getByLabel(/^Cargador embarcado AC/)
      .fill("11");
    await dialog(page)
      .getByRole("checkbox", { name: "Tipo 2", exact: true })
      .check();
    await dialog(page)
      .getByRole("button", { name: "Guardar vehículo" })
      .click();
    await expect(dialog(page)).toBeHidden();
    const stored = await page.evaluate(
      () =>
        JSON.parse(localStorage.getItem("fuelshift:planificador:vehiculos")!)
          .electric,
    );
    expect(stored.conditions.includeAc).toBe(true);
    expect(stored.vehicle.dcMaxPowerKw).toBeNull();
    expect(stored.vehicle.acOnly).toBe(true);
    expect(log.catalog).toBe(0);
  });

  test("evalúa la económica con tarifa final personalizada y conserva el origen de la curva", async ({
    page,
    context,
  }, testInfo) => {
    await mockElectricRouting(context);
    await page.goto("/rutas/");
    await configureElectric(page);
    await openVehicle(page);
    await dialog(page)
      .getByText("Configuración avanzada", { exact: true })
      .click();
    await dialog(page).getByLabel("Carga DC 10–80 % (min)").fill("30");
    await dialog(page)
      .getByLabel("Origen del tiempo 10–80 %")
      .fill("Medición sintética de pruebas");
    await dialog(page)
      .getByLabel("Fracción de potencia al 100 % (τ)")
      .fill("0,3");
    await dialog(page)
      .getByRole("button", { name: "Añadir tarifa personalizada" })
      .click();
    const tariff = dialog(page).getByRole("group", {
      name: "Tarifa personalizada 1",
    });
    await tariff
      .getByLabel("Origen", { exact: true })
      .fill("Tarifa sintética E2E");
    await tariff.getByLabel("Precio final (€/kWh)").fill("0,45");
    await tariff.getByLabel("Cargo fijo (€/sesión)").fill("0");
    await tariff
      .getByRole("checkbox", { name: /Confirmo impuestos incluidos/ })
      .check();
    await dialog(page)
      .getByRole("button", { name: "Guardar vehículo" })
      .click();
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByRole("button", { name: /Vehículo/ })).toBeFocused();
    await calculate(page);
    await expect(page.locator("[data-trip-headline]")).toBeVisible();
    await expand(page, isMobileProject(testInfo.project.name));
    const economic = panel(page).getByRole("radio", { name: /Más económica/ });
    await expect(economic).toBeEnabled();
    await economic.focus();
    await economic.press("Space");
    await expect(economic).toBeChecked();
    await expect(panel(page)).toContainText("Medición sintética de pruebas");
    await expect(panel(page)).toContainText("Tarifa sintética E2E");
    await expect(page.locator("[data-trip-headline]")).not.toContainText(
      "coste desconocido",
    );
  });

  test("configuración, cálculo sin precios, batería y rendimiento de la interfaz", async ({
    page,
    context,
  }, testInfo) => {
    const log = await mockElectricRouting(context);
    await page.goto("/rutas/", { waitUntil: "domcontentloaded" });
    await configureElectric(page);
    expect(log.catalog).toBe(0);
    await openVehicle(page);
    await dialog(page)
      .getByText("Configuración avanzada", { exact: true })
      .click();
    await expect(
      dialog(page).getByRole("checkbox", {
        name: "Incluir también cargadores AC",
      }),
    ).not.toBeChecked();
    await expect(dialog(page)).toContainText(
      "Tiempo estimado sin dato 10–80 %",
    );
    await capture(page, `${testInfo.project.name}-vehiculo.png`);
    await dialog(page)
      .getByRole("button", { name: "Guardar vehículo" })
      .click();
    await expect(page.getByRole("button", { name: /Vehículo/ })).toBeFocused();
    await page.evaluate(() => {
      const state = {
        running: true,
        last: performance.now(),
        gaps: [] as number[],
      };
      (window as unknown as { __pr6Frames: typeof state }).__pr6Frames = state;
      const tick = (now: number) => {
        state.gaps.push(now - state.last);
        state.last = now;
        if (state.running) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await calculate(page);
    await expect(page.locator("[data-trip-headline]")).toContainText(
      "recargas",
    );
    await expect(
      page.getByRole("button", { name: /Vehículo: Eléctrico/ }),
    ).toBeVisible();
    const benchmark = await page.evaluate(() => {
      const frames = (
        window as unknown as {
          __pr6Frames: { running: boolean; gaps: number[] };
        }
      ).__pr6Frames;
      frames.running = false;
      return {
        samples: frames.gaps.length,
        maxFrameGapMs: Math.max(...frames.gaps),
        elapsedMs: Number(
          document
            .querySelector("[data-electric-elapsed-ms]")
            ?.getAttribute("data-electric-elapsed-ms"),
        ),
        devicePixelRatio: window.devicePixelRatio,
        viewportWidth: window.innerWidth,
      };
    });
    await saveEvidence(`${testInfo.project.name}-interfaz.json`, benchmark);
    expect(benchmark.samples).toBeGreaterThan(0);
    expect(benchmark.elapsedMs).toBeGreaterThan(0);
    const mobile = isMobileProject(testInfo.project.name);
    await stableBox(panel(page));
    await capture(
      page,
      `${testInfo.project.name}-${mobile ? "peek" : "resultado"}.png`,
    );
    if (mobile) {
      const handle = page.getByRole("button", { name: /Panel del viaje/ });
      await handle.focus();
      await handle.press("ArrowUp");
      await expect(panel(page)).toHaveAttribute("data-snap", "half");
      await stableBox(panel(page));
      await capture(page, `${testInfo.project.name}-half.png`);
    }
    await expand(page, isMobileProject(testInfo.project.name));
    await stableBox(panel(page));
    if (mobile) await capture(page, `${testInfo.project.name}-full.png`);
    await expect(
      panel(page).getByRole("radio", { name: /Más económica/ }),
    ).toBeDisabled();
    await expect(panel(page)).toContainText("La económica no puede evaluarse");
    await expect(page.locator("[data-trip-headline]")).toContainText(
      "coste desconocido",
    );
    await expect(panel(page)).toContainText("Rendimiento supuesto del 90 %");
    const chart = panel(page).getByRole("img", {
      name: /Nivel del batería|Nivel de batería|Nivel de la batería/,
    });
    await chart.scrollIntoViewIfNeeded();
    await expect(chart).toBeVisible();
    expect(await page.locator("[data-trip-stop]").count()).toBeGreaterThan(0);
    await capture(page, `${testInfo.project.name}-bateria.png`);
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);
    expect(log.catalog).toBe(2);
    expect(log.route).toBe(1);
    expect(log.legs).toBe(1);
  });

  test("confirmación de geometría e invalidación al guardar otro consumo", async ({
    page,
    context,
  }, testInfo) => {
    const log = await mockElectricRouting(context);
    await page.goto("/rutas/");
    await configureElectric(page);
    await calculate(page);
    await expect(page.locator("[data-trip-headline]")).toBeVisible();
    await expand(page, isMobileProject(testInfo.project.name));
    await panel(page)
      .getByRole("button", { name: "Confirmar con la ruta real" })
      .click();
    await expect(page.locator("[data-trip-headline]")).toContainText(
      "Ruta confirmada",
    );
    await expect(page.locator("[data-trip-headline]")).toContainText(
      "Batería y carga estimadas",
    );
    expect(log.confirmations).toHaveLength(1);
    expect(log.confirmations[0]).not.toContain("UNKNOWN");
    expect(log.confirmations[0]).not.toEqual(
      expect.arrayContaining(["E2E-CARGA-A", "E2E-CARGA-B"]),
    );
    await openVehicle(page);
    await dialog(page)
      .getByLabel(/^Consumo \(kWh/)
      .fill("19");
    await dialog(page)
      .getByRole("button", { name: "Guardar vehículo" })
      .click();
    await expect(page.locator("[data-trip-headline]")).toHaveCount(0);
    expect(log.confirmations).toHaveLength(1);
  });

  test("no recupera un plan anterior al volver a las mismas entradas", async ({
    page,
    context,
  }, testInfo) => {
    const log = await mockElectricRouting(context);
    await page.goto("/rutas/");
    await configureElectric(page);
    await calculate(page);
    await expect(page.locator("[data-trip-headline]")).toBeVisible();
    const edit = page.getByRole("button", { name: /Editar el viaje/ });
    if (await edit.isVisible()) await edit.click();
    const swap = page.getByRole("button", {
      name: "Intercambiar salida y destino",
    });
    await swap.click();
    await expect(
      page.locator(".route-places .place-row").first(),
    ).toContainText("Barcelona");
    await swap.click();
    await expect(
      page.locator(".route-places .place-row").first(),
    ).toContainText("Madrid");
    // Las entradas vuelven a ser las del cálculo, pero su sesión ya se descartó:
    // el plan anterior no debe reaparecer ni ofrecer una confirmación imposible.
    await expect(page.locator("[data-trip-headline]")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Confirmar con la ruta real" }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Calcular", exact: true }).click();
    await expect(page.locator("[data-trip-headline]")).toBeVisible();
    await expand(page, isMobileProject(testInfo.project.name));
    await panel(page)
      .getByRole("button", { name: "Confirmar con la ruta real" })
      .click();
    await expect(page.locator("[data-trip-headline]")).toContainText(
      "Ruta confirmada",
    );
    expect(log.confirmations).toHaveLength(1);
  });

  test("conserva perfil de combustión y eléctrico al cambiar de tipo", async ({
    page,
    context,
  }) => {
    await mockElectricRouting(context);
    await page.goto("/rutas/");
    await setVehicle(page, { tank: "55", consumption: "7,2" });
    await configureElectric(page);
    await openVehicle(page);
    await dialog(page)
      .getByLabel("Tipo de vehículo")
      .selectOption("combustion");
    await expect(dialog(page).getByLabel(/^Depósito/)).toHaveValue("55");
    await expect(dialog(page).getByLabel(/Consumo medio/)).toHaveValue("7,2");
    await dialog(page)
      .getByRole("button", { name: "Guardar vehículo" })
      .click();
    await openVehicle(page);
    await dialog(page).getByLabel("Tipo de vehículo").selectOption("electric");
    await expect(dialog(page).getByLabel(/^Batería útil/)).toHaveValue("60");
    await dialog(page)
      .getByRole("button", { name: "Guardar vehículo" })
      .click();
    await page.reload();
    await openVehicle(page);
    await expect(dialog(page).getByLabel("Tipo de vehículo")).toHaveValue(
      "electric",
    );
    await expect(dialog(page).getByLabel(/^Batería útil/)).toHaveValue("60");
  });

  test("cancela el catálogo sin publicar un resultado tardío", async ({
    page,
    context,
  }) => {
    const log = await mockElectricRouting(context, { catalogDelayMs: 1200 });
    await page.goto("/rutas/");
    await configureElectric(page);
    await calculate(page);
    await expect(
      page
        .getByText("Cargando catálogo oficial de recarga…", { exact: true })
        .first(),
    ).toBeVisible();
    await page.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(page.locator("[data-trip-headline]")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Calcular", exact: true }),
    ).toBeEnabled();
    await page.waitForTimeout(1400);
    await expect(page.locator("[data-trip-headline]")).toHaveCount(0);
    expect(log.route).toBe(0);
  });

  test("expone el fallo de catálogo sin atribuir coste cero", async ({
    page,
    context,
  }) => {
    await mockElectricRouting(context, { catalogError: true });
    await page.goto("/rutas/");
    await configureElectric(page);
    await calculate(page);
    await expect(panel(page)).toContainText("HTTP 503");
    await page.getByRole("button", { name: /Editar el viaje/ }).click();
    await expect(
      page.getByRole("button", { name: "Calcular", exact: true }),
    ).toBeEnabled();
    await expect(page.locator("[data-trip-headline]")).toHaveCount(0);
  });

  test("muestra el agotamiento de cuota del servicio simulado", async ({
    page,
    context,
  }) => {
    await mockElectricRouting(context, { quota: true });
    await page.goto("/rutas/");
    await configureElectric(page);
    await calculate(page);
    await expect(panel(page)).toContainText(/límite|cuota|presupuesto/i);
    await expect(page.locator("[data-trip-headline]")).toHaveCount(0);
  });
});
