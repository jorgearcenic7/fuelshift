<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/fuelshift-logo-dark.svg">
    <img src="brand/fuelshift-logo.svg" alt="FuelShift" height="56">
  </picture>
</p>

# FuelShift

[![CI](https://github.com/jorgearcenic7/fuelshift/actions/workflows/ci.yml/badge.svg)](https://github.com/jorgearcenic7/fuelshift/actions/workflows/ci.yml)
[![Licencia: MIT](https://img.shields.io/badge/licencia-MIT-blue.svg)](LICENSE)

**Producción: <https://fuelshift.pages.dev>**

FuelShift es una aplicación web pública y gratuita para decidir dónde y cuándo repostar en
España con **datos oficiales**. Muestra los precios de MITECO en un mapa, calcula el ahorro neto
de desviarse a una gasolinera con distancias reales por carretera, compara el gasto energético
de coches de gasolina, diésel y eléctricos, y ofrece estadísticas e históricos desde 2007.

Funciona con un coste operativo de **0 €/mes**: web estática, pipeline de datos en GitHub
Actions y un único servicio dinámico, el intermediario de rutas, en planes gratuitos.

La visión es **un único mapa energético** con gasolineras, cargadores e instalaciones mixtas, y
**un único planificador de rutas** que se adapte al vehículo elegido (gasolina, diésel o
eléctrico). El mapa energético ya está implementado con los puntos de recarga oficiales de
RIPREE. Su [automatización](docs/ripree-automation.md) ya funciona en producción:
12.178 emplazamientos según el estado confirmado por el
propietario al aprobar la [ADR 0011](docs/decisions/0011-planificador-electrico-unificado.md).
La integración eléctrica del [plan por PR](docs/planificador-electrico-plan.md)
está implementada en esta rama, pendiente de revisión y publicación. REVE permanece
desactivado.

## Estado de las funcionalidades

| Estado                                                  | Funcionalidad                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Publicado** en producción                             | Mapa de gasolineras con filtros, ranking, mapa de calor y fichas · Repostar cerca de mí y durante un viaje (ahorro neto por carretera) · Sección **Rutas** con una parada recomendada · Comparador de gasto energético · Estadísticas, histórico diario desde octubre de 2026 y mensual oficial desde 2007 · Página de privacidad · Catálogo RIPREE publicado (12.178 emplazamientos, estado comunicado por el propietario) |
| **Implementado**, pendiente de despliegue o integración | **Planificador de varias paradas en Rutas**: estrategias, itinerario, confirmación con la ruta real y navegación libre del mapa (se publica con el siguiente despliegue) · Cliente REVE (desactivado) · **Mapa energético único** con gasolineras y cargadores · **Planificador eléctrico unificado** (PR 6, pendiente de validación final y revisión)                                                                      |
| **Planificado**                                         | Comparador y estadísticas con precios de recarga reales                                                                                                                                                                                                                                                                                                                                                                     |

Los cambios aún no etiquetados están en «Sin publicar» del [CHANGELOG](CHANGELOG.md). La última
versión etiquetada es la **1.1.0** (16 de noviembre de 2026).

## Capturas

![Mapa en escritorio con búsqueda, filtros, ranking y agrupaciones de estaciones](docs/img/mapa-escritorio.webp)

<p align="center">
  <a href="docs/img/mapa-movil.webp">
    <img src="docs/img/mapa-movil.webp" alt="Mapa en móvil con panel de búsqueda y navegación inferior" width="320">
  </a>
</p>

![Comparador con cifras editables, barras de gasto energético y diferencias entre gasolina, diésel y eléctrico](docs/img/comparador-escritorio.webp)

![Estadísticas con mapa provincial, histórico diario desde octubre de 2026 e histórico mensual oficial desde enero de 2007](docs/img/estadisticas-escritorio.webp)

Capturas reales de la web publicada, tomadas con Playwright el **16 de noviembre de 2026** sin
modificar la interfaz ni los datos. Son anteriores a la sección Rutas y a los paneles de
repostaje, que todavía no tienen captura; los precios corresponden a ese día.

## Funcionalidades publicadas

- **Mapa de gasolineras**: las ~11 500 estaciones terrestres de MITECO, con búsqueda, filtros
  por combustible, marca y precio, orden por precio o distancia, geolocalización opcional,
  ranking y ficha con horario, todos los precios y cómo llegar. El **mapa de calor** dibuja una
  superficie de precios (media ponderada con un núcleo gaussiano de σ = 8 km) con una escala fija
  entre los percentiles 5 y 95 nacionales, para que un mismo precio conserve su color al filtrar.
- **Repostar cerca de mí y durante un viaje**: ordena gasolineras por **ahorro neto**, es decir,
  el ahorro en el depósito menos el coste del desvío, con distancias y tiempos reales por
  carretera. Solo consulta al pulsar.
- **Rutas** (`/rutas/`): mapa a pantalla completa con salida y destino, vehículo guardado solo
  en el navegador y un único mapa para combustión o electricidad. La integración eléctrica
  de esta rama añade recargas numeradas, estrategias y evolución de batería estimada;
  aún está pendiente de revisión y publicación.
- **Comparador** del gasto en energía (no del coste total de propiedad) de gasolina, diésel y
  eléctrico, con cifras editables y proyección a varios años. Los valores iniciales son ejemplos
  editables, no tarifas oficiales.
- **Estadísticas**: medias nacional y provinciales, mínimos, máximos, mapa de diferencias y
  coste de un depósito de referencia, calculados por FuelShift a partir de precios oficiales.
- **Dos históricos separados**, sin rellenar huecos: el diario de FuelShift desde el
  19/10/2026 ([detalle](docs/price-history.md)) y fotografías oficiales de MITECO del día 1 de
  cada mes desde enero de 2007 ([detalle](docs/miteco-monthly-history.md)).
- **Privacidad** ([`/privacidad/`](https://fuelshift.pages.dev/privacidad/)): sin cuentas,
  cookies ni analítica; explica qué se envía, a quién y durante cuánto tiempo.

## Rutas y optimización de repostajes

Las distancias y tiempos por carretera los calcula Geoapify a través de un **Worker propio de
Cloudflare** que guarda la clave como secreto. Ese Worker aplica un presupuesto persistente de
2400 créditos cada 24 h y límites por visitante; si no está disponible, el resto de la web
sigue funcionando ([ADR 0007](docs/decisions/0007-intermediario-de-rutas.md)).

El **motor de varias paradas** (`src/domain/trip-plan/`,
[ADR 0008](docs/decisions/0008-motor-de-varias-paradas.md)) y su **interfaz en Rutas** están
implementados; la interfaz se publica con el siguiente despliegue:

- programación dinámica exacta con frontera de Pareto entre coste, tiempo y número de paradas,
  comprobada frente a dos oráculos independientes;
- estrategias **más rápida, equilibrada (por defecto) y más económica**, con itinerario
  numerado, litros, precio y coste de cada parada, desvíos, tiempo parado y ahorro frente a una
  referencia comparable;
- gráfico del nivel del depósito, deslizador de tiempo extra y cambios del vehículo
  recalculados en local, sin nuevas consultas;
- confirmación bajo demanda con la ruta real por todas las paradas; lo estimado nunca se
  presenta como confirmado;
- enlaces para abrir el itinerario en Google Maps o Waze.

Los mapas de Mapa y Rutas se navegan libremente, también fuera de España, con un control para
volver a encuadrar la península, Baleares, Canarias, Ceuta o Melilla. Los datos y el servicio
de rutas siguen limitados a esos territorios.

El planificador se entrega en tres PR que el propietario aprueba por separado: sección Rutas y
motor de varias paradas (fusionadas) e integración visual (esta, pendiente de revisión). Referencias y licencias en
[`docs/rutas-research.md`](docs/rutas-research.md); sistema de diseño en
[`DESIGN.md`](DESIGN.md).

## Movilidad eléctrica: datos y mapa energético (no publicados)

La [ADR 0009](docs/decisions/0009-datos-de-recarga-electrica.md), en estado **propuesta**,
combina dos fuentes oficiales porque ninguna basta sola:

| Fuente                                                                                                                   | Aporta                                                                             | Acceso y condiciones                                                                            | Papel                            |
| ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------- |
| [RIPREE](https://catalogo.datosabiertos.miteco.gob.es/catalogo/es/dataset/6ee8d46f-93bd-478f-8e29-3ba4f6d8405c) (MITECO) | Emplazamientos, puntos de recarga (EVSE) y conectores: operador, potencia, horario | Exportación pública sin clave, CC BY 4.0                                                        | Catálogo del mapa                |
| [REVE](https://www.mapareve.es/docs/api/external/v1) (Red Eléctrica)                                                     | Tarifas completas por conector y estado operativo                                  | Clave gratuita; uso no comercial citando a REE y la fecha; 5 peticiones por URL y 1000 por hora | Enriquecimiento, **desactivado** |

- La ingesta de RIPREE valida las 29 columnas oficiales, agrupa conector → EVSE → emplazamiento
  y publica un contrato JSON versionado (`contracts/schemas/charging-*.schema.json`). Sobre la
  exportación real del 30/11/2026 aceptó 12 177 emplazamientos, 36 196 EVSE y 43 409 conectores;
  rechazó un conector con un estándar no OCPI.
- REVE solo se cruza por el identificador oficial del EVSE, sin fusiones por cercanía ni
  tarifas de EVSE ambiguos. Cada EVSE distingue tarifas comunicadas, inexistentes, caducadas
  o desconocidas.
- La sincronización es incremental y reanudable, con cuota persistente (5 peticiones por
  ejecución hasta confirmar el rol de la clave), cerrojo, bloqueo ante recorridos incompletos
  y códigos de salida para automatizar. Nunca escribe la clave en registros, estado ni salidas.
- Nada de esto se consulta ni se publica automáticamente. Activar REVE requiere la aprobación
  del propietario, confirmar con REE la republicación y una PR específica.

El **mapa energético** ([ADR 0010](docs/decisions/0010-mapa-energetico-unificado.md), en
estado propuesta) muestra gasolineras y cargadores en el mismo mapa:

- Un índice nacional ligero (`recarga/index.json`, unos 500 KiB con gzip) basta para el mapa,
  la búsqueda y los filtros por operador, conector, corriente y potencia. El horario y cada
  punto de recarga se descargan solo al abrir una ficha, provincia a provincia.
- Manifiesto, índice y provincias comparten una `generation`: una ficha nunca mezcla dos
  publicaciones.
- Sin datos inventados: precio y disponibilidad figuran como «no informados», con su motivo.
  Las potencias DC que RIPREE declara por encima de tensión × intensidad se muestran como
  «potencia declarada» con aviso y no cuentan para filtrar ni ordenar por potencia.
- RIPREE ya se publica en producción. La migración 1.2.0 y el planificador
  eléctrico preservarán el catálogo, sus identidades y el último conjunto válido.

Fuentes verificadas, dudas abiertas y procedimiento de activación en
[`docs/movilidad-electrica.md`](docs/movilidad-electrica.md).

## Arquitectura

```mermaid
flowchart LR
  MITECO["MITECO<br/>precios y RIPREE"] --> PIPE["Pipeline Python<br/>validación y JSON"]
  REVE["REVE<br/>(desactivado)"] -.-> PIPE
  PIPE --> PAGES["Next.js estático<br/>Cloudflare Pages"]
  PAGES --> USER["Navegador"]
  USER -->|"solo al pulsar"| WORKER["Worker de rutas<br/>Cloudflare Workers"]
  WORKER --> GEO["Geoapify"]
  USER --> TILES["OpenFreeMap<br/>teselas"]
```

- **Sin base de datos ni backend propio** para los datos: JSON estáticos validados con JSON
  Schema, publicados de forma transaccional y con el último conjunto válido conservado ante
  cualquier fallo ([ADR 0002](docs/decisions/0002-sin-base-de-datos.md),
  [0003](docs/decisions/0003-contrato-json-publicado.md)).
- **Capas separadas** en el frontend: `app → components → data → domain`, comprobado con ESLint.
  El dominio (ahorro, rutas, motor de paradas) no depende de React ni de E/S.
- **Contratos compartidos** en [`contracts/`](contracts/README.md): el pipeline y la web prueban
  contra los mismos esquemas y ejemplos.

Todas las decisiones están en [`docs/decisions/`](docs/decisions/README.md).

## Fuentes, licencias y atribución

| Datos                                  | Titular                    | Licencia o condiciones                                               |
| -------------------------------------- | -------------------------- | -------------------------------------------------------------------- |
| Precios de carburantes e histórico     | MITECO                     | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)            |
| Catálogo de puntos de recarga (RIPREE) | MITECO                     | CC BY 4.0 (catálogo publicado en producción)                         |
| Tarifas y estado de recarga (REVE)     | Red Eléctrica de España    | No comercial, con mención de la fuente y la fecha (aún no publicado) |
| Rutas y geocodificación                | Geoapify, © OpenStreetMap | Plan Free; «Powered by Geoapify \| © OpenStreetMap contributors»    |
| Teselas del mapa                       | OpenFreeMap, OpenStreetMap | Instancia pública sin clave ni garantía de disponibilidad            |

FuelShift indica las transformaciones que aplica (por ejemplo, las medias son cálculos propios,
no estadísticas de MITECO). Las unidades de cada producto siguen la Orden ITC/2308/2007; detalle
en [`docs/data-contract.md`](docs/data-contract.md).

## Stack

- **Web**: Next.js 16 (App Router, exportación estática), React 19, TypeScript estricto,
  Tailwind CSS 4, MapLibre GL JS y gráficos SVG propios.
- **Datos**: Python 3.12, Pydantic y JSON Schema 2020-12.
- **Rutas**: Cloudflare Workers Free con Durable Objects SQLite.
- **Calidad**: Vitest, Playwright, Pytest, ESLint, Prettier y Ruff.
- **Operación**: GitHub Actions, Cloudflare Pages Free y Dependabot.

## Automatización, seguridad y coste

| Workflow                                                                   | Cuándo             | Qué hace                                                                                                          |
| -------------------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------- |
| [`ci.yml`](.github/workflows/ci.yml)                                       | PR y push a `main` | Higiene del repositorio, formato, ESLint, tipos, Vitest con cobertura, build, Ruff y Pytest                       |
| [`deploy-cloudflare.yml`](.github/workflows/deploy-cloudflare.yml)         | Cada 4 h y manual  | Descarga MITECO, valida y despliega si cambian los datos o los históricos ([guía](docs/deployment-cloudflare.md)) |
| [`update-miteco-history.yml`](.github/workflows/update-miteco-history.yml) | Día 3 de cada mes  | Añade la fotografía mensual oficial pendiente                                                                     |
| [`vigilancia-produccion.yml`](.github/workflows/vigilancia-produccion.yml) | Cada hora          | Comprueba la web publicada y abre o cierra una incidencia ([guía](docs/monitoring.md))                            |
| [`verify-miteco.yml`](.github/workflows/verify-miteco.yml)                 | Manual             | Verifica la descarga real sin publicar                                                                            |

- **0 €/mes**: Cloudflare Pages y Workers Free, GitHub Actions y fuentes gratuitas. Geoapify
  confirmó por escrito (27/11/2026) que superar la cuota Free no genera cargos: responde HTTP 429.
- **Secretos** solo en GitHub y Cloudflare, nunca en el navegador ni en el código. La clave de
  REVE solo se usaría en el pipeline, en una cabecera, y nunca se sigue una redirección con ella.
- **Cabeceras de seguridad** (CSP, `X-Frame-Options`, `Permissions-Policy`…) en
  `public/_headers` ([detalle](docs/security-headers.md)); auditoría en
  [`docs/security-audit.md`](docs/security-audit.md).
- **Privacidad**: sin cookies ni analítica; la ubicación solo se pide al pulsar y no se guarda.
- Publicación y vuelta atrás: [`docs/release.md`](docs/release.md).

## Instalación y ejecución local

Requisitos: Git, Node.js 24 con npm 11 y Python 3.12. En PowerShell, desde la raíz:

```powershell
npm ci
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.lock

# Descargar y validar los precios de MITECO, preparar la copia web y arrancar
$env:PYTHONPATH = "pipeline/src"
.\.venv\Scripts\python.exe -m fuelshift_data --output data/processed/miteco
npm run data:prepare
npm run dev
```

Abre <http://localhost:3000>. Sin datos preparados, la web compila y muestra un estado vacío
explícito. Los datos descargados y generados están ignorados por Git. El contrato de los
precios está en [`docs/static-data-contract.md`](docs/static-data-contract.md).

Puntos de recarga para el mapa (opcional; sin ellos la web indica que no están publicados):

```powershell
.\.venv\Scripts\python.exe -m fuelshift_data.charging publicar --output data/processed/recarga
npm run data:prepare-charging   # valida y copia a public/data/recarga
```

## Pruebas

```powershell
# Web
npm run format:check
npm run lint
npm run typecheck
npm test                 # Vitest; npm run test:coverage para la cobertura
npm run build

# Navegador: E2E (Chromium y WebKit) con el Worker de rutas simulado, sin clave ni cuota real
npm run build:e2e
npm run test:e2e
npm run test:browser     # prueba de humo contra una web en ejecución (FUELSHIFT_URL)

# Worker de rutas en workerd local, con proveedores simulados
node scripts/routing-runtime-smoke.mjs

# Pipeline: sin acceso a la red
.\.venv\Scripts\python.exe -m ruff format --check pipeline
.\.venv\Scripts\python.exe -m ruff check pipeline
.\.venv\Scripts\python.exe -m pytest
```

## Estructura

```text
src/
  app/                 Páginas de Next.js (mapa, rutas, comparador, estadísticas, privacidad)
  components/          Componentes visuales
  data/                Carga y validación de los JSON publicados y cliente del Worker
  domain/              Reglas de dominio sin React ni E/S
    refuel/, routes/   Ahorro neto de una parada y contratos de rutas
    trip-plan/         Motor de varias paradas
  lib/                 Utilidades genéricas
workers/routing/       Worker de Cloudflare que intermedia Geoapify
pipeline/
  src/fuelshift_data/  Ingesta de MITECO, históricos mensuales y charging/ (RIPREE y REVE)
  tests/               Pruebas aisladas de la red
contracts/             JSON Schema de los datos publicados y ejemplos
scripts/               Preparación de datos, histórico diario, vigilancia y pruebas de navegador
e2e/                   Pruebas E2E con Playwright
docs/                  Decisiones (ADR), contratos, operación, seguridad y capturas
.github/workflows/     CI, despliegue, históricos y vigilancia
```

## Roadmap

1. **Publicación de los datos de recarga** con un workflow propio, aprobado y probado.
2. **Activación de REVE** tras la autorización y la confirmación de republicación.
3. **Planificador eléctrico** en Rutas: batería, consumo, conectores compatibles, curva de carga
   y tarifas reales, con un algoritmo propio separado del de repostaje.
4. **Comparador y estadísticas** con precios de recarga reales.

## Desarrollo

El proyecto sigue una [metodología de desarrollo asistido por IA](docs/desarrollo-ia.md) con
tareas acotadas, revisión independiente y control humano: el propietario revisa y ejecuta todas
las operaciones de Git, las PR y las publicaciones ([AGENTS.md](AGENTS.md)). Los cambios usan
Conventional Commits y se registran en el [CHANGELOG](CHANGELOG.md).

## Licencia

Código bajo licencia [MIT](LICENSE). Los datos pertenecen a sus titulares y se reutilizan según
las condiciones de la tabla de fuentes, con atribución y las transformaciones indicadas.
