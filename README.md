<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/fuelshift-logo-dark.svg">
    <img src="brand/fuelshift-logo.svg" alt="FuelShift" height="56">
  </picture>
</p>

# FuelShift

[![CI](https://github.com/jorgearcenic7/fuelshift/actions/workflows/ci.yml/badge.svg)](https://github.com/jorgearcenic7/fuelshift/actions/workflows/ci.yml)
[![Licencia: MIT](https://img.shields.io/badge/licencia-MIT-blue.svg)](LICENSE)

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
  compartir una instalación y fichas con horarios y navegación. El mapa de calor permite comparar precios
  con una escala nacional estable al filtrar.
- **Repostaje:** calcula el ahorro neto de acudir a una estación cercana o desviarse
  durante un viaje, descontando el combustible consumido en el desvío. Las distancias
  y los tiempos por carretera se solicitan al pulsar.
- **Rutas:** origen y destino con autocompletado (municipios locales sin peticiones;
  direcciones con consultas limitadas) y perfiles de vehículo guardados en el
  navegador. El código incorpora un planificador de varias paradas para combustión
  y electricidad, con estrategias, itinerario numerado, evolución estimada del
  depósito o batería y preparación de la vuelta como viaje independiente.
- **Comparador:** gasto energético de gasolina, diésel y electricidad con consumos,
  precios y kilometraje editables. El modo personalizado permite copiar el
  consumo de un perfil de Rutas y estimar recarga en casa, pública o mixta
  con precios propios. Recuerda las preferencias en el navegador. Compara
  energía, no coste total de propiedad; los valores iniciales no son tarifas oficiales.
- **Estadísticas:** medias nacionales y provinciales, extremos, diferencias territoriales
  y coste de un depósito de referencia. Separa el histórico diario de FuelShift desde
  el 19/10/2026 de las fotografías oficiales mensuales de MITECO desde enero de 2007,
  sin rellenar huecos ni presentar esas fotografías como medias mensuales.
- **Recarga:** catálogo oficial RIPREE con operadores, conectores, potencia y detalle
  provincial bajo demanda; el mapa energético está implementado. No se inventan tarifas
  ni disponibilidad en tiempo real.
- **Servicios preparados, desactivados:** sugerencias privadas con consulta y auditoría
  de retención/capacidad; Web Analytics y eventos de uso sin texto libre ni identificadores.
  Su activación y la decisión propuesta de analítica requieren revisión del propietario:
  [operación de sugerencias](docs/sugerencias-operacion.md), [analítica](docs/analitica.md).

**Implementación y publicación son estados distintos.** Las capturas acreditan la web
publicada el 16/11/2026; la publicación posterior del catálogo RIPREE consta en la
[ADR 0011](docs/decisions/0011-planificador-electrico-unificado.md). El repositorio incluye
el mapa energético y los motores e interfaz del planificador unificado, descritos en
el [CHANGELOG](CHANGELOG.md); esta documentación no acredita su despliegue actual.
La versión declarada del código es 1.1.0, independiente de la fecha de los datos.
**REVE permanece desactivado**. Comparador y estadísticas con tarifas reales de recarga
siguen fuera del alcance implementado descrito aquí.

## Capturas

![Mapa en escritorio con búsqueda, filtros, ranking y estaciones agrupadas](docs/img/mapa-escritorio.webp)

<p align="center">
  <a href="docs/img/mapa-movil.webp">
    <img src="docs/img/mapa-movil.webp" alt="Mapa en móvil con búsqueda y navegación inferior" width="320">
  </a>
</p>

![Comparador con valores editables y diferencias de gasto energético](docs/img/comparador-escritorio.webp)

![Estadísticas nacionales, provinciales e históricos separados](docs/img/estadisticas-escritorio.webp)

Capturas reales de producción del **16/11/2026**, anteriores a Rutas y al mapa energético.
Los precios corresponden a esa fecha; no son una muestra del catálogo actual.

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

El frontend separa `app → components → data → domain`, con saltos hacia capas inferiores
y fronteras comprobadas mediante ESLint. El dominio no depende de React ni de E/S;
la capa de datos valida y adapta las fuentes. Los [contratos compartidos](contracts/README.md)
relacionan productor, esquemas, ejemplos sintéticos y consumidores.

El Worker guarda la clave de Geoapify fuera del navegador y aplica un presupuesto
persistente de 2400 créditos por 24 horas y límites por visitante. Su indisponibilidad
no impide consultar precios o estadísticas. Las [12 ADR](docs/decisions/README.md)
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

La web no incorpora cuentas, cookies ni analítica propia. La ubicación se solicita
voluntariamente; la [política de privacidad](https://fuelshift.pages.dev/privacidad/)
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

Código bajo licencia [MIT](LICENSE). Datos, marcas y fuentes conservan sus condiciones
y atribuciones propias; véanse los [logotipos](docs/brand-logos.md) y la
[fuente de interfaz](src/app/fonts/README.md).
