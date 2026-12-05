# Navegación compartida de FuelShift

Guía para Codex, Claude Code y cualquier otro agente. No sustituye a
[AGENTS.md](AGENTS.md), no concede permisos y no requiere ECC. Leer solo la fila
de la tarea y las referencias necesarias, no todos los archivos enlazados.

## Empezar con poco contexto

1. Identificar alcance, aceptación y archivos asignados. Si las instrucciones ya
   están en el contexto, no releerlas salvo que cambien.
2. Consultar el `AGENTS.md` del directorio afectado: [src](src/AGENTS.md),
   [pipeline](pipeline/AGENTS.md) o [Worker](workers/routing/AGENTS.md).
   Si el cliente no los descubre automáticamente, leerlos explícitamente.
3. Buscar rutas con `rg --files src/components/map` o texto con
   `rg -n 'símbolo' src/domain/trip-plan`; acotar antes de abrir archivos completos.
4. Consultar [el índice documental](docs/README.md) solo si falta una decisión o
   un procedimiento. Compartir contrato, rutas y resultados, no la conversación entera.

## Entradas por tarea

Las rutas de esta tabla son puntos de entrada, no una lista de lectura obligatoria.
Las pruebas son una selección inicial; ampliar según el riesgo del cambio.

| Tarea                                    | Código y contrato                                                                                            | Referencias                                                                                                                                                                            | Pruebas iniciales                                                       |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Páginas, navegación y privacidad         | `src/app/`, `src/components/layout/`                                                                         | [Diseño](DESIGN.md), [cabeceras](docs/security-headers.md)                                                                                                                             | Test vecino, lint y tipos; E2E de regresión si cambia interacción       |
| Mapa, filtros, ranking y calor           | `src/components/map/fuel-map-app.tsx`, `station-map.tsx`; `src/domain/stations.ts`, `price-heatmap.ts`       | [ADR 0004](docs/decisions/0004-proveedor-de-mapa.md), [diseño](DESIGN.md)                                                                                                              | Vitest del dominio afectado; `e2e/regresion.spec.ts`                    |
| Cargadores y mapa conjunto               | `src/domain/charging.ts`, `src/data/charging.ts`, `src/components/map/charging-*`, `energy-layers.ts`        | [ADR 0010](docs/decisions/0010-mapa-energetico-unificado.md), [recarga](docs/movilidad-electrica.md)                                                                                   | Tests `charging.test.ts`; `e2e/mapa-energetico.spec.ts`                 |
| Repostaje cercano o desvío de una parada | `src/domain/refuel/`, `src/components/refuel/`                                                               | [ADR 0007](docs/decisions/0007-intermediario-de-rutas.md), [investigación de rutas](docs/rutas-research.md)                                                                            | Vitest de `src/domain/refuel` y pruebas de la UI afectada               |
| Planificador de varias paradas           | `src/domain/trip-plan/`, `src/domain/routes/`, `src/components/routes/`                                      | [ADR 0008](docs/decisions/0008-motor-de-varias-paradas.md), [ADR 0011](docs/decisions/0011-planificador-electrico-unificado.md), [plan eléctrico](docs/planificador-electrico-plan.md) | Vitest de ambos dominios; `e2e/rutas.spec.ts` con Worker simulado       |
| Proveedor, caché y cuotas de rutas       | `src/data/road-routing/`, `src/domain/refuel/routing-api.ts`, `workers/routing/`                             | [Instrucciones del Worker](workers/routing/AGENTS.md), ADR 0007/0008                                                                                                                   | Vitest de adaptadores y `workers/routing/test/`                         |
| Comparador energético                    | `src/components/comparison/`, `src/domain/energy-comparison.ts`, `comparator-link.ts`, `fuel-units.ts`       | [Diseño](DESIGN.md)                                                                                                                                                                    | Tests de cálculo y unidades; regresión del comparador                   |
| Estadísticas e históricos                | `src/components/statistics/`, `src/data/*history.ts`, `src/domain/*history.ts`                               | [Diario](docs/price-history.md), [mensual](docs/miteco-monthly-history.md), [ADR 0006](docs/decisions/0006-estadisticas-en-un-solo-lugar.md)                                           | Vitest vecino; Pytest mensual o tests del script si cambia el productor |
| Ingesta de carburantes                   | `pipeline/src/fuelshift_data/pipeline.py`, `normalization.py`, `generation.py`                               | [Fuente MITECO](docs/data-contract.md), [salida estática](docs/static-data-contract.md)                                                                                                | Pytest de descarga, normalización, generación y contrato; Ruff          |
| Ingesta y contrato RIPREE                | `pipeline/src/fuelshift_data/charging/`, `scripts/charging-dataset.mjs`, `scripts/prepare-charging-data.mjs` | [Contratos](contracts/README.md), [ADR 0009](docs/decisions/0009-datos-de-recarga-electrica.md), ADR 0010                                                                              | Pytest de recarga/contrato; Vitest del preparador y lectores            |
| Preparación, publicación y vigilancia    | `.github/workflows/`, script concreto de `scripts/`                                                          | [Despliegue](docs/deployment-cloudflare.md), [monitorización](docs/monitoring.md), [ADR 0005](docs/decisions/0005-almacen-del-historico.md)                                            | Tests del script; validación de artefactos sin red ni publicación       |
| Instrucciones, perfiles y skills         | `AGENTS.md`, `.agents/skills/`, adaptadores `.claude/` y `.codex/`                                           | [Metodología](docs/desarrollo-ia.md), [ECC](docs/codex-ecc.md)                                                                                                                         | Enlaces, formato y coherencia; sintaxis de perfiles solo si cambian     |

