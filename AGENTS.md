# AGENTS.md — FuelShift

## Objetivo

Crear una aplicación web pública de precios oficiales de carburantes y recarga en España, comparador de costes energéticos y estadísticas, con coste operativo inicial de **0 €/mes**. Priorizar rigor de datos, UX accesible, rendimiento, seguridad, simplicidad y valor profesional.

## Reglas no negociables

- No introducir servicios facturables ni APIs de pago sin autorización explícita.
- Mantener el diseño de referencia aprobado; no mostrar datos ni funcionalidades simuladas como reales.
- Usar datos oficiales, registrar origen y antigüedad; conservar el último conjunto válido si falla la ingesta.
- Commits y títulos de PR: `tipo(alcance): descripción en español`. Tipos: feat, fix, refactor, perf, test, docs, style, build, ci, chore, revert.
- No desproteger `main` para automatizar ingestas. Los datos persistentes y los despliegues requieren un mecanismo separado, aprobado y probado.
- No introducir secretos en el código, el historial Git ni el navegador.

## Stack

Next.js App Router con exportación estática, React 19/TypeScript estricto, Tailwind CSS 4, MapLibre GL JS y gráficos SVG propios (sin librería de gráficos).
Python 3.12 con Pydantic; salida en JSON estático validado con JSON Schema, sin base de datos para los datos publicados. Única excepción: D1 exclusivamente para las sugerencias recibidas ([ADR 0013](docs/decisions/0013-sugerencias.md)); ningún otro dato ni servicio puede usarla. La analítica usa solo Cloudflare Web Analytics con instalación manual y Analytics Engine para recuentos del catálogo cerrado ([ADR 0014](docs/decisions/0014-analitica-privada.md)); ninguno almacena datos publicados ni identificadores.
GitHub Actions, Cloudflare Pages Free, Pytest, Vitest, Playwright, Ruff, ESLint y Prettier.

## Flujo de trabajo

Planificar → implementar un alcance acotado → probar → revisar → verificar → documentar.
Describir los archivos cambiados, riesgos, pruebas realmente ejecutadas y resultados; no afirmar verificaciones inexistentes.
Evitar cambios grandes no relacionados. Separar UI, dominio, acceso a datos y pipeline.

## GitHub

- Ramas con prefijos `feat/`, `fix/`, `docs/`, `test/`, `ci/`, `chore/`, etc.
- Ruleset de `main`: PR obligatoria, conversaciones resueltas, historial lineal, bloqueo de borrado y force-push, CI obligatorio cuando sus checks estén disponibles.
- Preferir Squash and merge, con título Conventional Commits; nunca realizarlo sin aprobación.
- No exigir aprobación externa imposible si hay un único desarrollador.

## Control humano de Git y operaciones

- El propietario ejecuta personalmente **todas** las operaciones de escritura en Git: crear o cambiar ramas, worktrees, `add`, commit, push, creación de PR, merge y etiquetas. Los agentes solo consultan Git y proponen comandos, mensajes y descripciones para revisión humana. Trabajar con ramas cortas y PR; nunca escribir directamente en `main` ni fusionar sin autorización expresa.
- Los agentes no publican releases, no despliegan ni disparan workflows de publicación. No escriben directamente en `main` ni alteran sus protecciones.
- Estas restricciones no cambian las automatizaciones de producción existentes y previamente autorizadas, incluidos despliegues e históricos. No modificarlas para eludir el control humano.
- Cada commit propuesto representa un cambio coherente y revisable, con Conventional Commits en español; no fabricar actividad. Mantener PR obligatoria, CI en verde y squash merge ejecutado y autorizado por el propietario.
- Antes de publicar, el propietario debe comprender el cambio, revisar el diff, validar las decisiones y ejecutar las comprobaciones finales. No ocultar el uso de IA ni inventar evidencias de autoría o revisión humana.

## Desarrollo asistido y recursos

