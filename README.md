<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/fuelshift-logo-dark.svg">
    <img src="brand/fuelshift-logo.svg" alt="FuelShift" height="56">
  </picture>
</p>

# FuelShift

[![CI](https://github.com/jorgearcenic7/fuelshift/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/jorgearcenic7/fuelshift/actions/workflows/ci.yml)
[![Última publicación en GitHub](https://img.shields.io/github/v/release/jorgearcenic7/fuelshift)](https://github.com/jorgearcenic7/fuelshift/releases)
[![Licencia de atribución](https://img.shields.io/badge/licencia-atribuci%C3%B3n-blue.svg)](LICENSE)

**[Abrir FuelShift](https://fuelshift.pages.dev/)** · [Rutas](https://fuelshift.pages.dev/rutas/) · [Comparador](https://fuelshift.pages.dev/comparador/) · [Estadísticas](https://fuelshift.pages.dev/estadisticas/)

¿Cuánto te ahorras al desviarte para repostar? ¿Dónde puedes cargar tu coche en un viaje?
FuelShift reúne precios de carburantes y puntos de recarga de España en un mapa y calcula
el coste del trayecto con los datos de tu vehículo. La aplicación pública funciona sin cuenta.

![Mapa de gasolineras de España con filtros, ranking de precios y candado de acceso privado en la cabecera](docs/img/v1.3.0-mapa-escritorio.webp)

_Capturas de FuelShift 1.3.0 en local con datos publicados el 25 de diciembre de 2026. Rutas en móvil, de la 1.4.0._

<details>
<summary>Ver recarga, rutas, comparador, estadísticas, históricos y vista móvil</summary>

| Recarga eléctrica                                                                                                                                            | Planificador de rutas                                                                                                                                 | Comparador                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [![Mapa de cargadores en Madrid y lista de instalaciones con su potencia](docs/img/v1.3.0-recarga-escritorio.webp)](docs/img/v1.3.0-recarga-escritorio.webp) | [![Viaje de Madrid a Barcelona listo para calcular con medio depósito](docs/img/v1.3.0-rutas-escritorio.webp)](docs/img/v1.3.0-rutas-escritorio.webp) | [![Gasto anual estimado para gasolina, diésel y electricidad con las medias de carburantes de MITECO](docs/img/v1.3.0-comparador-escritorio.webp)](docs/img/v1.3.0-comparador-escritorio.webp) |

| Estadísticas                                                                                                                                                                       | Históricos                                                                                                                                                          | Móvil                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [![Precio medio de la gasolina 95, coste de llenar el depósito y mapa por provincias](docs/img/v1.3.0-estadisticas-escritorio.webp)](docs/img/v1.3.0-estadisticas-escritorio.webp) | [![Evolución diaria del precio medio y serie mensual de MITECO desde 2007](docs/img/v1.3.0-historicos-escritorio.webp)](docs/img/v1.3.0-historicos-escritorio.webp) | <a href="docs/img/v1.3.0-mapa-movil.webp"><img src="docs/img/v1.3.0-mapa-movil.webp" alt="Mapa de gasolineras y cargadores en móvil con navegación inferior" height="180"></a> <a href="docs/img/v1.4.0-rutas-movil.webp"><img src="docs/img/v1.4.0-rutas-movil.webp" alt="Rutas en móvil con el buscador en una línea y el mapa a la vista" height="180"></a> |

El comparador usa una tarifa eléctrica de ejemplo. El planificador muestra los municipios elegidos antes de calcular el trayecto.

</details>

[Capturas anteriores y procedencia](docs/capturas.md)

## Qué puedes hacer

| Sección                                                   | Funciones                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Mapa](https://fuelshift.pages.dev/)                      | Busca por localidad, dirección o marca. Filtra por combustible, precio y horario. Compara el ranking de la zona visible con todos los resultados y consulta el mapa de calor.                                                                                                                                                                                                    |
| [Gasolineras](https://fuelshift.pages.dev/gasolineras/)   | Explora precios por provincia y municipio. La ficha muestra la evolución de hasta 90 días. Tus descuentos por marca se calculan aparte del precio oficial.                                                                                                                                                                                                                       |
| Recarga eléctrica                                         | Filtra por operador, conector, potencia y corriente. Consulta los detalles de cada emplazamiento de RIPREE.                                                                                                                                                                                                                                                                      |
| [Rutas](https://fuelshift.pages.dev/rutas/)               | Planifica varias paradas con un vehículo de combustión o eléctrico. Compara coste, tiempo y autonomía. Puedes llenar el depósito en cada parada o comprar lo justo, con un mínimo de 10 L siempre que se pueda. Si sales casi sin combustible, busca una gasolinera cercana. Elige la hora de salida y descarta las gasolineras que estarían cerradas a tu llegada según MITECO. |
| [Comparador](https://fuelshift.pages.dev/comparador/)     | Calcula el gasto de gasolina, diésel y electricidad con tu consumo y kilometraje. Puedes usar un perfil de Rutas y combinar recarga doméstica y pública.                                                                                                                                                                                                                         |
| [Estadísticas](https://fuelshift.pages.dev/estadisticas/) | Consulta medias, extremos, diferencias provinciales y coste de un depósito. «¿Lleno hoy o espero?» resume la tendencia reciente del histórico diario.                                                                                                                                                                                                                            |

Los tiempos de viaje incluyen paradas y descansos, pero no atascos. Los cálculos de energía
son estimaciones. Los favoritos, perfiles y descuentos se guardan en el navegador.

## Datos y actualización

| Fuente                                                        | Cadencia prevista                         | Alcance                                                                                                  |
| ------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| [MITECO](docs/data-contract.md)                               | Cada 4 horas                              | Precios y horarios comunicados por las estaciones.                                                       |
| [RIPREE](docs/ripree-automation.md)                           | Cada 2 horas                              | Catálogo de recarga, con índice nacional y detalle provincial bajo demanda.                              |
| [Histórico diario](docs/price-history.md)                     | Una observación por día con datos válidos | Medias nacionales y provinciales desde octubre de 2026 y precios por estación en una ventana de 90 días. |
| [Histórico mensual de MITECO](docs/miteco-monthly-history.md) | Día 3 de cada mes                         | Muestras del primer día de cada mes desde enero de 2007. Los huecos se conservan.                        |

GitHub puede retrasar las ejecuciones programadas. La web muestra la fecha de los datos. El [recibo de publicación](https://fuelshift.pages.dev/data/publication.json)
identifica el commit, la generación y las huellas de los archivos. Si falla una fuente,
el publicador puede conservar su último conjunto válido con la fecha original.

**REVE.** El código admite tarifas por conector con procedencia y vigencia verificables.
La disponibilidad de tarifas en la demo está pendiente de confirmación. La ocupación
en tiempo real queda fuera del alcance. [Condiciones de REVE](docs/decisions/0009-datos-de-recarga-electrica.md)

## Arquitectura

```mermaid
flowchart LR
  M["MITECO y RIPREE"] --> E["Salida UE"]
  E --> P["Python · Pydantic"]
  P --> A["GitHub Actions"]
  H["Históricos y respaldos"] --> A
  A --> S["Cloudflare Pages · HTML y JSON"]
  S --> B["Navegador"]
  B --> T["OpenFreeMap"]
  B --> R["Worker de rutas"]
  R --> G["Geoapify"]
  R --- D["Durable Object · presupuesto"]
  B --> F["Worker de sugerencias"]
  F --> DB["D1 · sugerencias"]
  B --> W["Web Analytics"]
  B --> C["Colector de eventos"]
  C --> N["Analytics Engine"]
  B -->|Acceso privado| Z["Cloudflare Access"]
  Z --> U["Worker de administración"]
  U --> DB
  U --> W
  U --> N
  U -->|Comprobaciones| A
  U -->|Recibo y manifiestos| S
```

- **Web.** Next.js 16 con exportación estática, React 19, TypeScript estricto y Tailwind CSS 4.
  MapLibre GL JS dibuja el mapa y los gráficos estadísticos usan SVG. El dominio separa
  los cálculos de la interfaz y del acceso a datos.
- **Planificación.** El motor de combustión recorre las combinaciones de hasta cuatro paradas
  y compara coste y tiempo, con la reserva y el mínimo por parada. El [modelo eléctrico](src/domain/electric-trip-plan/README.md)
  considera curvas de carga, pérdidas y nivel de batería. El Worker mantiene la clave
  de Geoapify en el servidor y limita el consumo.
- **Publicación.** Python 3.12 normaliza las fuentes y valida los [contratos JSON](contracts/README.md).
  Actions contrasta generaciones y hashes, verifica la publicación y conserva respaldos.
  El diario reside en `data/historico`. La recuperación de artefactos comprueba origen,
  SHA-256 y rutas permitidas antes de utilizar los archivos.
- **Vigilancia.** Un workflow horario comprueba páginas, recursos, antigüedad e integridad
  de los datos. Los fallos generan una incidencia de GitHub. [Operación](docs/monitoring.md)

## Sugerencias y administración

El formulario admite hasta dos imágenes, que el navegador reduce y limpia de metadatos y que
se borran a los 90 días. Carga Turnstile al enviar. El recuento de uso es agregado, sin cookies ni
identificadores, y respeta DNT y GPC. Web Analytics requiere aceptación. Puedes rechazar ambos en [Privacidad](https://fuelshift.pages.dev/privacidad/).

El candado de la cabecera abre **Acceso privado**. Cloudflare Access autentica al propietario
y el Worker valida el JWT y la autorización en cada petición. El [panel privado](docs/admin.md)
permite gestionar sugerencias, consultar tráfico y actividad agregada y revisar ingestas,
GitHub Actions y servicios. Una comprobación CORS acredita que el servicio responde al
preflight. El panel distingue ese resultado de la verificación funcional.

## Coste operativo

El objetivo es **0 €/mes** con Pages, Workers, Cloudflare One, D1 y los servicios gratuitos
del proyecto. El presupuesto depende de las cuotas compartidas y de la configuración de
cada proveedor. [Límites y seguimiento](docs/cuotas-servicios.md)

| Recurso      | Límite de referencia                                                                                                                |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Workers Free | 100 000 peticiones al día por cuenta y 10 ms de CPU por invocación.                                                                 |
| Pages Free   | 20 000 archivos por sitio y 25 MiB por archivo.                                                                                     |
| D1 Free      | 5 millones de filas leídas y 100 000 escritas al día por cuenta.                                                                    |
| Geoapify     | FuelShift limita el uso a 2 800 créditos por ventana de 24 horas. Si se agotan los de medir desvíos, Rutas los aproxima y lo avisa. |

## Desarrollo local

La web requiere Git, Node.js 24 y npm 11. El pipeline necesita Python 3.12.

```powershell
npm ci
npm run dev
```

Abre <http://localhost:3000>. Para preparar las fuentes oficiales y ejecutar el pipeline,
sigue la [guía local](docs/desarrollo-local.md). Sin datos preparados la web muestra
estados vacíos.

```powershell
npm run lint
npm run typecheck
npm run format:check
npm test
npm run test:coverage:scripts
npm run build
npm run build:admin
```

Vitest cubre la web, los Workers y los scripts. El pipeline se prueba con Pytest y Ruff.
Playwright utiliza un build con servicios simulados y una carpeta de salida nueva fuera
del repositorio. [Pruebas E2E](docs/desarrollo-local.md#e2e-con-worker-simulado)

## Documentación y autoría

[Documentación](docs/README.md) · [Decisiones de arquitectura](docs/decisions/README.md) · [Seguridad](docs/security-audit.md) · [Cambios](CHANGELOG.md) · [Notas de 1.4.0](docs/release-notes-v1.4.0.md)

**Autor** · [Jorge Arce Nicolás](https://github.com/jorgearcenic7). El código propio se distribuye
con la [licencia de atribución](LICENSE). Para usos comerciales o integración en aplicaciones,
webs, productos y servicios se exige crédito visible con el nombre y el perfil del autor.
El proyecto utiliza [asistencia de IA con revisión humana](docs/desarrollo-ia.md).

MITECO publica carburantes y RIPREE bajo CC BY 4.0. Las medias son cálculos de FuelShift.
Cartografía de OpenFreeMap y OpenMapTiles con datos © colaboradores de OpenStreetMap.
Rutas y direcciones de Geoapify. [Créditos y licencias](https://fuelshift.pages.dev/licencias/) · [Marcas](docs/brand-logos.md) · [Tipografía](src/app/fonts/README.md)
