import { mkdir, writeFile } from "node:fs/promises";

import { expect, test, type Page } from "./fixtures";
import {
  choosePlace,
  expectDepartureLevel,
  openVehicleDialog,
  isMobileProject,
  setDepartureLevel,
  setVehicle,
  stableBox,
} from "./helpers";
import { mockElectricRouting } from "./electric-routing-mock";
import { observeElectricPerformance } from "./electric-performance";
import { planElectricTrip } from "../src/domain/electric-trip-plan/planner";
import {
  connector,
  vehicle,
} from "../src/domain/electric-trip-plan/test-fixtures";
import { fakeRoad, pointAt } from "../src/domain/trip-plan/test-road";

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

/**
 * Perfil seleccionado en el almacenamiento (versión 2). Se ejecuta en la
 * página, así que no puede usar nada de fuera de la función.
 */
function selectedStoredProfile() {
  const stored = JSON.parse(
    localStorage.getItem("fuelshift:planificador:vehiculos")!,
  );
  return stored.profiles.find(
    (profile: { id: string }) => profile.id === stored.selectedId,
  );
}

const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "Tu vehículo" });
const panel = (page: Page) =>
  page.getByRole("region", { name: "Viaje", exact: true });

async function openVehicle(page: Page) {
  await openVehicleDialog(page);
  await expect(dialog(page)).toBeVisible();
}

