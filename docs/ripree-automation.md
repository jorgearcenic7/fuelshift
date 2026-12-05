# Automatización de RIPREE y publicación conjunta

RIPREE **ya funciona en producción**, con 12.178 emplazamientos según el estado
confirmado por el propietario al aprobar la ADR 0011 (5 de diciembre de 2026).
No se ha realizado una comprobación remota durante esta actualización documental.
`RIPREE_ENABLED` conserva el control operativo; REVE sigue desactivado y estos
workflows no reciben su clave. No cambia el Worker de rutas. La futura
[migración de contrato](planificador-electrico-plan.md) debe conservar esta entrega
y sus respaldos mientras prepara lectores compatibles antes del productor 1.2.0.

## Flujo y responsabilidades

1. `update-ripree.yml` se programa a las **05:17 UTC** y admite ejecución manual
   desde `main`. Con el interruptor cerrado omite el job completo.
2. Recupera el conjunto anterior completo para las comprobaciones de caída de
   volumen. La CLI existente descarga RIPREE y publica una generación candidata;
   no descarga REVE. Se valida antes de entregar `ripree-dataset`.
3. `deploy-cloudflare.yml` sigue siendo el **único publicador**. Conserva su cron
   cada cuatro horas y recibe `workflow_run` de RIPREE y del histórico mensual.
   Recupera cada fuente, ingiere carburantes y selecciona cada conjunto por separado.
4. Construye una única exportación, conserva históricos, escribe
   `/data/publication.json` y despliega con el mecanismo ya autorizado.
5. Comprueba el recibo y todos los archivos publicados, con tres intentos separados
   por diez segundos. Solo tras una verificación satisfactoria puede entregar un
   `energy-snapshot` diario con todos los JSON de `out/data/`.

El recibo identifica ejecución, commit, fecha de publicación, fechas originales,
generaciones, estado por fuente y hash/tamaño de cada archivo. No contiene secretos.
La fecha de publicación no sustituye a la de descarga.

## Recuperación y fallos independientes

- La referencia persistente es la última publicación completa en Pages. Se
  descargan manifiesto, índice cuando corresponda y todas las provincias; no basta
  con guardar el manifiesto. El recibo y la relectura final detectan cambios concurrentes.
- Se reutiliza `scripts/charging-dataset.mjs`: esquemas 1.1.0, coherencia entre
  índice y detalle, hashes, tamaños, identificadores y generaciones. La entrega
  añade procedencia oficial, licencia, REVE ausente y reconstrucción de generación
  sobre los números y la serialización del productor Python.
- Carburantes se comprueban contra sus esquemas 1.0.0, provincias, identificadores,
  recuentos, hashes, tamaños y procedencia MITECO.
- Ante un fallo de la copia pública, puede recuperarse el último snapshot
  confiable y completo de hasta 72 horas. Se validan todos sus archivos antes de usarlo.
- Una candidata caducada (RIPREE: 48 horas; carburantes: 24), futura, anterior a
  la publicada o corrupta no sustituye al último válido. Un respaldo antiguo puede
  seguir publicado, con su fecha original y alerta de antigüedad.
- Si falla solo MITECO, recarga puede avanzar; si falla solo RIPREE, avanzan los
  carburantes. Sin una copia íntegra de una fuente ya publicada se bloquea el
  despliegue completo, evitando eliminarla o mezclar provincias.
- Un 404 de RIPREE antes de su primera publicación representa ausencia. Después
  de aparecer en el recibo, ese 404 es un fallo y exige recuperación.
- Apagar `RIPREE_ENABLED` detiene la ingesta y aceptación de candidatas, pero
  conserva la recarga ya publicada. Los datos idénticos no rejuvenecen fechas.

Las estadísticas se generan con los carburantes elegidos. El histórico diario se
recupera y conserva incluso con `HISTORY_ENABLED` apagado; una recuperación parcial
no autoriza una publicación vacía. Se mantiene el guardado existente en
`data/historico`. El histórico mensual conserva su recuperación y validación
existentes; un fallo temporal puede usar el snapshot completo sin retroceder frente
a la base versionada y a los hashes/tamaños mensuales del recibo público si está disponible.
Un respaldo que contradiga ese recibo se rechaza, aunque supere la base versionada.
Los fallos sin respaldo bloquean la publicación.

## Seguridad, concurrencia y almacenamiento

- Solo ejecuciones de `main`, del mismo repositorio público, concluidas con éxito
  y originadas en `schedule` o `workflow_dispatch` pueden entregar RIPREE. El
  consumidor comprueba nombre/ruta de workflow, repositorio, rama, evento y conclusión;
  fija el checkout al SHA del contexto de `main`, nunca al SHA recibido del productor,
  y no ejecuta código de un artefacto recibido. El recibo identifica esa revisión,
  incluso si `main` avanza mientras la ejecución espera su turno.
