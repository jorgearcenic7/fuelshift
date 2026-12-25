// Build de pruebas E2E: el servicio de rutas apunta a un dominio reservado
// (.test, RFC 2606) que Playwright intercepta. Así ninguna prueba puede llamar
// al Worker de producción ni gastar cuota de Geoapify, aunque falle una
// simulación. La variable del proceso tiene prioridad sobre `.env.local`.
// Debe coincidir con ROUTING_URL de e2e/routing-mock.ts.
import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { generate as generateLocalPages } from "../scripts/local-pages.mjs";
import { serviceHeaders } from "../scripts/prepare-service-headers.mjs";

export const E2E_ROUTING_URL = "https://rutas.e2e.test";
// Sugerencias: Worker simulado en otro dominio reservado y la clave pública de
// pruebas de Turnstile que Cloudflare documenta («siempre supera»). El script
// del widget también se sustituye en las pruebas (e2e/feedback-mock.ts).
export const E2E_FEEDBACK_URL = "https://sugerencias.e2e.test";
export const E2E_TURNSTILE_SITE_KEY = "1x00000000000000000000AA";
export const E2E_ANALYTICS_URL = "https://analitica.e2e.test";

const mode = process.env.FUELSHIFT_E2E_SERVICES;
if (mode && !["on", "off"].includes(mode)) {
  throw new Error("FUELSHIFT_E2E_SERVICES solo admite on/off.");
}
const env = {
  ...process.env,
  NEXT_PUBLIC_ROUTING_URL: E2E_ROUTING_URL,
  NEXT_PUBLIC_ADMIN_E2E: "true",
  NEXT_PUBLIC_ENABLE_DGT_DISCOVERY: "true",
  NEXT_PUBLIC_FEEDBACK_URL: mode === "off" ? "" : E2E_FEEDBACK_URL,
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: mode === "off" ? "" : E2E_TURNSTILE_SITE_KEY,
  NEXT_PUBLIC_ANALYTICS_ENABLED: mode === "on" ? "true" : "false",
  NEXT_PUBLIC_ANALYTICS_URL: E2E_ANALYTICS_URL,
  NEXT_PUBLIC_WEB_ANALYTICS_ENABLED: mode === "on" ? "true" : "false",
  NEXT_PUBLIC_WEB_ANALYTICS_TOKEN: "a".repeat(32),
};

const next = fileURLToPath(
  new URL("../node_modules/next/dist/bin/next", import.meta.url),
);
const result = spawnSync(process.execPath, [next, "build"], {
  stdio: "inherit",
  env,
});
if (result.status === 0) {
  const headers = serviceHeaders(
    await readFile("public/_headers", "utf8"),
    env,
  );
  // La CSP del artefacto de prueba tampoco permite el Worker de rutas real.
  await writeFile(
    "out/_headers",
    headers.replaceAll(
      "https://fuelshift-rutas.jorgearcenic7.workers.dev",
      E2E_ROUTING_URL,
    ),
  );
  // Mismo postbuild que producción: páginas por provincia y municipio.
  await generateLocalPages("out");
}
process.exit(result.status ?? 1);
