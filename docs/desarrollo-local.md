# Desarrollo local

Requisitos: Git, Node.js 24 con npm 11 y Python 3.12 para el pipeline. Ejecutar desde
la raíz del repositorio. Estos comandos son una referencia para el desarrollador;
no autorizan a un agente a instalar herramientas, descargar datos o ampliar su tarea.
En PowerShell, usar `npm.cmd` si la política impide ejecutar `npm.ps1`.

## Instalar y arrancar

```powershell
npm ci
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.lock
npm run dev
```

Abrir <http://localhost:3000>. Sin datos preparados la web compila y muestra estados
vacíos explícitos. Las dependencias se fijan en los archivos de bloqueo; no hace
falta configurar servicios facturables ni claves de producción para arrancar.

## Preparar datos oficiales

Estas descargas acceden a las fuentes reales. Son opcionales para desarrollar la
interfaz y no sustituyen las fixtures de pruebas. Los datos descargados y generados
localmente están ignorados por Git, salvo el histórico mensual versionado.

Carburantes:

```powershell
$env:PYTHONPATH = "pipeline/src"
.\.venv\Scripts\python.exe -m fuelshift_data --output data/processed/miteco
npm run data:prepare
```

Catálogo RIPREE, sin REVE:

```powershell
$env:PYTHONPATH = "pipeline/src"
.\.venv\Scripts\python.exe -m fuelshift_data.charging publicar --output data/processed/recarga --schema-version 1.2.0
npm run data:prepare-charging
```

La CLI conserva 1.1.0 por defecto; el ejemplo selecciona 1.2.0 explícitamente, como
el workflow de ingesta. Preparar datos locales no publica ni promueve un contrato
en producción. Consultar [contratos](../contracts/README.md),
[carburantes](static-data-contract.md), [recarga](movilidad-electrica.md) y
[reproducción del histórico mensual](miteco-monthly-history.md).

## Elegir comprobaciones

Seleccionar según el cambio en la [referencia compartida](../.agents/skills/fuelshift-quality-gate/references/comprobaciones.md).
Las entradas de código y pruebas están en la [guía de navegación](../CODEX-NAVIGATION-GUIDE.md).
No ejecutar el catálogo completo por defecto.

```powershell
# Web: seleccionar las comprobaciones pertinentes
npm run format:check
npm run lint
npm run typecheck
npm test -- src/domain/charging.test.ts src/data/charging.test.ts
npm run build

# Pipeline: pruebas aisladas de la red
.\.venv\Scripts\python.exe -m ruff format --check pipeline
.\.venv\Scripts\python.exe -m ruff check pipeline
.\.venv\Scripts\python.exe -m pytest pipeline/tests/test_contract.py
```

`npm test` y `python -m pytest` ejecutan sus suites completas; `npm run test:coverage`
añade cobertura web. Los scripts actuales están en [package.json](../package.json),
el entorno Python en [pyproject.toml](../pyproject.toml) y los controles obligatorios
en [CI](../.github/workflows/ci.yml). Una comprobación documental no necesita build,
pruebas funcionales ni E2E.

## E2E con Worker simulado

Los E2E requieren los navegadores de Playwright ya disponibles y los datos que
utilice el build. No instalar navegadores automáticamente. Preparar siempre
`npm run build:e2e`: [el guard](../e2e/global-setup.ts) rechaza un build que apunte al
Worker real. No usar claves ni cuota de producción, ni eludir esa protección.

Playwright vacía la carpeta de salida al empezar. Para **cada ejecución**, generar
otra ruta absoluta fuera del repositorio y comprobar que no exista. No usar
`test-results/`, sus subcarpetas, una ruta reutilizada ni una carpeta con evidencias.
Ejemplo PowerShell con un spec seleccionado:

```powershell
npm run build:e2e
$e2eOutput = Join-Path ([System.IO.Path]::GetTempPath()) ("fuelshift-e2e-" + [guid]::NewGuid().ToString("N"))
if (Test-Path -LiteralPath $e2eOutput) { throw "La salida E2E ya existe" }
npm run test:e2e -- e2e/regresion.spec.ts --output "$e2eOutput"
```

Verificar que la carpeta temporal del entorno esté fuera del repositorio antes
de ejecutar. No crear previamente `$e2eOutput`. Para otra ejecución, generar un
nuevo identificador. Los proyectos cubren Chromium y WebKit en escritorio y móvil;
WebKit no equivale a una comprobación en un iPhone físico.

## Worker y pruebas de humo

```powershell
# Worker local, sin proveedores reales
npm test -- workers/routing/test
node scripts/routing-runtime-smoke.mjs
```

`npm run test:browser` ejecuta la prueba de humo sobre una web ya en ejecución,
seleccionada mediante `FUELSHIFT_URL`. Acordar antes el destino y el acceso a red;
no sustituye los E2E simulados ni autoriza consultas al Worker de producción.
Las pruebas de navegador y sus límites se describen en [rutas](rutas-research.md).

La publicación y la recuperación tienen su propio [procedimiento](release.md).
Todas las escrituras Git y operaciones de publicación corresponden al propietario,
según [AGENTS.md](../AGENTS.md).