- `cloudflare-pages-production` serializa el publicador y su guardado histórico;
  `ripree-ingestion` serializa la ingesta. Ninguno cancela una ejecución en curso.
  La selección vuelve a comparar fechas para impedir una entrega antigua tardía.
- La ingesta solo tiene `contents: read` y `actions: read`; no tiene credenciales
  de Cloudflare. Se conservan los permisos especiales del guardado histórico y de
  la vigilancia, sin ampliarlos. Checkout sin credenciales persistentes y acciones
  fijadas por SHA.
- Sustitución mediante staging y renombrado, rechazando enlaces, junctions y rutas
  exteriores. La descarga no escribe en el conjunto seleccionado antes de validarse.
- Nuevos artefactos: **tres días**, compresión 9, como máximo uno de cada tipo por
  día UTC: `ripree-dataset` (32 MiB sin comprimir), `energy-snapshot` (64 MiB).
  No se conserva el CSV original. Una nueva entrega consulta todos los artefactos
  vigentes del repositorio y se bloquea si supera **300 MB** con la reserva nueva.
  Las dos subidas concurrentes pueden añadir una reserva simultánea de hasta
  32 MiB sobre ese presupuesto; sigue existiendo margen respecto a 500 MB.
- Los artefactos mensuales de 90 días y la entrega diaria de un día son mecanismos
  anteriores: no se cambia su retención. Sí cuentan en el presupuesto consultado.
  No se borran artefactos ajenos automáticamente ni se elevan límites de pago.
- Se avisa al alcanzar 240 MB contando la nueva reserva, antes del bloqueo de
  300 MB. Una entrega omitida por existir otra del mismo día UTC deja un aviso;
  el propietario revisa su antigüedad y los logs, sin elevar presupuesto ni retención.
- `GH_TOKEN` solo se expone a los pasos que consultan GitHub o descargan artefactos.
  Las ingestas oficiales, el build y la verificación pública no lo reciben.
- Los fallos originales de MITECO y entrega mensual (`outcome`, incluso con
  `continue-on-error`) hacen fallar el job **al final**, permitiendo antes publicar
  cambios válidos de la otra fuente. El resumen separa despliegue, verificación y
  respaldo: un fallo de almacenamiento posterior no implica que Pages no se publicase.
  Un snapshot de un workflow fallido solo es aceptable si el contexto sigue siendo
  confiable y la API de jobs acredita el guard, despliegue, verificación y entrega
  satisfactorios del publicador. Sin esa evidencia se rechaza; el productor RIPREE
  sigue exigiendo conclusión global satisfactoria.

## Condiciones de coste cero

Contrastadas el **4 de diciembre de 2026** en documentación oficial:

