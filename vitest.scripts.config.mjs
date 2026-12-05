import { defineConfig } from "vitest/config";

// Medición separada: los procesos hijos de las pruebas CLI no quedan
// instrumentados por V8. energy-delivery se ejercita también en el proceso.
export default defineConfig({
  test: {
    include: ["scripts/**/*.test.mjs"],
    coverage: {
      provider: "v8",
      include: ["scripts/**/*.mjs"],
      exclude: ["scripts/**/*.test.mjs"],
      reportsDirectory: "coverage/scripts",
      reportOnFailure: true,
      reporter: ["text", "json-summary", "json"],
      thresholds: {
        "scripts/energy-delivery.mjs": {
          statements: 90,
          lines: 90,
          branches: 80,
          functions: 85,
        },
      },
    },
  },
});
