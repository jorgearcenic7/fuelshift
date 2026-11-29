import { fileURLToPath } from "node:url";

import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    // Las pruebas de navegador (Playwright) viven en e2e/ y tienen su runner.
    exclude: [...configDefaults.exclude, "e2e/**"],
    coverage: {
      // Lógica sin React: dominio, contrato de datos, utilidades y Worker de rutas.
      // Los scripts de despliegue se prueban ejecutándolos como procesos, que v8
      // no mide aquí.
      include: [
        "src/lib/**/*.ts",
        "src/domain/**/*.ts",
        "src/data/**/*.ts",
        "workers/*/src/**/*.ts",
      ],
      exclude: ["**/*.test.ts", "workers/*/src/types.ts"],
      provider: "v8",
      reporter: ["text", "json-summary"],
      thresholds: {
        branches: 85,
        functions: 95,
        lines: 90,
        statements: 90,
      },
    },
  },
});
