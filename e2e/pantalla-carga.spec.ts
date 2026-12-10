import { expect, test, type Page } from "./fixtures";

import { mockCharging, type ChargingScenario } from "./charging-mock";
import { SPLASH_TIMING } from "../src/components/splash/splash-controller";
import { mockRouting } from "./routing-mock";

// Pantalla de carga de la portada: HTML estático, avance real del trazo del
// logotipo, cierre y salida hacia el mapa, carga parcial, fallo crítico con
// reintento, espera larga, movimiento reducido, página sin JavaScript y
// JavaScript que no llega a hidratar. Datos de carburantes del
// build; recarga y rutas simulados. Mapa base sintético: las teselas reales
// harían depender los plazos de la red.

const splash = (page: Page) => page.locator(".boot-splash");
const boot = (page: Page) => page.locator("[data-boot]");
// Sale con la base lista o, con la CPU saturada por otras suites en paralelo,
// por el límite máximo de espera: nunca se queda bloqueada. Los plazos exactos
// los cubren las pruebas unitarias del controlador.
const ENTERED = /^(ready|timeout)$/;

async function prepare(page: Page, charging: ChargingScenario = "ok") {
  await mockCharging(page, charging);
  await mockRouting(page);
}

/** Avance accesible y desplazamiento del trazo en este momento. */
async function stroke(page: Page) {
  const bar = splash(page).getByRole("progressbar");
  return {
    value: await bar.getAttribute("aria-valuenow"),
    offset: await splash(page)
      .locator(".boot-splash__progress")
      .evaluate((node) => getComputedStyle(node).strokeDashoffset),
  };
}

const step = (page: Page, label: string) =>
  splash(page).locator(".boot-splash__step", { hasText: label });

/** Duración de las marcas de rendimiento (null si no se han marcado). */
function marks(page: Page) {
  return page.evaluate(() => {
    const measure = (name: string) =>
      performance.getEntriesByName(name, "measure")[0]?.duration ?? null;
    return {
      base: measure("fuelshift:base-lista"),
      dismissed: measure("fuelshift:pantalla-retirada"),
      usable: measure("fuelshift:mapa-utilizable"),
    };
  });
}

