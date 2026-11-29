// Build de pruebas E2E: el servicio de rutas apunta a un dominio reservado
// (.test, RFC 2606) que Playwright intercepta. Así ninguna prueba puede llamar
// al Worker de producción ni gastar cuota de Geoapify, aunque falle una
// simulación. La variable del proceso tiene prioridad sobre `.env.local`.
// Debe coincidir con ROUTING_URL de e2e/routing-mock.ts.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const E2E_ROUTING_URL = "https://rutas.e2e.test";

const next = fileURLToPath(
  new URL("../node_modules/next/dist/bin/next", import.meta.url),
);
const result = spawnSync(process.execPath, [next, "build"], {
  stdio: "inherit",
  env: { ...process.env, NEXT_PUBLIC_ROUTING_URL: E2E_ROUTING_URL },
});
process.exit(result.status ?? 1);
