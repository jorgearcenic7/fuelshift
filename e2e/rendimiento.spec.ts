import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { brotliCompressSync, gzipSync } from "node:zlib";

import { expect, test } from "./fixtures";

// Medición del mapa energético con el volumen nacional real: gasolineras de
// MITECO y el conjunto RIPREE preparado en out/data/recarga
// (npm run data:prepare-charging && npm run build:e2e). Solo bajo demanda:
//   RENDIMIENTO=1 npx playwright test e2e/rendimiento.spec.ts --project=chromium-escritorio
// Escribe los resultados en .screenshots/rendimiento.json. No compara con un
// umbral fijo salvo los objetivos acordados; el dispositivo condiciona las cifras.

test.skip(!process.env.RENDIMIENTO, "Medición bajo demanda (RENDIMIENTO=1).");
// Con RENDIMIENTO_GPU=1 se usa la GPU del equipo (ANGLE sobre Direct3D 11 en
// Windows) en lugar del WebGL por software de las demás pruebas.
if (process.env.RENDIMIENTO_GPU) {
  test.use({
    launchOptions: {
      args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"],
    },
  });
}
test.setTimeout(240_000);

const percentile = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[
    Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  ]!;
};

test("volumen nacional: índice, filtros, navegación y memoria", async ({
  page,
}, testInfo) => {
  test.skip(
    !existsSync("out/data/recarga/index.json"),
    "Falta el conjunto RIPREE real en out/data/recarga.",
  );
  const indexBytes = readFileSync("out/data/recarga/index.json");
  const provinceRequests: string[] = [];
  page.on("request", (request) => {
    if (/\/data\/recarga\/provinces\//.test(request.url())) {
      provinceRequests.push(request.url());
    }
  });

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.getByText(/gasolineras en España/)).toBeVisible({
    timeout: 90_000,
  });
  await expect(
    page.getByText(/\d+ emplazamientos de recarga en España/),
  ).toBeVisible({
    timeout: 60_000,
  });
  await page.waitForFunction(
    () =>
      (
        window as { __fuelshiftMap?: { loaded: () => boolean } }
      ).__fuelshiftMap?.loaded(),
    null,
    { timeout: 90_000 },
  );
  // Tiempo real desde la navegación hasta la base mínima y hasta que la
  // pantalla de carga se retira y el mapa queda utilizable.
  await expect(page.locator("[data-boot]")).toHaveAttribute(
    "data-boot",
    "done",
    { timeout: 30_000 },
  );
  const bootMs = await page.evaluate(() => {
    const measure = (name: string) =>
      performance
        .getEntriesByName(name, "measure")
        .map((entry) => Math.round(entry.duration))[0] ?? null;
    return {
      baseReady: measure("fuelshift:base-lista"),
      usable: measure("fuelshift:mapa-utilizable"),
    };
  });
  const provincesBeforeDetail = provinceRequests.length;
  const features = await page.evaluate(() => {
    const map = (
      window as unknown as {
        __fuelshiftMap: {
          getSource: (id: string) => { _data?: { features?: unknown[] } };
        };
      }
    ).__fuelshiftMap;
    // Recuento de la fuente común (gasolineras + cargadores).
    return (
      map.getSource("stations") as unknown as {
        serialize: () => { data: { features: unknown[] } };
      }
    ).serialize().data.features.length;
  });

  // --- Filtros: desde el cambio hasta que el mapa queda inactivo ---
  const filterButton = page.getByRole("button", { name: /^Filtros/ });
  await filterButton.click();
  const actions: { label: string; run: () => Promise<void> }[] = [];
  const connector = page.getByLabel("Conector", { exact: true });
  const power = page.getByLabel("Potencia mínima");
  for (const value of ["IEC_62196_T2_COMBO", "CHADEMO", "IEC_62196_T2", ""]) {
    actions.push({
      label: `conector ${value || "cualquiera"}`,
      run: () => connector.selectOption(value).then(() => undefined),
    });
  }
  for (const value of ["50", "150", "22", ""]) {
    actions.push({
      label: `potencia ${value || "cualquiera"}`,
      run: () => power.selectOption(value).then(() => undefined),
    });
  }
  for (const name of ["DC", "AC", "Cualquiera"]) {
    actions.push({
      label: `corriente ${name}`,
      run: () => page.getByRole("button", { name, exact: true }).click(),
    });
  }
  for (const name of [
    /^Gasolineras/,
    /^Gasolineras/,
    /^Cargadores/,
    /^Cargadores/,
  ]) {
    actions.push({
      label: `tipo ${String(name)}`,
      run: () => page.getByRole("button", { name }).click(),
    });
  }
  const timings: { label: string; ms: number }[] = [];
  const idleTimings: number[] = [];
  for (let round = 0; round < 2; round += 1) {
    for (const action of actions) {
      await page.evaluate(() => {
        const target = window as unknown as {
          __timing: { start: number; data?: number; idle: Promise<number> };
          __fuelshiftMap: {
            on: (
              type: string,
              fn: (event: Record<string, unknown>) => void,
            ) => void;
            off: (
              type: string,
              fn: (event: Record<string, unknown>) => void,
            ) => void;
            once: (type: string, fn: () => void) => void;
          };
        };
        const map = target.__fuelshiftMap;
        const timing: { start: number; data?: number; idle: Promise<number> } =
          {
            start: performance.now(),
            idle: Promise.resolve(0),
          };
        // Datos nuevos aplicados en la fuente común (gasolineras y cargadores).
        const onData = (event: Record<string, unknown>) => {
          if (
            event.sourceId === "stations" &&
            event.isSourceLoaded === true &&
            event.sourceDataType !== "metadata"
          ) {
            timing.data ??= performance.now();
          }
        };
        map.on("sourcedata", onData);
        timing.idle = new Promise((resolve) =>
          map.once("idle", () => {
            map.off("sourcedata", onData);
            resolve(performance.now());
          }),
        );
        target.__timing = timing;
      });
      await action.run();
      const { ms, idleMs } = await page.evaluate(async () => {
        const { __timing: timing } = window as unknown as {
          __timing: { start: number; data?: number; idle: Promise<number> };
        };
        const idle = await timing.idle;
        return {
          ms: (timing.data ?? idle) - timing.start,
          idleMs: idle - timing.start,
        };
      });
      idleTimings.push(idleMs);
      timings.push({ label: action.label, ms });
    }
  }
  const filterMs = timings.map((timing) => timing.ms);

  // --- Navegación: fotogramas durante desplazamientos y zooms ---
  const fps = await page.evaluate(async () => {
    const map = (
      window as unknown as {
        __fuelshiftMap: {
          jumpTo: (o: unknown) => void;
          easeTo: (o: unknown) => void;
        };
      }
    ).__fuelshiftMap;
    map.jumpTo({ center: [-3.7, 40.4], zoom: 6 });
    const frames: number[] = [];
    let last = performance.now();
    let running = true;
    const tick = (now: number) => {
      frames.push(now - last);
      last = now;
      if (running) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    const steps: [number, number, number][] = [
      [-3.7, 40.4, 9],
      [2.17, 41.39, 8],
      [-0.38, 39.47, 10],
      [-5.98, 37.39, 7],
      [-8.41, 43.36, 9],
      [-3.7, 40.42, 13],
      [-3.69, 40.41, 15],
      [-3.7, 40.4, 6],
    ];
    for (const [lng, lat, zoom] of steps) {
      map.easeTo({ center: [lng, lat], zoom, duration: 900 });
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    running = false;
    const perSecond: number[] = [];
    let elapsed = 0;
    let count = 0;
    for (const frame of frames.slice(1)) {
      elapsed += frame;
      count += 1;
      if (elapsed >= 1000) {
        perSecond.push((count * 1000) / elapsed);
        elapsed = 0;
        count = 0;
      }
    }
    perSecond.sort((a, b) => a - b);
    return {
      median: perSecond[Math.floor(perSecond.length / 2)] ?? 0,
      min: perSecond[0] ?? 0,
      samples: perSecond.length,
    };
  });

  // --- Detalle: una sola provincia por ficha y caché acotada ---
  const heapBefore = await page.evaluate(
    () =>
      (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
        ?.usedJSHeapSize ?? null,
  );
  const tab = page.getByRole("radio", { name: "Cargadores" });
  await tab.check({ force: true });
  const firstRow = page.locator("[data-charging-row]").first();
  const detailStart = Date.now();
  await firstRow.click();
  await expect(
    page.locator("[data-charging-detail] .charging-evse").first(),
  ).toBeVisible({
    timeout: 30_000,
  });
  const detailMs = Date.now() - detailStart;
  const heapAfter = await page.evaluate(
    () =>
      (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
        ?.usedJSHeapSize ?? null,
  );

  const renderer = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl");
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    return info ? String(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL)) : null;
  });
  const result = {
    project: testInfo.project.name,
    renderer,
    index: {
      rawBytes: indexBytes.length,
      gzipBytes: gzipSync(indexBytes, { level: 9 }).length,
      brotliBytes: brotliCompressSync(indexBytes).length,
    },
    features,
    provinceRequestsBeforeDetail: provincesBeforeDetail,
    provinceRequestsAfterOneDetail: provinceRequests.length,
    filters: {
      samples: filterMs.length,
      p50: percentile(filterMs, 50),
      p95: percentile(filterMs, 95),
      max: Math.max(...filterMs),
      // Hasta que el mapa queda inactivo: incluye transiciones de símbolos y
      // teselas del mapa base; informativo, no es el objetivo de 200 ms.
      // Filtros de recarga (conector, potencia, corriente) y cambios de tipo de
      // instalación, que añaden o quitan unos 12 000 puntos de golpe.
      chargingFiltersP95: percentile(
        timings.filter((t) => !t.label.startsWith("tipo")).map((t) => t.ms),
        95,
      ),
      typeToggleP95: percentile(
        timings.filter((t) => t.label.startsWith("tipo")).map((t) => t.ms),
        95,
      ),
      idleP50: percentile(idleTimings, 50),
      idleP95: percentile(idleTimings, 95),
      slowest: [...timings].sort((a, b) => b.ms - a.ms).slice(0, 3),
    },
    bootMs,
    navigationFps: fps,
    detailMs,
    heapMB: {
      before: heapBefore && Math.round(heapBefore / 1048576),
      afterDetail: heapAfter && Math.round(heapAfter / 1048576),
    },
  };
  mkdirSync(".screenshots", { recursive: true });
  writeFileSync(
    `.screenshots/rendimiento-${testInfo.project.name}${process.env.RENDIMIENTO_GPU ? "-gpu" : ""}.json`,
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result, null, 2));

  // Objetivos acordados que no dependen del dispositivo.
  expect(result.index.gzipBytes).toBeLessThan(1024 * 1024);
  expect(result.provinceRequestsBeforeDetail).toBe(0);
  expect(result.provinceRequestsAfterOneDetail).toBe(1);
});