test.describe("pantalla de carga", () => {
  test.use({ syntheticMap: true });

  test("viene en el HTML estático con su CSS crítico", async ({ request }) => {
    const html = await (await request.get("/")).text();
    expect(html).toContain('class="boot-splash"');
    expect(html).toContain("Preparando el mapa energético de España");
    // Antes de hidratar no hay nada medible: modo indeterminado, solo CSS.
    expect(html).toContain('data-mode="indeterminate"');
    expect(html).toContain('class="boot-splash__progress"');
    expect(html).not.toContain("aria-valuenow");
    expect(html).toContain(".boot-splash{position:fixed");
    expect(html).toContain(
      "<noscript><style>.boot-splash{display:none}</style></noscript>",
    );
  });

  test("se retira al tener la base mínima y mide el tiempo hasta el mapa utilizable", async ({
    page,
  }, testInfo) => {
    await prepare(page);
    // Momento de cada fase, para comprobar dónde se marca «utilizable».
    await page.addInitScript(() => {
      const phases: Record<string, number> = {};
      (window as unknown as { __bootPhases: typeof phases }).__bootPhases =
        phases;
      new MutationObserver(() => {
        const phase = document
          .querySelector("[data-boot]")
          ?.getAttribute("data-boot");
        if (phase && !(phase in phases)) phases[phase] = performance.now();
        if (document.querySelector(".boot-splash[data-complete]")) {
          phases.cierre ??= performance.now();
        }
      }).observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["data-boot", "data-complete"],
      });
    });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(boot(page)).toHaveAttribute("data-boot", "done", {
      timeout: 45_000,
    });
    await expect(splash(page)).toHaveCount(0);
    // La aplicación queda interactiva y con los datos completos.
    await expect(boot(page)).not.toHaveAttribute("inert", "");
    await expect(page.getByText(/gasolineras en España/)).toBeVisible({
      timeout: 45_000,
    });
    await expect(
      page.getByText("4 emplazamientos de recarga en España"),
    ).toBeVisible();
    await expect(boot(page)).toHaveAttribute("data-boot-exit", ENTERED);
    const timings = {
      ...(await marks(page)),
      ...(await page.evaluate(() => ({
        phases: (window as unknown as { __bootPhases: Record<string, number> })
          .__bootPhases,
        exit: document
          .querySelector("[data-boot]")
          ?.getAttribute("data-boot-exit"),
      }))),
    };
    expect(timings.dismissed).not.toBeNull();
    expect(timings.usable).not.toBeNull();
    // La retirada se marca al empezar el fundido, no al terminarlo.
    expect(Math.abs(timings.dismissed! - timings.phases.leaving!)).toBeLessThan(
      100,
    );
    expect(timings.dismissed!).toBeLessThan(timings.phases.done!);
    // «Utilizable» exige además la base lista: nunca antes de la retirada.
    expect(timings.usable!).toBeGreaterThanOrEqual(timings.dismissed!);
    expect(timings.usable!).toBeGreaterThanOrEqual(timings.base!);
    if (timings.exit === "ready") {
      // Salió por tener la base: retirada y utilizable se marcan en el mismo
      // efecto, con dos llamadas seguidas (décimas de milisegundo).
      expect(timings.usable! - timings.dismissed!).toBeLessThan(5);
      // Con todo cargado y la pantalla vista, pasa por el cierre (punto verde)
      // y funde después.
      expect(timings.phases.cierre).toBeDefined();
      expect(timings.phases.leaving!).toBeGreaterThan(timings.phases.cierre!);
    }
    await testInfo.attach("mapa-utilizable.json", {
      body: JSON.stringify(
        Object.fromEntries(
          Object.entries({ ...timings, ...timings.phases }).map(([k, v]) => [
            k,
            typeof v === "number" ? Math.round(v) : v,
          ]),
        ),
      ),
      contentType: "application/json",
    });
  });

  test("el trazo solo avanza cuando termina un paso real", async ({ page }) => {
    await prepare(page);
    // El índice de recarga no responde: carburantes y mapa terminan.
    await page.route("**/data/recarga/index.json", () => undefined);
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(splash(page)).toHaveAttribute("data-mode", "determinate");
    await expect(splash(page)).toContainText("Cargando puntos de recarga", {
      timeout: 30_000,
    });
    await expect(step(page, "Gasolineras")).toHaveAttribute(
      "data-state",
      "done",
    );
    await expect(step(page, "Cargadores")).toHaveAttribute(
      "data-state",
      "active",
    );
    await expect(step(page, "Mapa")).toHaveAttribute("data-state", "done", {
      timeout: 15_000,
    });
    // Dos tercios terminados y sin cifras en pantalla.
    await expect(splash(page).getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "67",
    );
    await expect(splash(page)).not.toContainText("%");
    // Sin temporizadores: mientras nada termina, el trazo no se mueve.
    const before = await stroke(page);
    await page.waitForTimeout(1_500);
    expect(await stroke(page)).toEqual(before);
  });

  test("con el mapa base pendiente, el trazo se queda y late el destino", async ({
    page,
  }) => {
    await prepare(page);
    // El estilo del mapa base no responde: no tiene avance medible.
    await page.route(
      "https://tiles.openfreemap.org/styles/**",
      () => undefined,
    );
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(splash(page)).toContainText("Preparando el mapa", {
      timeout: 30_000,
    });
    await expect(step(page, "Mapa")).toHaveAttribute("data-state", "active");
    await expect(step(page, "Gasolineras")).toHaveAttribute(
      "data-state",
      "done",
    );
    await expect(step(page, "Cargadores")).toHaveAttribute(
      "data-state",
      "done",
    );
    const before = await stroke(page);
    expect(before.value).toBe("67");
    await page.waitForTimeout(1_500);
    expect(await stroke(page)).toEqual(before);
    // La actividad la indica el anillo de destino.
    expect(
      await splash(page)
        .locator(".boot-splash__target")
        .evaluate((node) => getComputedStyle(node).animationName),
    ).toBe("boot-splash-beat");
  });

  test("con provincias fallidas no dice «Todo listo» ni muestra el cierre verde", async ({
    page,
  }) => {
    await prepare(page);
    await page.route("**/data/miteco/provinces/28.json", (route) =>
      route.fulfill({ status: 500, body: "" }),
    );
    // El mapa base espera: así se puede ver el estado parcial antes de salir.
    const held: (() => Promise<void>)[] = [];
    await page.route("https://tiles.openfreemap.org/styles/**", (route) => {
      held.push(() => route.fallback());
    });
    // Registro de todo lo que llega a verse, hasta retirarse.
    await page.addInitScript(() => {
      const seen = { texts: new Set<string>(), complete: false };
      (window as unknown as { __seen: typeof seen }).__seen = seen;
      new MutationObserver(() => {
        const node = document.querySelector(".boot-splash__status");
        if (node?.textContent) seen.texts.add(node.textContent);
        if (document.querySelector(".boot-splash[data-complete]")) {
          seen.complete = true;
        }
      }).observe(document, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
    });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(step(page, "Gasolineras")).toHaveAttribute(
      "data-state",
      "partial",
      { timeout: 30_000 },
    );
    await expect(step(page, "Gasolineras")).toContainText("incompleto");
    await expect(step(page, "Cargadores")).toHaveAttribute(
      "data-state",
      "done",
    );
    await expect(step(page, "Mapa")).toHaveAttribute("data-state", "active");

    for (const release of held.splice(0)) await release();
    await page.unroute("https://tiles.openfreemap.org/styles/**");
    await expect(boot(page)).toHaveAttribute("data-boot", "done", {
      timeout: 45_000,
    });
    await expect(boot(page)).toHaveAttribute("data-boot-exit", ENTERED);
    const seen = await page.evaluate(() => {
      const value = (
        window as unknown as {
          __seen: { texts: Set<string>; complete: boolean };
        }
      ).__seen;
      return { texts: [...value.texts], complete: value.complete };
    });
    expect(seen.complete).toBe(false);
    expect(seen.texts).not.toContain("Todo listo");
    await expect(
      page.getByText("No se pudieron cargar 1 provincias."),
    ).toBeVisible();
  });

  test("sin carburantes ni cargadores ofrece reintentar y el reintento entra al mapa", async ({
    page,
  }) => {
    // Con cargadores disponibles, el fallo de carburantes no tapa el mapa
    // (lo cubre mapa-energetico.spec.ts); aquí fallan las dos fuentes.
    await prepare(page, "index-error");
    let failing = true;
    await page.route("**/data/miteco/manifest.json", (route) =>
      failing ? route.fulfill({ status: 503, body: "" }) : route.fallback(),
    );
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const alert = splash(page).getByRole("alert");
    await expect(alert).toContainText(
      "No se pudieron cargar los precios de carburantes",
      { timeout: 30_000 },
    );
    const retry = page.getByRole("button", { name: "Reintentar" });
    await expect(retry).toBeFocused();
    // La aplicación sigue inerte bajo la pantalla mientras hay error.
    await expect(boot(page)).toHaveAttribute("inert", "");

    failing = false;
    await retry.click();
    await expect(boot(page)).toHaveAttribute("data-boot", "done", {
      timeout: 45_000,
    });
    await expect(boot(page)).toHaveAttribute("data-boot-exit", ENTERED);
    await expect(page.getByText(/gasolineras en España/)).toBeVisible({
      timeout: 45_000,
    });
    await expect(
      page.getByText("Emplazamientos de recarga no disponibles"),
    ).toBeVisible();
  });

  test("tras 8 s avisa de la espera y permite entrar sin esperar", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await prepare(page);
    // El índice de recarga no responde: la base mínima no se completa.
    await page.route("**/data/recarga/index.json", () => undefined);
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(splash(page)).toContainText(
      "Está tardando más de lo normal…",
      { timeout: 15_000 },
    );
    await page.getByRole("button", { name: "Entrar sin esperar" }).click();
    await expect(boot(page)).toHaveAttribute("data-boot", "done");
    await expect(boot(page)).toHaveAttribute("data-boot-exit", "skipped");
    // Retirada no es lo mismo que mapa utilizable: la base sigue incompleta.
    const timings = await marks(page);
    expect(timings.dismissed).not.toBeNull();
    expect(timings.base).toBeNull();
    expect(timings.usable).toBeNull();
    // Lo que falta sigue cargando dentro de la aplicación, con su aviso.
    await expect(
      page.getByText("Cargando emplazamientos de recarga…"),
    ).toBeVisible();
  });

  test("con movimiento reducido no hay latido ni onda", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await prepare(page);
    await page.route("**/data/recarga/index.json", () => undefined);
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(splash(page)).toContainText("Cargando puntos de recarga", {
      timeout: 30_000,
    });
    const animation = (selector: string, pseudo?: string) =>
      splash(page)
        .locator(selector)
        .evaluate(
          (node, pseudoElement) =>
            getComputedStyle(node, pseudoElement).animationName,
          pseudo,
        );
    expect(await animation(".boot-splash__target")).toBe("none");
    expect(
      await animation('.boot-splash__step[data-state="active"]', "::before"),
    ).toBe("none");
    expect(
      await splash(page)
        .locator(".boot-splash__wave")
        .evaluate((node) => getComputedStyle(node).display),
    ).toBe("none");
    // El trazo sigue reflejando el avance real.
    await expect(splash(page).getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "67",
    );
  });
});

