// Prueba controlada del widget Turnstile real (ADR 0013, punto 4). Solo para el
// propietario, con `localhost` añadido temporalmente a los hostnames del widget.
// Registra qué guarda el navegador; no envía el token a ningún servidor, no usa
// el Worker ni D1 y nunca imprime el token, solo su longitud.
//
// Uso: node scripts/probe-turnstile-storage.mjs <clave-de-sitio> [salida.json]
import { writeFile } from "node:fs/promises";

import { chromium } from "@playwright/test";

const siteKey = process.argv[2];
const output = process.argv[3];
if (!/^[\w-]{1,100}$/.test(siteKey ?? "")) {
  console.error(
    "Uso: node scripts/probe-turnstile-storage.mjs <clave-de-sitio>",
  );
  process.exit(2);
}

const ORIGIN = "http://localhost:8788";
// La clave de sitio es pública; se inserta como JSON para evitar inyección.
const PAGE = `<!doctype html><html lang="es"><meta charset="utf-8">
<title>Prueba Turnstile</title>
<button id="cargar">Cargar widget</button><div id="widget"></div>
<script>
  window.__probe = { tokenLength: 0, error: null };
  document.getElementById("cargar").addEventListener("click", () => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.onload = () => turnstile.render("#widget", {
      sitekey: ${JSON.stringify(siteKey)},
      callback: (token) => { window.__probe.tokenLength = token.length; },
      "error-callback": (code) => { window.__probe.error = String(code); },
    });
    document.head.append(script);
  });
</script></html>`;

async function frameStorage(frame) {
  try {
    return await frame.evaluate(async () => ({
      origin: location.origin,
      localStorage: Object.keys(localStorage),
      sessionStorage: Object.keys(sessionStorage),
      indexedDB: indexedDB.databases
        ? (await indexedDB.databases()).map((db) => db.name)
        : "no disponible",
    }));
  } catch {
    // Un marco de otro origen puede no ser accesible; se anota sin inventar datos.
    return { url: frame.url(), inaccesible: true };
  }
}

async function snapshot(context, page, moment) {
  return {
    moment,
    at: new Date().toISOString(),
    cookies: (await context.cookies()).map(
      ({ name, domain, path, expires, httpOnly, secure, sameSite }) => ({
        name,
        domain,
        path,
        expires,
        httpOnly,
        secure,
        sameSite,
      }),
    ),
    frames: await Promise.all(page.frames().map(frameStorage)),
  };
}

const browser = await chromium.launch({ headless: false });
const context = await browser.newContext();
const page = await context.newPage();
const hosts = new Set();
page.on("request", (request) => hosts.add(new URL(request.url()).host));
await page.route(`${ORIGIN}/**`, (route) =>
  route.fulfill({ contentType: "text/html; charset=utf-8", body: PAGE }),
);

const report = {
  browser: `chromium ${browser.version()}`,
  snapshots: [],
};
await page.goto(`${ORIGIN}/`);
report.snapshots.push(await snapshot(context, page, "antes del widget"));
await page.click("#cargar");
await page
  .frameLocator("iframe[src*='challenges.cloudflare.com']")
  .locator("body")
  .waitFor({ timeout: 30_000 });
report.snapshots.push(await snapshot(context, page, "widget mostrado"));
console.log(
  "Si el widget pide interacción, resuélvelo en la ventana (máx. 2 min).",
);
await page
  .waitForFunction(
    () => window.__probe.tokenLength > 0 || window.__probe.error,
    {
      timeout: 120_000,
    },
  )
  .catch(() => undefined);
report.result = await page.evaluate(() => window.__probe);
report.snapshots.push(await snapshot(context, page, "tras el desafío"));
report.hosts = [...hosts].sort();
await browser.close();

const json = JSON.stringify(report, null, 2);
if (output) await writeFile(output, json);
console.log(json);
