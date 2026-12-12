import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import PrivacidadPage, { metadata } from "./page";

afterEach(() => vi.unstubAllEnvs());

describe("página de privacidad", () => {
  const html = renderToStaticMarkup(<PrivacidadPage />);

  it("es una página pública con su URL canónica", () => {
    expect(metadata.alternates?.canonical).toBe("/privacidad/");
    expect(html.match(/<h1/g)).toHaveLength(1);
  });

  it("muestra la identidad y el contacto del responsable", () => {
    expect(html).toContain("Jorge Arce Nicolás");
    expect(html).toContain("jorgearcenicolas7@gmail.com");
    expect(html).not.toContain("Pendiente: el titular de FuelShift");
  });

  it("nombra a cada destinatario real y los plazos publicados", () => {
    for (const text of [
      "Cloudflare, Inc.",
      "KEPTAGO LTD",
      "OpenFreeMap",
      "redondeado a unos 11 m",
      "Unas 48 h",
      "no más de 24 h",
      "Hasta 2 meses",
      "https://www.aepd.es/",
      "Calcular» en Rutas",
      "almacenamiento local",
    ]) {
      expect(html).toContain(text);
    }
  });

  it("sin activar servicios no presenta tratamientos futuros como actuales", () => {
    expect(html).not.toContain('id="analitica"');
    expect(html).not.toContain('id="sugerencias"');
  });

  it("el build autorizado describe solo los servicios configurados", () => {
    vi.stubEnv("NEXT_PUBLIC_ANALYTICS_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_ANALYTICS_URL", "https://analytics.example.org");
    const active = renderToStaticMarkup(<PrivacidadPage />);
    expect(active).toContain('id="analitica"');
    expect(active).toContain("Tres meses");
    expect(active).toContain("No permiten contar personas únicas");
    expect(active).not.toContain("Hasta seis meses");
    expect(active).not.toContain('id="sugerencias"');
  });
});
