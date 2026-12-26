# Despliegue estático en Cloudflare Pages

## Alcance

FuelShift se publica como una exportación estática de Next.js mediante **Direct Upload**. GitHub
Actions descarga y valida MITECO, prepara los JSON, construye `out/` y solo entonces llama a
Wrangler. No se despliegan Pages Functions, Workers, servidores, bases de datos ni servicios de
pago. El Worker de rutas (`workers/routing/`) es independiente: ningún workflow lo despliega y lo
publica a mano el propietario según la [ADR 0007](decisions/0007-intermediario-de-rutas.md).
El [Worker de administración](admin.md) tiene su propio despliegue manual, al margen
del publicador de Pages.

El workflow [`.github/workflows/deploy-cloudflare.yml`](../.github/workflows/deploy-cloudflare.yml)
se ejecuta cada cuatro horas, admite `workflow_dispatch` y encadena entregas de datos
mediante `workflow_run`. Solo opera sobre `main` y
serializa los despliegues de producción. Un fallo anterior al último paso no llama a Cloudflare
y, por tanto, la publicación vigente permanece intacta. Cloudflare conserva además despliegues
de producción anteriores para recuperación.

## Configuración inicial

1. Crear una cuenta en el plan **Cloudflare Free**. No activar Workers Paid, R2 ni complementos
   facturables.
2. Crear un proyecto de Pages de tipo **Direct Upload**, con la rama de producción `main`. Puede
   hacerse localmente con autenticación OAuth, sin copiar el token a la línea de comandos:

   ```powershell
   npx wrangler login
   npx wrangler pages project create <proyecto> --production-branch=main
   ```

   No conectar la integración Git de Cloudflare: el único camino de publicación previsto es el
   publicador de GitHub Actions. Si ya existe un proyecto conectado a Git, desactivar los
   despliegues automáticos de producción y preview antes de usar Wrangler.

3. En Cloudflare, crear un API Token personalizado limitado a la cuenta elegida y con un único
   permiso: `Account > Cloudflare Pages > Edit`. No usar la Global API Key.
4. En GitHub, crear el entorno `production` y restringir sus ramas de despliegue a `main`. Añadir
   dentro del entorno estos secretos:
   - `CLOUDFLARE_API_TOKEN`: token limitado de Pages.
   - `CLOUDFLARE_ACCOUNT_ID`: identificador de la cuenta.

   Los secretos solo se inyectan en el paso final de Wrangler; la ingesta, los tests y el build
   no tienen acceso a ellos. No deben guardarse en variables, archivos `.env`, logs ni comandos
   versionados.

5. Añadir estas variables de Actions, que no son secretas:
   - `CLOUDFLARE_PAGES_PROJECT_NAME`: nombre exacto del proyecto, por ejemplo `fuelshift`.
   - `CLOUDFLARE_PAGES_URL`: origen HTTPS publicado, sin ruta, por ejemplo
     `https://fuelshift.pages.dev` o el dominio propio.

La guía oficial de [Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/)
y la de [CI con Wrangler](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/)
describen el mismo modelo y las credenciales requeridas.

## Frecuencia y decisión de publicación

`update-ripree.yml` se ejecuta cada 2 horas, en horas impares, y al terminar bien encadena este
workflow, que también vuelve a consultar MITECO. Sumado al cron propio, son como máximo 18
comprobaciones programadas al día (unas 540 al mes). El límite de 500 al mes de Pages Free se refiere
a compilaciones de Cloudflare; aquí se compila en GitHub y se sube con Direct Upload. La
documentación no aclara expresamente si esas subidas cuentan: si Cloudflare avisara del límite,
volver a `17 */4 * * *` en `update-ripree.yml`.

El cron `13 */4 * * *` solicita una comprobación a las 00:13, 04:13, 08:13, 12:13, 16:13 y
20:13 UTC. GitHub Actions no garantiza puntualidad: las ejecuciones programadas pueden retrasarse
y, con carga alta, alguna ejecución en cola puede descartarse. El inicio de cada hora es un periodo
de carga frecuente; el propietario ha autorizado desplazarlo al minuto 13 para reducir ese riesgo.
En repositorios públicos, GitHub desactiva los workflows programados tras 60 días sin actividad;
hay que volver a habilitarlo desde Actions si ocurre. Véase la documentación de GitHub sobre el
evento [`schedule`](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule).

Observación del 13 al 17 de octubre de 2026: se ejecutaron entre 3 y 5 comprobaciones diarias de
las 6 solicitadas, con retrasos de hasta unas 2 h 30 min (por ejemplo, la franja de las 12:00 UTC
empezó entre las 14:44 y las 16:16). Todas terminaron correctamente y todas detectaron cambios de
precios reales, así que publicaron; no hubo fallos de MITECO en ese periodo. Si la antigüedad de los
datos llega a ser un problema, la opción más sencilla y sin coste es mover el cron a un minuto
distinto de cero (por ejemplo, `17 */4 * * *`), lo que requiere aprobar el cambio de frecuencia.

