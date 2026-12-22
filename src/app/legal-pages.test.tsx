import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import AvisoLegalPage from "./aviso-legal/page";
import CookiesPage from "./cookies/page";
import LicenciasPage from "./licencias/page";
import sitemap from "./sitemap";

describe("páginas legales", () => {
  it("el aviso legal identifica al titular y no muestra NIF ni domicilio vacíos", () => {
    const html = renderToStaticMarkup(<AvisoLegalPage />);
    expect(html).toContain("Titular: Jorge Arce Nicolás.");
    expect(html).toContain("mailto:jorgearcenicolas7@gmail.com");
    expect(html).not.toContain("NIF:");
    expect(html).not.toContain("Domicilio:");
    expect(html).toContain("Son orientativos");
    expect(html).toContain('href="/licencias/"');
  });

  it("cookies explica que no hay cookies propias y enlaza los plazos", () => {
    const html = renderToStaticMarkup(<CookiesPage />);
    expect(html).toContain("no instala cookies propias");
    expect(html).toContain('href="/privacidad/#conservacion"');
  });

  it("créditos recoge los avisos de copyright y licencias", () => {
    const html = renderToStaticMarkup(<LicenciasPage />);
    expect(html).toContain("BSD-3-Clause");
    expect(html).toContain("MapLibre contributors");
    expect(html).toContain("SIL Open Font License 1.1");
    expect(html).toContain("CC BY 4.0");
    expect(html).toContain("ODbL");
  });

  it("todas las páginas legales están en el sitemap y en el pie", () => {
    const urls = sitemap().map(({ url }) => new URL(url).pathname);
    for (const path of [
      "/aviso-legal/",
      "/privacidad/",
      "/cookies/",
      "/licencias/",
    ]) {
      expect(urls).toContain(path);
      expect(renderToStaticMarkup(<CookiesPage />)).toContain(`href="${path}"`);
    }
  });
});
