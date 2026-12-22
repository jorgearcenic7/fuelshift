import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildIndex,
  escapeHtml,
  generate,
  renderPages,
  renderSitemap,
  slugify,
  titleCase,
} from "./local-pages.mjs";

const station = (id, municipality, code, fuels, extra = {}) => ({
  id,
  municipality,
  municipality_id: code,
  brand: "REPSOL",
  address: "CALLE MAYOR, 1",
  opening_hours: "L-D: 24H",
  fuels,
  ...extra,
});

describe("utilidades", () => {
  it("crea rutas sin tildes ni signos y nombres legibles", () => {
    expect(slugify("ARABA/ÁLAVA")).toBe("araba-alava");
    expect(slugify("Alberca (La)")).toBe("alberca-la");
    expect(titleCase("SANTA CRUZ DE TENERIFE")).toBe("Santa Cruz de Tenerife");
    expect(titleCase("ARABA/ÁLAVA")).toBe("Araba/Álava");
    expect(escapeHtml(`<a href="x">'&`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;&#39;&amp;",
    );
  });
});

describe("páginas", () => {
  const provinces = [
    {
      id: "37",
      name: "SALAMANCA",
      stations: [
        station("1", "Salamanca", "100", { gasoline_95_e5: "1.459" }),
        station("2", "Salamanca", "100", {
          gasoline_95_e5: "1.189",
          diesel_a: "1.389",
        }),
        station("3", "Villar", "200", { diesel_a: "1.5" }),
        station("4", "Villar", "201", { gasoline_95_e5: "1.3" }),
      ],
    },
  ];

  it("agrupa por municipio y distingue nombres repetidos con su código", () => {
    const [province] = buildIndex(provinces);
    expect(province.slug).toBe("salamanca");
    expect(province.municipalities.map(({ slug }) => slug)).toEqual([
      "salamanca",
      "villar-200",
      "villar-201",
    ]);
  });

  it("ordena por gasolina 95, marca la más barata y enlaza al mapa", () => {
    const pages = renderPages(buildIndex(provinces), {
      reportedAt: "21/12/2026 23:12:19",
      nationalMean: 1.432,
    });
    expect(pages.map(([file]) => file)).toEqual([
      "gasolineras/index.html",
      "gasolineras/salamanca/index.html",
      "gasolineras/salamanca/salamanca/index.html",
      "gasolineras/salamanca/villar-200/index.html",
      "gasolineras/salamanca/villar-201/index.html",
    ]);
    const html = pages[2][1];
    expect(html).toContain("<h1>Gasolineras en Salamanca: precios de hoy</h1>");
    expect(html).toContain("La gasolina 95 más barata está a 1,189 €/L");
    expect(html.indexOf('href="/?gasolinera=2"')).toBeLessThan(
      html.indexOf('href="/?gasolinera=1"'),
    );
    expect(html).toContain('<td class="num cheap">1,189</td>');
    expect(html).toContain("la de España, 1,432 €/L");
    expect(html).toContain(
      '<link rel="canonical" href="https://fuelshift.pages.dev/gasolineras/salamanca/salamanca/">',
    );
    expect(pages[3][1]).toContain(
      "Ninguna comunica hoy precio de gasolina 95.",
    );
    expect(renderSitemap(pages)).toContain(
      "<loc>https://fuelshift.pages.dev/gasolineras/salamanca/villar-201/</loc>",
    );
  });

  it("genera los archivos y el sitemap a partir de out/data", async () => {
    const out = await mkdtemp(path.join(tmpdir(), "paginas-"));
    await mkdir(path.join(out, "data", "miteco", "provinces"), {
      recursive: true,
    });
    await writeFile(
      path.join(out, "data", "miteco", "manifest.json"),
      JSON.stringify({
        source: { reported_at: { raw: "21/12/2026 23:12:19" } },
        provinces: [{ id: "37", name: "SALAMANCA", file: "provinces/37.json" }],
      }),
    );
    await writeFile(
      path.join(out, "data", "miteco", "provinces", "37.json"),
      JSON.stringify({ stations: provinces[0].stations }),
    );
    expect(await generate(out)).toBe(5);
    const html = await readFile(
      path.join(out, "gasolineras", "salamanca", "villar-201", "index.html"),
      "utf8",
    );
    expect(html).toContain("21/12/2026 23:12:19");
    expect(
      await readFile(path.join(out, "sitemap-gasolineras.xml"), "utf8"),
    ).toContain("/gasolineras/salamanca/");
  });

  it("sin datos de MITECO no genera nada ni falla", async () => {
    const out = await mkdtemp(path.join(tmpdir(), "paginas-vacio-"));
    expect(await generate(out)).toBe(0);
  });
});