Con más datos (134 ejecuciones del 12 de octubre al 15 de noviembre de 2026), la separación entre
ejecuciones correctas fue de 6,3 h de mediana y 11,6 h como máximo, con un único fallo: el primer
intento manual del 12 de octubre. La vigilancia ([monitoring.md](monitoring.md)) avisa si los datos
publicados superan 14 h.

Cada ejecución recupera y valida primero el manifiesto publicado. La ingesta genera el candidato
con el pipeline habitual y compara los hashes SHA-256 de los archivos provinciales, ordenados por
identificador. Esos archivos contienen el contenido normalizado de las estaciones, incluidos los
precios; el manifiesto mantiene por separado fechas de descarga y métricas de ejecución. Por eso:

- un cambio en una estación o precio activa pruebas, preparación de JSON, build y despliegue;
- un cambio solo en `retrieved_at`, fecha comunicada por la fuente o métricas de ejecución no
  activa una publicación;
- un conjunto idéntico termina correctamente como comprobación sin cambios, antes del build y de
  Wrangler, salvo que una ejecución manual solicite expresamente publicar cambios de código.

La opción manual `force_deploy` permite publicar una nueva versión del código cuando los datos de
las fuentes son idénticos. No evita ninguna protección: debe recuperarse y validarse
la referencia publicada y seleccionarse un conjunto válido por fuente, nuevo o recuperado.
Se ejecutan las mismas pruebas, preparación, build y controles previos a Wrangler. El workflow y la política ejecutada en
Node comprueban de forma independiente que el evento sea `workflow_dispatch`; una ejecución
programada nunca puede forzar la publicación.

El cron regular solicita hasta 186 comprobaciones en un mes de 31 días. Se añaden
hasta 31 entregas diarias RIPREE y una mensual mediante `workflow_run`: 218 antes
de ejecuciones manuales. Una ejecución no siempre construye o despliega. Los
[presupuestos y condiciones de coste cero](ripree-automation.md#condiciones-de-coste-cero)
incluyen almacenamiento compartido y límites de activos; no activar servicios de pago.
Los runners estándar requieren conservar el repositorio público para este modelo.

Con el histórico activado (`HISTORY_ENABLED=true`, véase [price-history.md](price-history.md)), los
controles y el build se ejecutan también con precios idénticos para registrar el día, y se
despliega si el histórico gana o actualiza un día. Cada ejecución sigue desplegando como mucho una
vez; las entregas encadenadas cuentan en el presupuesto anterior. Sin la variable se conserva el histórico ya publicado, sin registrar observaciones nuevas.

## Ejecución manual

El workflow está en `main`, así que el botón **Run workflow** está disponible:

1. Abrir **Actions > Actualización MITECO en Cloudflare Pages > Run workflow**.
2. Seleccionar `main`.
3. Activar `force_deploy` solo para publicar código aunque las fuentes no cambien.
4. Revisar controles, build, límites, recibo y comprobación posterior al despliegue.

La opción antigua `allow_missing_published_manifest` se retira: este es un publicador
de un sitio existente, no un bootstrap sin referencias. Para una instalación nueva
se necesita preparar y validar explícitamente un conjunto inicial completo.

El workflow no responde directamente a `push` ni a `pull_request`. También recibe
`workflow_run` tras entregas correctas de RIPREE o del histórico mensual, originadas
por cron o ejecución manual en `main` y en este repositorio; RIPREE exige su interruptor.
Fusionar código no confirma su publicación: debe terminar una ejecución que despliegue
por cambios de datos, históricos o una solicitud manual de `force_deploy`.

## Protección de los datos publicados

La recuperación, selección independiente y respaldo de conjuntos completos se describen en
[Automatización RIPREE](ripree-automation.md). Incluyen procedencia oficial, esquemas,
hashes, tamaños, generaciones y conservación de las fechas originales. Un fallo de
MITECO no impide publicar recarga si se conserva el último conjunto válido de carburantes,
y viceversa. Sin respaldo íntegro de una fuente ya publicada se bloquea la entrega.

La ingesta de carburantes mantiene sus controles de volumen y calidad. El build debe
conservar estadísticas e históricos y respetar los límites de activos estáticos de Pages.
`force_deploy` no omite ninguna validación ni autoriza fuentes parciales.

Si Pages pierde la copia pública, seguir la [recuperación desde snapshot](ripree-automation.md#si-pages-pierde-los-datos-publicados).
El respaldo tiene tres días de retención; no sustituye a una copia permanente.
El resumen del workflow diferencia despliegue, verificación y respaldo posterior.
