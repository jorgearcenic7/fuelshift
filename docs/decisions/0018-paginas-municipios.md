# 0018. Páginas estáticas por provincia y municipio

Estado: **Propuesta** (22 de diciembre de 2026). El propietario eligió esta opción («A»)
el mismo día. Se acepta al fusionar la PR que la introduce.

## Contexto

- La web es una aplicación de mapa: los buscadores apenas encuentran texto que indexar
  para búsquedas como «gasolineras en Salamanca» o «gasolina barata en Tudela».
- Cloudflare Pages Free admite **20.000 archivos por sitio**
  ([límites](https://developers.cloudflare.com/pages/platform/limits/), consultado el
  22-12-2026). La exportación actual tiene 424.
- Con los datos del 21-12-2026 hay 11.569 gasolineras en **3.268 municipios** de 52
  provincias. Una ruta de Next.js genera unos 6 archivos (HTML y fragmentos RSC).

## Decisión

1. Tras `next build`, `scripts/local-pages.mjs` genera **HTML simple, un archivo por
   página**, a partir de los mismos JSON de MITECO publicados en `out/data/`:
   - `/gasolineras/`: índice de provincias;
   - `/gasolineras/<provincia>/`: municipios con su número de estaciones y la gasolina 95
     más barata;
   - `/gasolineras/<provincia>/<municipio>/`: cada estación con gasolina 95, gasóleo A y
     gasolina 98, de la más barata a la más cara en gasolina 95, horario, la más barata
     destacada, la media del municipio y la de España, y enlace al mapa
     (`/?gasolinera=<id>`).
   - `sitemap-gasolineras.xml`, declarado en `robots.txt` junto al sitemap de la web.
2. Se generan en cada despliegue (cada 4 horas), con la fecha de comunicación de MITECO
   en el pie y su atribución CC BY 4.0. No hay datos nuevos ni servicios nuevos.
3. Si dos municipios de una provincia comparten nombre, la ruta añade su código.
4. Total: **3.321 páginas**; la exportación queda en unos 3.750 archivos, el 19 % del
   límite.

## Alternativas descartadas

- **Rutas de Next.js** (`generateStaticParams`): unos 6 archivos por página, cerca de
  20.000 en total; sin margen.
- **Una página por gasolinera** (opción «B»): unos 15.300 archivos, el 77 % del límite;
  queda para más adelante si las páginas de municipio funcionan.
- **Plan de pago** de Cloudflare: incumple el coste de 0 €/mes.

## Consecuencias

- Cada despliegue sube las páginas cuyo precio haya cambiado.
- Las páginas usan estilos propios mínimos (sin JavaScript) con la marca y los tokens de
  DESIGN.md; la aplicación sigue en el mapa.
- `npm run build` y `npm run build:e2e` las generan; las prueba
  `scripts/local-pages.test.mjs`.

## Revisar si

- La exportación supera 15.000 archivos.
- Cloudflare cambia el límite del plan Free.
