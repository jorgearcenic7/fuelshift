import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { ROUTING_URL } from "./routing-mock";

/**
 * Antes de probar, se comprueba que `out/` es el build de pruebas: el servicio
 * de rutas debe apuntar al dominio simulado y nunca al Worker de producción.
 * Si no, se detiene todo en lugar de arriesgarse a gastar cuota real.
 */
export default function globalSetup() {
  const chunks = join("out", "_next", "static", "chunks");
  if (!existsSync(join("out", "rutas", "index.html")) || !existsSync(chunks)) {
    throw new Error(
      "Falta la exportación estática. Ejecuta `npm run build:e2e`.",
    );
  }
  const bundle = readdirSync(chunks, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".js"))
    .map((file) => readFileSync(join(chunks, file), "utf8"))
    .join("\n");
  if (!bundle.includes(ROUTING_URL) || /workers\.dev/.test(bundle)) {
    throw new Error(
      "`out/` no es el build de pruebas: ejecuta `npm run build:e2e` para que el servicio de rutas apunte al dominio simulado.",
    );
  }
  if (!existsSync(join("out", "data", "miteco", "manifest.json"))) {
    throw new Error(
      "Faltan los datos de MITECO en out/data. Prepara los datos (`npm run data:prepare` o `npm run data:seed-published`) y repite el build.",
    );
  }
}
