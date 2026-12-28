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

  it("explica siempre los favoritos locales y los enlaces compartidos", () => {
    expect(html).toContain('id="favoritos"');
    // Párrafo del apartado y fila de la tabla de conservación.
    expect(html.match(/«fuelshift\.favoritos»/g)).toHaveLength(2);
    expect(html).toContain("no se envía a ningún servidor");
    expect(html).toContain("al borrar los datos del sitio");
    expect(html).toContain("No es una cookie, pero sí almacenamiento");
    expect(html).toContain("interpretación habitual del art. 22.2 LSSI");
    expect(html).toContain(
      "solo contiene el identificador público de la instalación",
    );
    expect(html).toContain("No incluye tu ubicación, búsquedas, filtros");
    // Sigue siendo cierto que no hay cookies con los servicios apagados.
    expect(html).toContain("No usa cookies.");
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
    // Recuento propio por defecto, con oposición siempre disponible (ADR 0021).
    expect(active).toContain(
      "El recuento de FuelShift está activo sin pedirte permiso",
    );
    expect(active).toContain("puedes rechazarla");
    expect(active).not.toContain("solo se carga si pulsas «Aceptar»");
    expect(active).toContain("fuelshift.analitica");
    expect(active).not.toContain("interés legítimo en mantener y mejorar");
    expect(active).not.toContain('id="sugerencias"');
  });

  it("sin sugerencias mantiene que no usa cookies ni menciona Turnstile", () => {
    expect(html).toContain("No usa cookies.");
    expect(html).not.toContain("cf.turnstile.u");
  });

  it("con sugerencias describe el almacenamiento observado de Turnstile y la UE de D1", () => {
    vi.stubEnv("NEXT_PUBLIC_FEEDBACK_URL", "https://sugerencias.example.org");
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "clave-publica");
    const active = renderToStaticMarkup(<PrivacidadPage />);
    expect(active).toContain('id="sugerencias"');
    expect(active).not.toContain("No usa cookies.");
    expect(active).toContain("No instala cookies propias");
    // Hecho observado, con sus límites, y fila en la tabla de conservación.
    expect(active.match(/cf\.turnstile\.u/g)).toHaveLength(2);
    expect(active).toContain("solo si pulsas «Enviar»");
    expect(active).toContain(
      "tanto en una ventana normal como en una de incógnito",
    );
    expect(active).toContain(
      "cuatro cookies de Cloudflare cuyo origen no pudimos determinar",
    );
    expect(active).toContain("solo lo guardamos si marcas la casilla");
    expect(active).toContain("incorpora por referencia (apartado 6.1)");
    expect(active).not.toContain("y no instaló cookies");
    expect(active).toContain(
      "Cloudflare no documenta el contenido ni la duración",
    );
    expect(active).toContain("jurisdicción de la Unión Europea");
    expect(active).toContain("Esa garantía se limita a la base de datos");
    expect(active).toContain("365 días");
    expect(active).toContain("imágenes 90 días");
  });
});