async function configureElectric(page: Page) {
  await openVehicle(page);
  // El tipo es fijo en cada perfil: el eléctrico se crea como perfil nuevo.
  await dialog(page).getByRole("button", { name: "Nuevo perfil" }).click();
  await dialog(page).getByLabel("Tipo de vehículo").selectOption("electric");
  await dialog(page)
    .getByLabel(/^Batería útil/)
    .fill("60");
  await dialog(page)
    .getByLabel(/^Consumo \(kWh/)
    .fill("18");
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
  await setDepartureLevel(page, "75");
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
  test("frontera UI: cambia de una alternativa confirmada a otra distinta estimada", async ({
    page,
    context,
  }, testInfo) => {
    await mockElectricRouting(context);
    const result = await planElectricTrip(
      fakeRoad(90, { withRouteThrough: true }).provider,
      {
        origin: pointAt(0),
        destination: pointAt(90),
        sites: [10, 15].map((km, index) => ({
          id: `CIERRE-${index}`,
          location: pointAt(km, 0.5),
          connectors: [connector({ siteId: `CIERRE-${index}` })],
        })),
        vehicle: vehicle({ usableCapacityKwh: 20, chargeSeconds10To80: 600 }),
        conditions: { initialStateOfCharge: 0.3, includeAc: false },
        tariffs: [],
        generation: "fixture-generation",
        retrievedAt: "2026-12-09T08:00:00Z",
      },
    );
    if (!("plan" in result) || !result.plan.strategies.fastest)
      throw new Error("Fixture sin plan");
    const fastest = result.plan.strategies.fastest;
    const other = result.plan.alternatives.find(
      (a) => a.sequence.join(",") !== fastest.sequence.join(","),
    );
    if (!other)
      throw new Error("Fixture sin una segunda secuencia de estaciones");
    expect(other.key).not.toBe(fastest.key);
    expect(other.validation).toBe("estimated");
    // Escenario deliberado de presentación: el motor compara estrategias del
    // mismo estado de validación. Esta respuesta mixta aísla la protección de
    // la UI frente a un mensaje de confirmación de otra alternativa.
    const initial = {
      ...result,
      plan: {
        ...result.plan,
        strategies: { fastest, balanced: other, economic: null },
      },
    };
    const confirmed = {
      ...initial,
      plan: {
        ...initial.plan,
        strategies: {
          ...initial.plan.strategies,
          fastest: {
            ...fastest,
            validation: "validated",
            geometry: result.plan.session.route.geometry,
          },
        },
      },
    };
    await page.addInitScript(
      ({ initial, confirmed }) => {
        const NativeWorker = window.Worker;
        const commands: { kind: string; key?: string }[] = [];
        Object.defineProperty(window, "__electricUiCommands", {
          value: commands,
        });
        Object.defineProperty(window, "Worker", {
          value: class extends EventTarget {
            onmessage: ((event: MessageEvent) => void) | null = null;
            constructor(url: string | URL, options?: WorkerOptions) {
              super();
              // MapLibre usa un worker blob; conserva su implementación real.
              if (String(url).startsWith("blob:"))
                return new NativeWorker(url, options);
            }
            postMessage(command: {
              kind: string;
              id: number;
              key?: string;
              strategy?: string;
            }) {
              commands.push(command);
              if (command.kind === "cancel") return;
              const validation = command.kind === "validate";
              setTimeout(
                () =>
                  this.onmessage?.(
                    new MessageEvent("message", {
                      data: {
                        kind: "result",
                        id: command.id,
                        result: validation ? confirmed : initial,
                        labels: {},
                        elapsedMs: 1,
                        ...(validation
                          ? {
                              validation: "validated",
                              key: command.key,
                              strategy: command.strategy,
                            }
                          : {}),
                      },
                    }),
                  ),
                0,
              );
            }
            terminate() {}
          },
        });
      },
      JSON.parse(JSON.stringify({ initial, confirmed })),
    );
    await page.goto("/rutas/");
    await configureElectric(page);
    await calculate(page);
    await expect(page.locator("[data-trip-headline]")).toContainText(
      "Ruta estimada",
    );
    await expand(page, isMobileProject(testInfo.project.name));
    await panel(page)
      .getByRole("button", { name: "Confirmar con la ruta real" })
      .click();
    await expect(page.locator("[data-trip-headline]")).toContainText(
      "Ruta confirmada",
    );
    await expect(panel(page).getByText(/Ruta real confirmada/)).toBeVisible();
    const alternative = panel(page).getByRole("radio", {
      name: /^Equilibrada/,
    });
    await alternative.focus();
    await alternative.press("Space");
    await expect(alternative).toBeChecked();
    await expect(page.locator("[data-trip-headline]")).toContainText(
      "Ruta estimada",
    );
    await expect(panel(page).getByText(/Ruta real confirmada/)).toHaveCount(0);
    await expect(
      panel(page).getByRole("button", { name: "Confirmar con la ruta real" }),
    ).toBeVisible();
    const commands = await page.evaluate(
      () =>
        (
          window as unknown as {
            __electricUiCommands: { kind: string; key?: string }[];
          }
        ).__electricUiCommands,
    );
    expect(commands.filter((c) => c.kind === "validate")).toEqual([
      expect.objectContaining({ key: fastest.key }),
    ]);
    await capture(
      page,
      `${testInfo.project.name}-alternativa-distinta-estimada.png`,
    );
  });

  test("distingue el límite temporal eléctrico de la cuota compartida", async ({
    page,
    context,
  }) => {
    await mockElectricRouting(context);
    await context.route("https://rutas.e2e.test/v1/route", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      return route.fulfill({
        status: 429,
        contentType: "application/json",
        headers: { "Access-Control-Allow-Origin": "*" },
        body: JSON.stringify({ error: "rate-limited", message: "fixture" }),
      });
    });
    await page.goto("/rutas/");
    await configureElectric(page);
    await calculate(page);
    await expect(panel(page)).toContainText("Límite temporal de búsquedas");
    await expect(panel(page)).not.toContainText("Cuota diaria agotada");
    await expect(page.locator("[data-trip-headline]")).toHaveCount(0);
  });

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
    const stored = (await page.evaluate(selectedStoredProfile)).electric;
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
    // Regresión: tecla a tecla, «0,» no debe convertirse en «0» ni perder
    // el cero final; el punto también se admite.
    const price = tariff.getByLabel("Precio final (€/kWh)");
    const fee = tariff.getByLabel("Cargo fijo (€/sesión)");
    await price.pressSequentially("0,40");
    await expect(price).toHaveValue("0,40");
    await price.fill("");
    await price.pressSequentially("0.45");
    await expect(price).toHaveValue("0.45");
    await fee.pressSequentially("0,4,5");
    await expect(fee).toHaveValue("0,4,5");
    await tariff
      .getByRole("checkbox", { name: /Confirmo impuestos incluidos/ })
      .check();
    // Un importe mal escrito se señala al guardar, sin corregirlo en silencio.
    await dialog(page)
      .getByRole("button", { name: "Guardar vehículo" })
      .click();
    await expect(dialog(page).getByRole("alert")).toBeVisible();
    await expect(fee).toHaveAttribute("aria-invalid", "true");
    await expect(price).toHaveAttribute("aria-invalid", "false");
    // El error queda ligado a su campo, no solo al aviso general.
    await expect(fee).toHaveAccessibleDescription(
      /Escribe un importe de 0 o más/,
    );
    await expect(price).not.toHaveAttribute("aria-describedby");
    // Formatos que `Number()` aceptaría (hexadecimal y exponencial) se rechazan.
    for (const text of ["0x1A", "1e1"]) {
      await fee.fill(text);
      await dialog(page)
        .getByRole("button", { name: "Guardar vehículo" })
        .click();
      await expect(fee).toHaveAttribute("aria-invalid", "true");
    }
    await fee.fill("");
    await fee.pressSequentially("0,25");
    await price.fill("");
    await price.pressSequentially("0,45");
    await expect(price).toHaveValue("0,45");
    await dialog(page)
      .getByRole("button", { name: "Guardar vehículo" })
      .click();
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByRole("button", { name: /Vehículo/ })).toBeFocused();
    // Recuperación real desde localStorage, no solo el estado del diálogo.
    await page.reload();
    await expect(
      page.getByRole("button", { name: /Vehículo: .*Eléctrico/ }),
    ).toBeVisible();
    const stored = await page.evaluate(selectedStoredProfile);
    expect(stored.electric.tariffs[0]).toMatchObject({
      pricePerKwh: 0.45,
      sessionFeeEuros: 0.25,
    });
    await openVehicle(page);
    await dialog(page)
      .getByText("Configuración avanzada", { exact: true })
      .click();
    const recovered = dialog(page).getByRole("group", {
      name: "Tarifa personalizada 1",
    });
    await expect(recovered.getByLabel("Precio final (€/kWh)")).toHaveValue(
      "0,45",
    );
    await expect(recovered.getByLabel("Cargo fijo (€/sesión)")).toHaveValue(
      "0,25",
    );
    await expect(recovered.getByLabel("Origen", { exact: true })).toHaveValue(
      "Tarifa sintética E2E",
    );
    await dialog(page)
      .getByRole("button", { name: "Guardar vehículo" })
      .click();
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByRole("button", { name: /Vehículo/ })).toBeFocused();
    await calculate(page);
    await expect(page.locator("[data-trip-headline]")).toBeVisible();
    await expand(page, isMobileProject(testInfo.project.name));
    const economic = panel(page).getByRole("radio", { name: /^Económica/ });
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
      page.getByRole("button", { name: /Vehículo: .*Eléctrico/ }),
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
      panel(page).getByRole("radio", { name: /^Económica/ }),
    ).toBeDisabled();
    await expect(panel(page)).toContainText(
      "La económica no se puede calcular",
    );
    await expect(page.locator("[data-trip-headline]")).toContainText(
      "coste desconocido",
    );
    await expect(panel(page)).toContainText("rendimiento del 90 %");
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
    await expect(panel(page)).toContainText("Ruta real confirmada");
    // Regresión: el mensaje acompaña al estado real de cada alternativa al
    // cambiar de estrategia, coincida o no con la confirmada.
    for (const name of [/^Equilibrada/, /^Más rápida/]) {
      const radio = panel(page).getByRole("radio", { name });
      if (!(await radio.isEnabled())) continue;
      await radio.focus();
      await radio.press("Space");
      await expect(radio).toBeChecked();
      const confirmed = await page
        .locator("[data-trip-headline]")
        .getByText("Ruta confirmada", { exact: true })
        .count();
      await expect(panel(page).getByText(/Ruta real confirmada/)).toHaveCount(
        confirmed,
      );
    }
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

  test("conserva los perfiles de combustión y eléctrico al cambiar de uno a otro", async ({
    page,
    context,
  }) => {
    await mockElectricRouting(context);
    await page.goto("/rutas/");
    await setVehicle(page, { tank: "55", consumption: "7,2" });
    await configureElectric(page);
    // En móvil el nivel al salir se ajusta con el viaje elegido.
    await choosePlace(page, "Salida", "Madrid");
    await choosePlace(page, "Destino", "Barcelona");
    await openVehicle(page);
    const profiles = dialog(page).getByRole("radio");
    await expect(profiles).toHaveCount(2);
    await dialog(page)
      .getByRole("radio", { name: /Mi coche/ })
      .check();
    await expect(dialog(page).getByLabel(/^Depósito/)).toHaveValue("55");
    await expect(dialog(page).getByLabel(/Consumo medio/)).toHaveValue("7,2");
    await dialog(page)
      .getByRole("radio", { name: /Mi eléctrico/ })
      .check();
    await expect(dialog(page).getByLabel(/^Batería útil/)).toHaveValue("60");
    await dialog(page)
      .getByRole("button", { name: "Cerrar sin guardar" })
      .click();
    await expect(dialog(page)).toBeHidden();
    await page.reload();
    await expect(
      page.getByRole("button", { name: /Vehículo: Mi eléctrico/ }),
    ).toBeVisible();
    await expectDepartureLevel(page, "75");
    await openVehicle(page);
    await expect(
      dialog(page).getByRole("radio", { name: /Mi eléctrico/ }),
    ).toBeChecked();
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
    // El 429 «quota» del servicio es la cuota diaria, no un límite temporal
    // ni el presupuesto local del cálculo.
    await expect(panel(page)).toContainText("Cuota diaria agotada");
    await expect(page.locator("[data-trip-headline]")).toHaveCount(0);
  });
});