- [GitHub Actions](https://docs.github.com/en/actions/concepts/billing-and-usage):
  runners estándar gratuitos en repositorios públicos. Estos jobs usan `ubuntu-latest`;
  el guard rechaza repositorios privados.
- [Almacenamiento de Actions](https://docs.github.com/en/billing/concepts/product-billing/github-actions):
  GitHub Free incluye 500 MB de artefactos compartidos con Packages; cachés tienen
  una asignación separada de 10 GB por repositorio. La retención no es una copia permanente.
- [Cloudflare Pages Free](https://developers.cloudflare.com/pages/platform/limits/):
  500 builds/mes, 20.000 archivos y 25 MiB por archivo; se mantiene la comprobación
  de archivos estáticos y no se añaden Functions, almacenamiento ni servicios de pago.
  Presupuesto conservador: hasta 186 ejecuciones regulares del publicador más
  31 entregas RIPREE y una mensual en un mes de 31 días; 218 antes de manuales.
  Una ejecución no siempre construye o despliega.

No se han consultado facturación, variables ni paneles privados de las cuentas.
Antes de activar, el propietario debe confirmar Pages Free, revisar almacenamiento
**de la cuenta**, incluidos otros repositorios/Packages, y mantener un presupuesto
de gasto cero con bloqueo de sobreconsumo. El guard del repositorio no puede
garantizar el consumo de otras aplicaciones ni modificar la facturación de la cuenta.
No activar si esos requisitos no se cumplen; no contratar un plan para evitar un límite.

## Activación y recuperación operativa

Los pasos de activación siguientes se aplican a nuevas instalaciones o
reactivaciones autorizadas; no indican que RIPREE siga pendiente de activarse.

1. Revisar y fusionar la PR mediante el propietario. Confirmar configuración del
   publicador y del entorno `production`, alertas y requisitos de coste anteriores.
2. **Solo con autorización**, el propietario establece `RIPREE_ENABLED=true`.
   No establecer `FUELSHIFT_REVE_ENABLED` ni añadir `REVE_API_KEY`.
3. Ejecutar manualmente `update-ripree.yml` desde `main`, o esperar al cron. Revisar
   validación, artefacto y ejecución encadenada del publicador. Comprobar el recibo,
   fechas de ambas fuentes y verificación posterior; no basta un upload satisfactorio.
4. Ante fallos, consultar primero la [vigilancia](monitoring.md) y el resumen del
   workflow. La vigilancia comprueba recibo, índice y una provincia de recarga,
   alerta con más de 72 horas y revisa fallos consecutivos de RIPREE cuando está habilitado.
   Si se apaga voluntariamente, conserva los datos y omite antigüedad y fallback de
   RIPREE; sigue alertando por ausencia de una fuente publicada, corrupción o mezcla.
   Sus incidencias se actualizan/cerran por el mecanismo existente. Configurar también
   las notificaciones personales de fallos de Actions.
5. Un artefacto corrupto o caducado no se fuerza: se busca otro confiable o se usa
   la copia pública íntegra. Si ninguno existe, conservar producción y restaurar
   un conjunto verificado antes de reintentar. No reconstruirlo mezclando fuentes parciales.
6. Si falla la comprobación posterior, el despliegue puede estar ya publicado.
   No se ejecuta rollback automático: el propietario inspecciona el recibo y puede
   restaurar una publicación anterior en Pages. Una repetición manual del publicador
   con `force_deploy` vuelve a comprobar toda la entrega.

## Pruebas sin servicios reales

`scripts/energy-delivery.test.mjs` utiliza ejemplos sintéticos y `fetch` simulado;
la red global está bloqueada. Cubre éxito, fallos independientes, conservación de
fechas, corrupción, caducidad, cambios concurrentes, procedencia, REVE rechazado,
presupuestos, recibos y protección de workflows. Complementa las pruebas existentes
del preparador, histórico, monitorización y pipeline. No ejecutar las CLI de
ingesta ni el publicador para validar esta PR localmente.

## Si Pages pierde los datos publicados

El propietario inspecciona el último recibo accesible y la última ejecución que
comprobó la publicación, antes de reintentar el publicador. Este recupera el
`energy-snapshot` de una ejecución confiable, de hasta 72 horas, con todos los
archivos, hashes y fechas originales; incluye ambas fuentes y los dos históricos.
Un 404 sin recibo no elimina la recarga que figure en ese snapshot. Con un recibo
accesible se rechazan retrocesos o contradicciones. La recuperación no rejuvenece
la descarga ni incorpora provincias sueltas.

Un snapshot con `recarga:null` acredita ausencia solo en aquella publicación,
no que RIPREE nunca se haya publicado después. Para continuar sin recarga se
exige también un recibo público legible que declare su ausencia, sin archivos
eléctricos en ninguno de los recibos ni evidencia local de recarga. Una lectura
pública que haya mostrado recarga sigue siendo evidencia aunque la siguiente
petición falle. Un conjunto local parcial también impide asumir ausencia.
Un manifiesto de recarga que contradiga los recibos bloquea la recuperación:
un error de integridad no se trata como una simple indisponibilidad de Pages.

Si Pages no responde y solo queda un snapshot sin recarga, se bloquea la entrega
con un error explicativo para conservar la producción anterior, incluso si en
realidad RIPREE nunca se publicó: los mecanismos disponibles no permiten
demostrarlo durante esa caída. El propietario debe restablecer el acceso al
recibo y contrastarlo con la última publicación y los registros de Actions antes
de reintentar. Si hubo recarga publicada posteriormente, debe restaurar aquella
publicación en Pages o recuperar un snapshot completo que contenga su conjunto
válido; no debe forzar el respaldo vacío ni borrar evidencias locales para
sortear el bloqueo. Un snapshot completo con recarga conserva su recuperación
habitual y sus comprobaciones de integridad y antigüedad.

Si Pages perdió también el recibo, se avisa de que el mensual solo puede
contrastarse con la base versionada: el snapshot puede ser anterior a una
publicación más reciente sin respaldo. El propietario debe contrastar los logs
con el recibo del artefacto. La retención de tres días no garantiza recuperación
permanente: si ya expiró o ningún snapshot es íntegro, el workflow se bloquea.
El propietario debe restaurar una publicación anterior conservada en Pages o
preparar y validar fuera de la automatización una copia completa acreditada,
antes de autorizar un nuevo intento. No se permite continuar con referencias
vacías ni se añaden almacenes o servicios.

## Medición de las pruebas

`npm run test:coverage:scripts` ejecuta las suites de `scripts/` y mide todos sus
módulos en un informe separado (`coverage/scripts/coverage-summary.json`).
Ejecutarlo después de `npm run test:coverage`, de forma secuencial: la limpieza
del directorio general de cobertura puede eliminar el informe específico.
Los procesos hijos no quedan instrumentados por V8; la entrada de
`energy-delivery.mjs` también se invoca en el proceso mediante inyección de
`fetch`, ejecución de descargas y espera. Las fixtures son sintéticas y no se
consulta GitHub, Pages, MITECO ni RIPREE reales. El informe de correcciones
registra los porcentajes y caminos críticos realmente ejecutados.
