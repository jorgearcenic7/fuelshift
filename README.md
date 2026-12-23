<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/fuelshift-logo-dark.svg">
    <img src="brand/fuelshift-logo.svg" alt="FuelShift" height="56">
  </picture>
</p>

# FuelShift

[![CI](https://github.com/jorgearcenic7/fuelshift/actions/workflows/ci.yml/badge.svg)](https://github.com/jorgearcenic7/fuelshift/actions/workflows/ci.yml)
[![Licencia: atribución](https://img.shields.io/badge/licencia-atribuci%C3%B3n-blue.svg)](LICENSE)

**[Abrir la demo pública](https://fuelshift.pages.dev)**

FuelShift ayuda a decidir dónde repostar y cuánto cuesta desplazarse por España con
**datos oficiales**. Reúne precios de carburantes, catálogo de cargadores, cálculo de
ahorro por carretera, comparación energética y estadísticas con históricos desde 2007.

El proyecto mantiene un presupuesto operativo de **0 €/mes** mediante una web estática,
automatización de datos y un servicio de rutas limitado a planes gratuitos. Los precios
y la disponibilidad desconocidos se muestran como tales; las estimaciones del usuario
se distinguen de los datos oficiales y de los resultados calculados por FuelShift.

## Funcionalidades y estado

- **Mapa:** búsqueda normalizada con coincidencias locales, filtros por combustible,
  marca y precio visibles y fáciles de quitar, ranking con ámbito y fecha explícitos,
  geolocalización opcional, favoritos guardados solo en el navegador, enlaces para
  compartir una instalación y fichas con horarios. El mapa de calor permite comparar precios
  con una escala nacional estable al filtrar. Filtro **«Abiertas ahora»** con el horario
  oficial, **descuentos por marca** guardados en el navegador y, en la ficha, **gráfica del
  precio de los últimos 90 días** (se completa día a día desde el 22/12/2026) y botones para
  abrir la ruta en Google Maps, Waze, Apple Maps u OpenStreetMap.
- **Páginas por provincia y municipio:** páginas estáticas en `/gasolineras/` con los precios
  del día, enlazadas en un sitemap propio para que los buscadores las encuentren.
- **Repostaje:** calcula el ahorro neto de acudir a una estación cercana o desviarse
  durante un viaje, descontando el combustible consumido en el desvío. Las distancias
  y los tiempos por carretera se solicitan al pulsar.
- **Rutas:** origen y destino con autocompletado (municipios locales sin peticiones;
  direcciones con consultas limitadas) y perfiles de vehículo guardados en el
  navegador. El código incorpora un planificador de varias paradas para combustión
  y electricidad, con estrategias, itinerario con la marca de cada parada, evolución
  estimada del depósito o batería y preparación de la vuelta como viaje independiente.
  El nivel al salir se elige como la aguja del coche o en litros exactos, y el viaje se
  abre en Google Maps (con todas las paradas), Waze o Apple Maps. Los tiempos incluyen
  tráfico típico, repostajes y los descansos que recomienda la DGT.
- **Comparador:** gasto energético de gasolina, diésel y electricidad con consumos,
  precios y kilometraje editables. El modo personalizado permite copiar el
  consumo de un perfil de Rutas y estimar recarga en casa, pública o mixta
  con precios propios. Recuerda las preferencias en el navegador. Compara
  energía, no coste total de propiedad; los valores iniciales no son tarifas oficiales.
- **Estadísticas:** medias nacionales y provinciales, extremos, diferencias territoriales
  coste de un depósito de referencia y **«¿Lleno hoy o espero?»** con la tendencia reciente. Separa el histórico diario de FuelShift desde
  el 19/10/2026 de las fotografías oficiales mensuales de MITECO desde enero de 2007,
  sin rellenar huecos ni presentar esas fotografías como medias mensuales.
- **Recarga:** catálogo oficial RIPREE con operadores, conectores, potencia y detalle
  provincial bajo demanda; el mapa energético está implementado. No se inventan tarifas
  ni disponibilidad en tiempo real.
- **Sugerencias y privacidad:** formulario privado; Turnstile solo se carga al pulsar
  «Enviar». Analítica opcional, con Aceptar y Rechazar al mismo nivel y retirada desde
  Privacidad. Los accesos y el aviso están publicados; la captura no acredita la recepción
  de mensajes ni la configuración privada de Cloudflare:
  [operación de sugerencias](docs/sugerencias-operacion.md), [analítica](docs/analitica.md).
  Aviso legal, cookies y créditos y licencias en `/aviso-legal`, `/cookies` y `/licencias`.
- **Diseño:** formato app (cabecera oscura, panel flotante sobre el mapa, pestañas inferiores
  en móvil) según la [ADR 0017](docs/decisions/0017-rediseno-formato-app.md).

**Estado comprobado el 21/12/2026:** la demo publica la versión **1.2.0** con mapa
energético, Rutas, comparador y estadísticas. Carburantes y recarga vuelven a
actualizarse tras corregir la incidencia
[#81](https://github.com/jorgearcenic7/fuelshift/issues/81): desde el 9/12 MITECO solo
acepta conexiones desde la UE y las descargas pasan por la
[salida UE](docs/salida-ue.md). Del 10 al 20 de diciembre no hubo observaciones
diarias. Los respaldos Geoportal/DGT siguen en sombra, sin publicar.
**REVE permanece desactivado**; no hay tarifas oficiales ni disponibilidad de
recarga en tiempo real.

## Capturas

Rama `main` (`173efc4`, 22/12/2026), build local con los **datos publicados reales** del
22/12/2026 y cartografía cargada. Producción todavía no incluye las últimas PR; el
recibo `/data/publication.json` identifica su commit. Detalle en [capturas](docs/capturas.md).

![Mapa de España con gasolineras y cargadores, panel flotante con filtros y ranking](docs/img/local-main-mapa-escritorio-2026-12-22.webp)

<p align="center">
  <a href="docs/img/local-main-mapa-movil-2026-12-22.webp">
    <img src="docs/img/local-main-mapa-movil-2026-12-22.webp" alt="Mapa en móvil con agrupaciones, hoja inferior y pestañas" width="320">
  </a>
</p>

![Ficha de una gasolinera con precios, comparación con la media, gráfica de 90 días y botones de navegación](docs/img/local-main-ficha-escritorio-2026-12-22.webp)

![Comparador de gasolina, diésel y electricidad con las medias de hoy](docs/img/local-main-comparador-escritorio-2026-12-22.webp)

![Estadísticas con indicadores, mapa provincial y «¿Lleno hoy o espero?»](docs/img/local-main-estadisticas-escritorio-2026-12-22.webp)

[Más vistas y procedencia](docs/capturas.md): el buscador de Rutas y las capturas anteriores
(producción del 18/12/2026, candidato 1.2.0 y archivo del 16/11/2026).

## Arquitectura

```mermaid
flowchart LR
  M["MITECO: precios y RIPREE"] --> P["Pipeline Python: JSON validados"]
  P --> A["GitHub Actions: preparación y build"]
  A --> S["Cloudflare Pages: web estática y datos"]
  S --> N["Navegador"]
  N --> T["OpenFreeMap: teselas"]
  N -->|"Solicitud del usuario"| W["Worker de rutas: límites y presupuesto"]
  W --> G["Geoapify"]
  W --- D["Durable Object: presupuesto persistente"]
```

El pipeline valida fuentes, normaliza unidades y genera JSON estáticos. La publicación
comprueba contratos, hashes y generaciones antes de sustituir un conjunto; ante fallos
conserva el último válido. El histórico diario usa una rama de datos independiente,
sin escrituras de ingesta en `main`. REVE no participa en el flujo activo del diagrama.

El [panel privado de administración](docs/admin.md) está preparado para un Worker
independiente protegido por Cloudflare Access. Consulta la misma D1 de sugerencias,
métricas agregadas y evidencias de publicación. Su activación y la verificación de
la cuenta siguen pendientes.

El frontend separa `app → components → data → domain`, con saltos hacia capas inferiores
y fronteras comprobadas mediante ESLint. El dominio no depende de React ni de E/S;
la capa de datos valida y adapta las fuentes. Los [contratos compartidos](contracts/README.md)
relacionan productor, esquemas, ejemplos sintéticos y consumidores.

El Worker guarda la clave de Geoapify fuera del navegador y aplica un presupuesto
persistente de 2400 créditos por 24 horas y límites por visitante. Su indisponibilidad
no impide consultar precios o estadísticas. Las [ADR](docs/decisions/README.md)
explican alternativas, estados de aprobación y límites arquitectónicos.

## Retos técnicos

- **Ahorro comparable:** separar ahorro bruto, gasto del desvío y referencia de compra;
  una estación cercana en línea recta puede ser inaccesible o no resultar rentable.
- **Optimización acotada:** el motor de combustión usa programación dinámica con frontera
  de Pareto entre coste, tiempo y paradas. El eléctrico modela batería, curvas AC/DC,
  pérdidas y sesiones de carga; sus límites de candidatos y discretización se declaran.
  Confirmar la carretera no confirma energía, disponibilidad ni precio de una recarga.
- **Rigor eléctrico:** compatibilidad por un mismo conector, potencia coherente o sin
  verificar, tarifas personales identificadas y costes no comparables cuando faltan
  precios. La estrategia económica admite la tolerancia aprobada en la ADR 0012.
- **Rendimiento:** índice nacional ligero para recarga y detalle por provincia al abrir
  una ficha, evitando descargar todo el catálogo completo para dibujar el mapa.
- **Resiliencia:** generaciones consistentes, lectores compatibles y recuperación por
  fuente evitan mezclar publicaciones o perder datos válidos al fallar una ingesta.

El dominio incluye pruebas con oráculos para los optimizadores; sus resultados históricos
y limitaciones se documentan junto a los módulos. No equivalen a una garantía de óptimo
global fuera de las candidatas evaluadas. El [diseño aprobado](DESIGN.md) prioriza mapa,
móvil, teclado, foco visible y estados de ausencia o error explícitos.

## Stack

| Área          | Tecnologías                                                                        |
| ------------- | ---------------------------------------------------------------------------------- |
| Web           | Next.js 16 con exportación estática, React 19, TypeScript estricto, Tailwind CSS 4 |
| Visualización | MapLibre GL JS y gráficos SVG propios                                              |
| Datos         | Python 3.12, Pydantic y JSON Schema 2020-12                                        |
| Rutas         | Cloudflare Workers Free y Durable Objects SQLite                                   |
| Calidad       | Vitest, Playwright, Pytest, ESLint, Prettier y Ruff                                |
| Operación     | GitHub Actions, Cloudflare Pages Free y Dependabot                                 |

## Ejecutar en local

Requisitos: Git, Node.js 24 con npm 11; Python 3.12 para preparar datos oficiales.

```powershell
npm ci
npm run dev
```

Abre <http://localhost:3000>. Sin datos preparados, la web muestra estados vacíos explícitos.
La [guía de desarrollo local](docs/desarrollo-local.md) explica instalación del pipeline,
descarga opcional de fuentes oficiales, preparación de JSON y comprobaciones por alcance.
Los E2E usan siempre el Worker simulado y una carpeta de salida nueva fuera del repositorio.

## Datos, seguridad y coste

MITECO aporta carburantes, históricos y RIPREE bajo **CC BY 4.0**. Las medias son cálculos
de FuelShift, no estadísticas oficiales. Geoapify y OpenStreetMap requieren atribución;
OpenFreeMap presta las teselas sin garantía de disponibilidad. Condiciones y procedencia
en [carburantes](docs/data-contract.md), [recarga](docs/movilidad-electrica.md) y
[rutas](docs/rutas-research.md). Activar REVE requiere autorización y confirmar republicación.

La web no incorpora cuentas. La analítica requiere consentimiento previo y respeta
DNT/GPC; las preferencias y los favoritos se guardan en el navegador. La ubicación
se solicita voluntariamente; la [política de privacidad](https://fuelshift.pages.dev/privacidad/)
describe proveedores, datos enviados y retención. Los secretos quedan en GitHub y Cloudflare,
y las [cabeceras de seguridad](docs/security-headers.md) acompañan a la exportación estática.

El coste cero depende de conservar planes gratuitos, cuotas y presupuestos: no se añaden
servicios facturables. El [publicador](docs/deployment-cloudflare.md) y la
[automatización RIPREE](docs/ripree-automation.md) documentan recuperación y límites;
la [vigilancia](docs/monitoring.md) detecta fallos y datos antiguos.

## Documentación y licencia

Consulta el [índice documental](docs/README.md), el [CHANGELOG](CHANGELOG.md) y la
[guía de versiones y rollback](docs/release.md). Se utiliza asistencia de IA con tareas
acotadas, revisión y control humano, según la [metodología](docs/desarrollo-ia.md).

La [licencia de atribución de Jorge Arce Nicolás](LICENSE) permite usar, modificar y comercializar su código. Si se usa con fines comerciales o se integra en una aplicación, web, producto o servicio, incluidos los servicios SaaS, debe mostrarse un crédito visible con su nombre y [perfil de GitHub](https://github.com/jorgearcenic7). Consulta la sección 4 para conocer los formatos admitidos.

Datos, marcas y fuentes conservan sus condiciones
y atribuciones propias; véanse los [logotipos](docs/brand-logos.md) y la
[fuente de interfaz](src/app/fonts/README.md).
