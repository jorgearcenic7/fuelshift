# Capturas de FuelShift

Las imágenes son capturas reales de navegador, optimizadas a WebP. No se han
generado ni reconstruido interfaces, mapas o precios. El README selecciona ocho
vistas; esta página conserva el contexto, las demás vistas y las capturas anteriores.

## Versión 1.4.0, 1 de enero de 2027

Build local de pruebas (`npm run build:e2e`, Worker simulado) desde `d3e964c`. Chromium, móvil emulado de
390 × 844. No se calculó ninguna ruta ni se consumió cuota, y la vista no contiene precios.

- [Rutas en móvil, con el buscador en una línea](img/v1.4.0-rutas-movil.webp)

## Rama main · 22 de diciembre de 2026

Build local (`npm run build`) de `main` en `173efc4`, con el rediseño en formato app y las
funciones de las PR #112–#124. Datos: copia de los **publicados en producción** el
22/12/2026 (carburantes descargados `2026-12-22T12:44:20Z`, recarga `2026-12-22T12:43:16Z`),
sin modificar. Producción aún publicaba el commit `a325a98`, así que estas vistas son
anteriores a su despliegue y no lo acreditan.

- Chromium, escritorio de 1600 × 1000 y móvil emulado de 390 × 844 (densidad 3).
- Analítica rechazada con su aviso. Workers, Geoapify, Turnstile y Cloudflare Insights
  bloqueados: no se calculó ninguna ruta ni se consumió cuota. Por eso Rutas muestra
  «Servicio desactivado». Sin errores de página.
- La gráfica de 90 días de la ficha aún no tiene días guardados y lo indica.

| Vista        | Captura                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------ |
| Mapa         | [Panel flotante con filtros y ranking](img/local-main-mapa-escritorio-2026-12-22.webp)           |
| Ficha        | [Precios, gráfica de 90 días y navegación](img/local-main-ficha-escritorio-2026-12-22.webp)      |
| Rutas        | [Buscador con el nivel del depósito tipo aguja](img/local-main-rutas-escritorio-2026-12-22.webp) |
| Comparador   | [Tarjetas y «Usar las medias de hoy»](img/local-main-comparador-escritorio-2026-12-22.webp)      |
| Estadísticas | [Indicadores y «¿Lleno hoy o espero?»](img/local-main-estadisticas-escritorio-2026-12-22.webp)   |
| Móvil        | [Mapa, hoja inferior y pestañas](img/local-main-mapa-movil-2026-12-22.webp)                      |

## Producción · 18 de diciembre de 2026

Origen: <https://fuelshift.pages.dev/>. El recibo público `/data/publication.json`
identifica el commit `9b4bbe7240a3687160c7fe9e3a0244ba9fb28575`, publicado el
14/12/2026, ejecución `49275015165`.

- Carburantes: descarga `2026-12-09T08:55:02.613011Z`.
- Recarga RIPREE: descarga `2026-12-07T19:58:34Z`, generación `2fa3e3afa64e5b133c7e`.
- Ambos conjuntos se conservaron tras fallos de ingesta; no se ha cambiado su fecha.
- Chromium, escritorio de 1600 × 1000 y móvil emulado de 390 × 844 píxeles.
- Sesión nueva sin cuentas ni datos personales. Se rechazó la analítica mediante
  el propio aviso. Sin errores de página ni respuestas HTTP fallidas en esa sesión.
- No se calcularon rutas reales, enviaron sugerencias ni consultaron ingestas.
  Los Workers y servicios opcionales estuvieron bloqueados como precaución; no
  hubo intentos de petición a ellos. La cartografía y los datos publicados son reales.