test.describe("sin JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("la pantalla de carga no tapa la página", async ({ page }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(splash(page)).toBeHidden();
    await expect(
      page.getByRole("link", { name: "FuelShift" }).first(),
    ).toBeVisible();
  });
});

test.describe("JavaScript que no llega a hidratar", () => {
  test.use({ syntheticMap: true });

  test("la pantalla se retira sola a la espera máxima desde el primer pintado", async ({
    page,
  }, testInfo) => {
    test.setTimeout(60_000);
    await prepare(page);
    // Ningún script de la aplicación llega: la página nunca hidrata. El CSS
    // sí, para que la pantalla se pinte como en producción.
    await page.route(/\/_next\/static\/chunks\/.*\.js(\?.*)?$/, (route) =>
      route.abort("failed"),
    );
    await page.addInitScript(() => {
      const record = {
        lastOpaqueAt: null as number | null,
        hiddenAt: null as number | null,
      };
      (window as unknown as { __escape: typeof record }).__escape = record;
      const tick = () => {
        const node = document.querySelector(".boot-splash");
        if (node) {
          const style = getComputedStyle(node);
          if (style.visibility === "hidden") {
            record.hiddenAt = performance.now();
            return;
          }
          if (style.opacity === "1") record.lastOpaqueAt = performance.now();
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(splash(page)).toHaveAttribute("data-mode", "indeterminate");
    await page.waitForFunction(
      () =>
        (window as unknown as { __escape: { hiddenAt: number | null } })
          .__escape.hiddenAt !== null,
      undefined,
      { timeout: 30_000 },
    );
    const result = await page.evaluate(() => {
      const paints = performance.getEntriesByType("paint");
      const first =
        paints.find((entry) => entry.name === "first-paint") ??
        paints.find((entry) => entry.name === "first-contentful-paint");
      const { lastOpaqueAt, hiddenAt } = (
        window as unknown as {
          __escape: { lastOpaqueAt: number; hiddenAt: number };
        }
      ).__escape;
      const center = document.elementFromPoint(
        window.innerWidth / 2,
        window.innerHeight / 2,
      );
      return {
        paint: first?.startTime ?? null,
        lastOpaqueAt,
        hiddenAt,
        coversCenter: center?.closest(".boot-splash") !== null,
      };
    });
    expect(result.paint).not.toBeNull();
    const { maxWaitMs, exitMs } = SPLASH_TIMING;
    const shownFor = result.lastOpaqueAt - result.paint!;
    const hiddenAfter = result.hiddenAt - result.paint!;
    await testInfo.attach("salida-emergencia.json", {
      body: JSON.stringify({ ...result, shownFor, hiddenAfter }),
      contentType: "application/json",
    });
    // Visible y opaca hasta poco antes de la espera máxima…
    expect(shownFor).toBeGreaterThan(maxWaitMs - 1_000);
    // …y oculta al cumplirla más el fundido, con margen para el reloj de la
    // animación y un fotograma. No antes.
    expect(hiddenAfter).toBeGreaterThanOrEqual(maxWaitMs - 300);
    expect(hiddenAfter).toBeLessThan(maxWaitMs + exitMs + 1_500);
    // La página queda al alcance: la capa no recibe el puntero.
    expect(result.coversCenter).toBe(false);
    await page
      .getByRole("link", { name: "FuelShift" })
      .first()
      .click({ trial: true, timeout: 2_000 });
  });
});