## Elegir las comprobaciones

La referencia de selección es [comprobaciones de FuelShift](.agents/skills/fuelshift-quality-gate/references/comprobaciones.md).
Confirmar comandos en [package.json](package.json), [pyproject.toml](pyproject.toml)
y [CI](.github/workflows/ci.yml). Estos ejemplos no autorizan instalaciones ni servicios:

```text
npm run lint
npm run typecheck
npm test -- src/domain/charging.test.ts src/data/charging.test.ts
npm test -- workers/routing/test
python -m pytest pipeline/tests/test_contract.py
python -m ruff check pipeline
python -m ruff format --check pipeline
```

Usar el entorno Python ya preparado; en PowerShell, `npm.cmd` si la política impide
ejecutar `npm.ps1`. Para E2E, preparar `npm run build:e2e` y ejecutar únicamente los
specs pertinentes con `npm run test:e2e -- e2e/regresion.spec.ts`. El guard de
`e2e/global-setup.ts` rechaza builds que apunten al Worker real; no eludirlo.
Si faltan datos o herramientas, declarar la limitación: no descargar ni instalar
automáticamente. Capturas y rendimiento son pruebas bajo demanda, no sustituyen
las funcionales. Para cierre de una PR funcional, aplicar además los checks de CI.

Para cambios solo documentales, comprobar enlaces locales, UTF-8/LF, formato y
`git diff --check`; no hace falta ejecutar la aplicación. Revisar también los
archivos nuevos: no aparecen en el diff habitual. El perfil revisor restringido
recibe las evidencias del coordinador, conforme a la metodología.

## Evitar exploraciones de artefactos

No recorrer por defecto `node_modules/`, `.venv/`, `.next/`, `out/`, `dist/`,
`coverage/`, `playwright-report/`, `test-results/`, `.screenshots/`, `.wrangler/`,
`.git/`, cachés ni perfiles de navegador. Tampoco abrir masivamente `data/` o
`public/data/`: contienen datos descargados o generados; el histórico mensual
publicado también incluye datos versionados, no es código prescindible.

Si la tarea requiere una captura, informe o conjunto publicado, abrir solo el
artefacto necesario. No borrar ni regenerar evidencias de otra sesión. Preferir
`contracts/examples/` y las fixtures de cada suite para comprender formatos;
no confundir datos sintéticos con datos reales. No leer `.env` ni credenciales.

## Herramientas y mantenimiento

- **ECC:** cargar solo una skill pertinente disponible en la sesión. La guía
  externa de ECC enlazada en [su documentación local](docs/codex-ecc.md) describe
  ECC; esta guía describe FuelShift. No copiar catálogos ni activar hooks.
- **RTK:** usarlo explícitamente donde sea compatible; ante errores o una revisión
  crítica, consultar la salida original. No instalarlo ni ejecutar `rtk init`.
- **Hallmark:** consultar las decisiones de [DESIGN.md](DESIGN.md); no aplicar
  automáticamente criterios de landing a una aplicación cartográfica.
- Actualizar la fila afectada si cambia una entrada o comando. Mantener el estado
  de funcionalidades en README/CHANGELOG y el estado de decisiones en las ADR,
  sin duplicarlos aquí. Esta guía no contiene contadores de tests ni versiones de herramientas.