| Vista           | Captura                                                                                                                 |
| --------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Mapa energético | [Gasolineras y cargadores en escritorio](img/produccion-mapa-energetico-escritorio-2026-12-18.webp)                     |
| Gasolineras     | [Mapa con la capa de cargadores oculta](img/produccion-mapa-gasolineras-escritorio-2026-12-18.webp)                     |
| Búsqueda        | [Coincidencias locales para Madrid](img/produccion-busqueda-filtros-2026-12-18.webp)                                    |
| Ficha           | [Gasolinera con precios, dirección, horario y comparación](img/produccion-ficha-gasolinera-2026-12-18.webp)             |
| Rutas           | [Planificador preparado, sin calcular un trayecto](img/produccion-rutas-sin-calculo-2026-12-18.webp)                    |
| Comparador      | [Coste energético con los valores de ejemplo identificados](img/produccion-comparador-escritorio-2026-12-18.webp)       |
| Estadísticas    | [Precios y diferencias provinciales](img/produccion-estadisticas-escritorio-2026-12-18.webp)                            |
| Históricos      | [Diario de FuelShift y fotografías mensuales oficiales separados](img/produccion-historicos-escritorio-2026-12-18.webp) |
| Móvil           | [Mapa energético y navegación inferior](img/produccion-mapa-energetico-movil-2026-12-18.webp)                           |

Los valores iniciales del comparador son ejemplos de la aplicación, no tarifas
oficiales. El mapa móvil es una emulación de Chromium, no una prueba en iPhone.

## Candidato 1.2.0

Capturas del **19/12/2026**, obtenidas del build estático local `build:e2e`.
Base integrada `dc5b28d42c1ec89c4fe845c34ee27dc97515a463` (PR #95–101), con la
corrección local del espacio reservado al aviso de analítica. No acreditan una
publicación ni incluyen los respaldos #93/#94. No se ha cambiado la versión 1.1.0.

**Las rutas, estaciones y cargadores de estas seis vistas son fixtures E2E**;
el mapa base liso es intencionadamente sintético. Son capturas reales de la
interfaz, no imágenes generadas, y no representan trayectos, precios, tarifas
ni resultados de producción. El comparador usa valores de ejemplo introducidos
en la interfaz: 75 % de energía en casa a 0,20 €/kWh y 25 % pública a 0,60 €/kWh.

Se rechazó la analítica mediante su propio aviso antes de capturar. Los servicios
de rutas usan dominios `.test` interceptados; no se consumió cuota de producción.
Chromium a 1600 × 1000 y móvil emulado de 390 × 844 (densidad 3); el comparador
incluye la página completa. Se conservaron los avisos de fechas y costes desconocidos.

| Vista                     | Captura                                                                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Comparador, ejemplo mixto | [Escritorio: entradas y diferencias de gasto energético](img/candidato-v120-comparador-mixto-ejemplo-escritorio-2026-12-19.webp)   |
| Comparador móvil          | [Página completa del mismo ejemplo](img/candidato-v120-comparador-mixto-ejemplo-movil-2026-12-19.webp)                             |
| Combustión simulada       | [Escritorio: repostaje, itinerario y nivel del depósito](img/candidato-v120-rutas-combustion-simuladas-escritorio-2026-12-19.webp) |
| Combustión simulada móvil | [Panel del viaje en pantalla pequeña](img/candidato-v120-rutas-combustion-simuladas-movil-2026-12-19.webp)                         |
| Recarga simulada          | [Escritorio: dos recargas con coste desconocido](img/candidato-v120-rutas-electricas-simuladas-escritorio-2026-12-19.webp)         |
| Recarga simulada móvil    | [Estrategias y límites del cálculo eléctrico](img/candidato-v120-rutas-electricas-simuladas-movil-2026-12-19.webp)                 |

![Candidato local 1.2.0: comparador con un ejemplo de recarga mixta y coste energético, sin incluir coste total de propiedad](img/candidato-v120-comparador-mixto-ejemplo-escritorio-2026-12-19.webp)

Tras publicar 1.2.0, confirmar el SHA y actualizar o ratificar las capturas definitivas.

## Archivo histórico · 16 de noviembre de 2026

Se conservan sin sobrescribir las cuatro capturas anteriores:
[mapa de escritorio](img/mapa-escritorio.webp),
[mapa móvil](img/mapa-movil.webp),
[comparador](img/comparador-escritorio.webp) y
[estadísticas](img/estadisticas-escritorio.webp).
Sus precios y funcionalidades corresponden a aquella publicación.
