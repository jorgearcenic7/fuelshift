import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { serviceHeaders } from "./prepare-service-headers.mjs";

const base = await readFile(
  new URL("../public/_headers", import.meta.url),
  "utf8",
);
describe("CSP de servicios desactivados por defecto", () => {
  it("conserva exactamente la CSP actual sin configuración", () => {
    expect(serviceHeaders(base, {})).toBe(base);
  });
  it("exige HTTPS durante un año", () => {
    expect(base).toContain("Strict-Transport-Security: max-age=31536000");
  });
  it("permite solo los orígenes necesarios al activar servicios", () => {
    const result = serviceHeaders(base, {
      NEXT_PUBLIC_WEB_ANALYTICS_ENABLED: "true",
      NEXT_PUBLIC_WEB_ANALYTICS_TOKEN: "a".repeat(32),
      NEXT_PUBLIC_ANALYTICS_ENABLED: "true",
      NEXT_PUBLIC_ANALYTICS_URL: "https://metricas.example.org",
      NEXT_PUBLIC_FEEDBACK_URL: "https://sugerencias.example.org",
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: "publica",
    });
    for (const value of [
      "https://static.cloudflareinsights.com",
      "https://cloudflareinsights.com",
      "https://metricas.example.org",
      "frame-src https://challenges.cloudflare.com",
      "https://sugerencias.example.org",
    ])
      expect(result).toContain(value);
    expect(result).not.toContain("https://*.cloudflare.com");
    expect(result).toContain("frame-ancestors 'none'");
  });
  it.each([
    "http://metricas.example.org",
    "https://secret@metricas.example.org",
    "https://metricas.example.org/path",
    "https://metricas.example.org/?secret=1",
  ])("rechaza configuración insegura %s", (url) => {
    expect(() =>
      serviceHeaders(base, {
        NEXT_PUBLIC_ANALYTICS_ENABLED: "true",
        NEXT_PUBLIC_ANALYTICS_URL: url,
      }),
    ).toThrow();
  });
  it("impide activar servicios incompletos", () => {
    expect(() =>
      serviceHeaders(base, { NEXT_PUBLIC_WEB_ANALYTICS_ENABLED: "true" }),
    ).toThrow();
    expect(() =>
      serviceHeaders(base, { NEXT_PUBLIC_TURNSTILE_SITE_KEY: "publica" }),
    ).toThrow();
  });
});
