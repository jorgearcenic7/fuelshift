// Build de pruebas E2E: el servicio de rutas apunta a un dominio reservado
// (.test, RFC 2606) que Playwright intercepta. Así ninguna prueba puede llamar
// al Worker de producción ni gastar cuota de Geoapify, aunque falle una
// simulación. La variable del proceso tiene prioridad sobre `.env.local`.
// Debe coincidir con ROUTING_URL de e2e/routing-mock.ts.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const E2E_ROUTING_URL = "https://rutas.e2e.test";
// Sugerencias: Worker simulado en otro dominio reservado y la clave pública de
// pruebas de Turnstile que Cloudflare documenta («siempre supera»). El script
// del widget también se sustituye en las pruebas (e2e/feedback-mock.ts).
export const E2E_FEEDBACK_URL = "https://sugerencias.e2e.test";
export const E2E_TURNSTILE_SITE_KEY = "1x00000000000000000000AA";

const next = fileURLToPath(
  new URL("../node_modules/next/dist/bin/next", import.meta.url),
);
const result = spawnSync(process.execPath, [next, "build"], {
  stdio: "inherit",
  env: {
    ...process.env,
    NEXT_PUBLIC_ROUTING_URL: E2E_ROUTING_URL,
    NEXT_PUBLIC_FEEDBACK_URL: E2E_FEEDBACK_URL,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: E2E_TURNSTILE_SITE_KEY,
  },
});
process.exit(result.status ?? 1);
