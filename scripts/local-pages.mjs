// Páginas estáticas por provincia y municipio con los precios del día (ADR
// 0018). Se generan después de `next build`, a partir de los mismos JSON de
// MITECO que publica la web, como HTML simple: un archivo por página para no
// acercarse al límite de 20.000 archivos de Cloudflare Pages Free. Sirven para
// que los buscadores encuentren «gasolineras en <municipio>»; cada estación
// enlaza al mapa (`/?gasolinera=<id>`), que sigue siendo la aplicación.

import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

export const SITE_URL = "https://fuelshift.pages.dev";
export const ROOT_SEGMENT = "gasolineras";
const FUELS = [
  ["gasoline_95_e5", "Gasolina 95"],
  ["diesel_a", "Gasóleo A"],
  ["gasoline_98_e5", "Gasolina 98"],
];
const MAIN_FUEL = "gasoline_95_e5";

export function slugify(text) {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** «ARABA/ÁLAVA» → «Araba/Álava»; respeta palabras cortas en minúscula. */
export function titleCase(text) {
  const small = new Set(["de", "del", "la", "las", "los", "el", "y", "i"]);
  return text
    .toLowerCase()
    .split(/(\s+|\/|-)/)
    .map((word, index) =>
      index > 0 && small.has(word)
        ? word
        : word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join("");
}

const price = (station, fuel) => {
  const value = Number(station.fuels?.[fuel]);
  return Number.isFinite(value) && value > 0 ? value : null;
};
const formatPrice = (value) =>
  value.toLocaleString("es-ES", {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });
const mean = (values) =>
  values.length === 0
    ? null
    : values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * Agrupa las estaciones por provincia y municipio y les asigna rutas únicas.
 * Si dos municipios de una provincia comparten nombre, se añade su código.
 */
export function buildIndex(provinces) {
  return provinces
    .map(({ id, name, stations }) => {
      const provinceName = titleCase(name);
      const bySlug = new Map();
      const groups = new Map();
      for (const station of stations) {
        const key = station.municipality_id;
        if (!groups.has(key))
          groups.set(key, { name: station.municipality, stations: [] });
        groups.get(key).stations.push(station);
      }
      for (const [code, group] of groups) {
        const base = slugify(group.name) || `municipio-${code}`;
        bySlug.set(base, [...(bySlug.get(base) ?? []), code]);
      }
      const municipalities = [...groups]
        .map(([code, group]) => {
          const base = slugify(group.name) || `municipio-${code}`;
          const slug = bySlug.get(base).length > 1 ? `${base}-${code}` : base;
          return { code, slug, name: group.name, stations: group.stations };
        })
        .sort((a, b) => a.name.localeCompare(b.name, "es"));
      return {
        id,
        name: provinceName,
        slug: slugify(provinceName) || `provincia-${id}`,
        municipalities,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

const STYLE = `
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#0f1d2e;background:#fbfcfd;line-height:1.5}
header{background:#0b1f3a;padding:0 1rem}header a{display:inline-flex;align-items:center;gap:.5rem;min-height:3.5rem;color:#fff;font-weight:800;font-size:1.25rem;text-decoration:none}header b{color:#34d399}
main{max-width:56rem;margin:0 auto;padding:1.5rem 1rem 3rem}h1{font-size:clamp(1.6rem,4vw,2.2rem);line-height:1.15;letter-spacing:-.02em;margin:.5rem 0}
a{color:#1f62b0}nav.crumbs{font-size:.875rem;color:#55687d}.lead{font-size:1.0625rem;color:#2e4157}
.cta{display:inline-flex;align-items:center;min-height:2.75rem;padding:.5rem 1rem;border-radius:999px;background:#1f62b0;color:#fff;font-weight:800;text-decoration:none}
table{width:100%;border-collapse:collapse;margin-top:1rem;font-size:.9375rem}th,td{padding:.625rem .5rem;text-align:left;border-bottom:1px solid #e4e9ef;vertical-align:top}th{font-size:.8125rem;color:#55687d}
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.cheap{color:#0a6145;font-weight:800}small{color:#55687d}
ul.list{columns:2 14rem;padding-left:1.1rem}footer{max-width:56rem;margin:0 auto;padding:1rem;font-size:.8125rem;color:#55687d;border-top:1px solid #e4e9ef}
@media (max-width:40rem){.hide-sm{display:none}}
`;

function page({ title, description, canonical, body, reportedAt }) {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="${SITE_URL}${canonical}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<meta name="theme-color" content="#0b1f3a">
<style>${STYLE}</style>
</head>
<body>
<header><a href="/"><img src="/favicon.svg" alt="" width="28" height="28"><span>Fuel<b>Shift</b></span></a></header>
<main>
${body}
</main>
<footer>Precios comunicados por cada estación al Ministerio para la Transición Ecológica y el Reto Demográfico (MITECO) el ${escapeHtml(reportedAt)}, con licencia CC BY 4.0. Son orientativos: confirma el precio en el surtidor. <a href="/aviso-legal/">Aviso legal</a> · <a href="/privacidad/">Privacidad</a> · <a href="/licencias/">Créditos y licencias</a></footer>
</body>
</html>
`;
}

function municipalityPage(province, municipality, context) {
  const stations = [...municipality.stations].sort(
    (a, b) =>
      (price(a, MAIN_FUEL) ?? Infinity) - (price(b, MAIN_FUEL) ?? Infinity),
  );
  const cheapest = stations.find((station) => price(station, MAIN_FUEL));
  const local = mean(
    stations.map((station) => price(station, MAIN_FUEL)).filter(Boolean),
  );
  const count = stations.length;
  // «Salamanca (Salamanca)» sobra cuando el municipio da nombre a la provincia.
  const where =
    slugify(municipality.name) === province.slug
      ? municipality.name
      : `${municipality.name} (${province.name})`;
  const summary = cheapest
    ? `La gasolina 95 más barata está a ${formatPrice(price(cheapest, MAIN_FUEL))} €/L en ${escapeHtml(titleCase(cheapest.brand ?? "una gasolinera sin rótulo"))}, ${escapeHtml(cheapest.address)}.` +
      (local !== null && context.nationalMean !== null
        ? ` La media del municipio es ${formatPrice(local)} €/L; la de España, ${formatPrice(context.nationalMean)} €/L.`
        : "")
    : "Ninguna comunica hoy precio de gasolina 95.";
  const rows = stations
    .map((station) => {
      const cells = FUELS.map(([fuel]) => {
        const value = price(station, fuel);
        // Los empates con la más barata también se destacan.
        const cheap =
          fuel === MAIN_FUEL &&
          cheapest &&
          value === price(cheapest, MAIN_FUEL);
        return `<td class="num${cheap ? " cheap" : ""}${fuel === "gasoline_98_e5" ? " hide-sm" : ""}">${value ? formatPrice(value) : "—"}</td>`;
      }).join("");
      return `<tr><td><a href="/?gasolinera=${encodeURIComponent(station.id)}">${escapeHtml(titleCase(station.brand ?? "Sin rótulo"))}</a><br><small>${escapeHtml(station.address)}${station.opening_hours ? ` · ${escapeHtml(station.opening_hours)}` : ""}</small></td>${cells}</tr>`;
    })
    .join("\n");
  const body = `<nav class="crumbs" aria-label="Ruta"><a href="/${ROOT_SEGMENT}/">Gasolineras de España</a> › <a href="/${ROOT_SEGMENT}/${province.slug}/">${escapeHtml(province.name)}</a></nav>
<h1>Gasolineras en ${escapeHtml(where)}: precios de hoy</h1>
<p class="lead">${count} ${count === 1 ? "gasolinera" : "gasolineras"} en ${escapeHtml(municipality.name)}. ${summary}</p>
<p><a class="cta" href="/">Ver en el mapa con cargadores y rutas</a></p>
<table>
<caption class="hide-sm" style="text-align:left;color:#55687d;font-size:.8125rem">Precios en €/L, de la más barata a la más cara en gasolina 95.</caption>
<thead><tr><th scope="col">Gasolinera</th>${FUELS.map(([fuel, label]) => `<th scope="col" class="num${fuel === "gasoline_98_e5" ? " hide-sm" : ""}">${label}</th>`).join("")}</tr></thead>
<tbody>
${rows}
</tbody>
</table>`;
  return page({
    title: `Gasolineras en ${where}: precios de hoy | FuelShift`,
    description: `Precios oficiales de hoy de las ${count} gasolineras de ${where}: gasolina 95, gasóleo A y gasolina 98, de la más barata a la más cara.`,
    canonical: `/${ROOT_SEGMENT}/${province.slug}/${municipality.slug}/`,
    body,
    reportedAt: context.reportedAt,
  });
}

function provincePage(province, context) {
  const items = province.municipalities
    .map((municipality) => {
      const prices = municipality.stations
        .map((station) => price(station, MAIN_FUEL))
        .filter(Boolean);
      const best = prices.length ? Math.min(...prices) : null;
      return `<li><a href="/${ROOT_SEGMENT}/${province.slug}/${municipality.slug}/">${escapeHtml(municipality.name)}</a> <small>${municipality.stations.length} · ${best ? `desde ${formatPrice(best)} €/L` : "sin precio de 95"}</small></li>`;
    })
    .join("\n");
  const total = province.municipalities.reduce(
    (sum, municipality) => sum + municipality.stations.length,
    0,
  );
  const body = `<nav class="crumbs" aria-label="Ruta"><a href="/${ROOT_SEGMENT}/">Gasolineras de España</a></nav>
<h1>Gasolineras en ${escapeHtml(province.name)}: precios de hoy</h1>
<p class="lead">${total} gasolineras en ${province.municipalities.length} municipios. Elige uno para ver sus precios de hoy.</p>
<p><a class="cta" href="/">Ver en el mapa</a></p>
<ul class="list">
${items}
</ul>`;
  return page({
    title: `Gasolineras en ${province.name}: precios de hoy por municipio | FuelShift`,
    description: `Precios oficiales de hoy de las ${total} gasolineras de ${province.name}, por municipio.`,
    canonical: `/${ROOT_SEGMENT}/${province.slug}/`,
    body,
    reportedAt: context.reportedAt,
  });
}

function rootPage(index, context) {
  const items = index
    .map(
      (province) =>
        `<li><a href="/${ROOT_SEGMENT}/${province.slug}/">${escapeHtml(province.name)}</a></li>`,
    )
    .join("\n");
  const body = `<h1>Gasolineras de España por provincia</h1>
<p class="lead">Precios oficiales de hoy de todas las gasolineras, por provincia y municipio.</p>
<p><a class="cta" href="/">Ver el mapa</a></p>
<ul class="list">
${items}
</ul>`;
  return page({
    title: "Gasolineras de España por provincia y municipio | FuelShift",
    description:
      "Precios oficiales de hoy de las gasolineras de España, por provincia y municipio.",
    canonical: `/${ROOT_SEGMENT}/`,
    body,
    reportedAt: context.reportedAt,
  });
}

export function renderPages(index, context) {
  const pages = [[`${ROOT_SEGMENT}/index.html`, rootPage(index, context)]];
  for (const province of index) {
    pages.push([
      `${ROOT_SEGMENT}/${province.slug}/index.html`,
      provincePage(province, context),
    ]);
    for (const municipality of province.municipalities)
      pages.push([
        `${ROOT_SEGMENT}/${province.slug}/${municipality.slug}/index.html`,
        municipalityPage(province, municipality, context),
      ]);
  }
  return pages;
}

export function renderSitemap(pages) {
  const urls = pages
    .map(
      ([file]) =>
        `<url><loc>${SITE_URL}/${file.replace(/index\.html$/, "")}</loc><changefreq>daily</changefreq></url>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

export async function generate(outDir) {
  const dataDir = path.join(outDir, "data", "miteco");
  let manifestText;
  try {
    manifestText = await readFile(path.join(dataDir, "manifest.json"), "utf8");
  } catch (error) {
    // El CI compila sin datos de MITECO: sin manifiesto no hay páginas que
    // generar. El despliegue sí los tiene y el recuento de archivos lo vigila.
    if (error?.code === "ENOENT") return 0;
    throw error;
  }
  const manifest = JSON.parse(manifestText);
  const provinces = [];
  for (const entry of manifest.provinces) {
    const file = JSON.parse(
      await readFile(path.join(dataDir, entry.file), "utf8"),
    );
    provinces.push({ id: entry.id, name: entry.name, stations: file.stations });
  }
  let nationalMean = null;
  try {
    const statistics = JSON.parse(
      await readFile(path.join(outDir, "data", "estadisticas.json"), "utf8"),
    );
    nationalMean = statistics.fuels?.[MAIN_FUEL]?.national?.mean ?? null;
  } catch {
    // Sin estadísticas, las páginas omiten la comparación con España.
  }
  const index = buildIndex(provinces);
  const pages = renderPages(index, {
    reportedAt: manifest.source?.reported_at?.raw ?? "fecha no indicada",
    nationalMean,
  });
  await rm(path.join(outDir, ROOT_SEGMENT), { recursive: true, force: true });
  for (const [file, html] of pages) {
    const target = path.join(outDir, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, html);
  }
  await writeFile(
    path.join(outDir, "sitemap-gasolineras.xml"),
    renderSitemap(pages),
  );
  return pages.length;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const outDir = process.argv[2] ?? "out";
  const count = await generate(outDir);
  if (count === 0) {
    console.log("Páginas locales: sin datos de MITECO en la exportación.");
  } else {
    const files = await readdir(path.join(outDir, ROOT_SEGMENT));
    console.log(
      `Páginas locales: ${count} (${files.length - 1} provincias en /${ROOT_SEGMENT}/).`,
    );
  }
}