- Para localizar código y pruebas, consultar solo la fila pertinente de [la guía compartida de navegación](CODEX-NAVIGATION-GUIDE.md). Antes de trabajar en [frontend](src/AGENTS.md), [pipeline](pipeline/AGENTS.md) o [Worker](workers/routing/AGENTS.md), leer sus instrucciones específicas. Complementan estas reglas sin conceder permisos adicionales.
- Seguir [la metodología reducida](docs/desarrollo-ia.md): una tarea acotada, contrato breve, implementación, pruebas proporcionales y revisión. Ningún agente puede ampliar el alcance autorizado.
- Un único agente por defecto. Usar dos cuando haya tareas independientes; máximo **tres simultáneos en total entre Codex y Claude Code**, incluido el coordinador. El coordinador registra la asignación y evita edición concurrente de archivos y análisis duplicados. Sin delegación recursiva.
- El revisor independiente no implementa ni corrige el código que revisa. Puede haber revisión cruzada entre herramientas cuando aporte una comprobación distinta y justificada.
- Máximo dos ciclos automáticos de corrección por tarea; si sigue sin resolverse, detener los reintentos y solicitar intervención humana con evidencias.
- Modelos ligeros y esfuerzo bajo para tareas sencillas; razonamiento medio para desarrollo habitual; alto solo ante complejidad justificada; máximo exclusivamente para problemas críticos. Comprobar disponibilidad y compatibilidad y recomendar la selección al propietario; no afirmar selección automática.
- Usar RTK explícitamente en comandos compatibles. Ante errores y revisiones críticas, consultar la salida original. Buscar con `rg`, leer solo archivos relevantes, evitar lecturas repetidas y cargar únicamente las skills necesarias.
- Playwright vacía su carpeta de salida al empezar. Ejecutar siempre con `--output` apuntando a una carpeta que no exista antes de esa ejecución y quede fuera del repositorio; por ejemplo, una subcarpeta nueva con marca de tiempo dentro de la carpeta de evidencias del trabajo. Nunca usar como salida `test-results/` ni sus subcarpetas, una carpeta ya usada ni una que contenga evidencias, ni siquiera de forma temporal.
- Mantener sesiones enfocadas y compartir contratos, decisiones y resultados breves. No instalar herramientas, modificar configuración global, activar nuevos hooks ni facturación adicional sin autorización expresa.

## Herramientas de desarrollo

ECC es opcional, externo al repositorio y ajeno a producción. Preferir su plugin nativo si es compatible; no copiarlo entero ni duplicar instalaciones. Revisar personalmente hooks, herramientas y permisos antes de habilitarlos; las reglas de FuelShift prevalecen. Consultar [el estado y procedimiento de ECC](docs/codex-ecc.md) antes de configurarlo.

Hallmark es una referencia de auditoría de diseño, no una dependencia ni una autorización para cambiar la interfaz. Sus decisiones aplicables están en [DESIGN.md](DESIGN.md). No cargar catálogos completos de skills ni activar orquestadores por defecto.

## Estilo y comentarios

Mantener el estilo existente y código sencillo, modular y explicable por el propietario. Los comentarios deben ser naturales, profesionales y concisos; en español cuando expliquen decisiones de dominio. Explicar motivos, reglas de negocio, límites deliberados, casos límite, seguridad, ahorro de recursos o alternativas descartadas cuando aporten contexto. No repetir el código, introducir errores deliberados ni simular autoría humana.

## Decisiones y servicios externos

Consultar el estado de cada decisión en [el índice de ADR](docs/decisions/README.md); una propuesta no equivale a aprobación. Cambiar contrato, límites o presupuesto del Worker requiere una ADR nueva aprobada; la ADR 0007 no se reescribe. Las pruebas E2E usan siempre el Worker simulado (`npm run build:e2e`), nunca la clave ni la cuota de producción.

REVE permanece desactivado. No consultar con la clave real ni activar tarifas o disponibilidad sin autorización expresa. La [documentación](docs/README.md), el README y el CHANGELOG describen arquitectura y estado; este archivo contiene reglas permanentes, no un calendario de PR.
