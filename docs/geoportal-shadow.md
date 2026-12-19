# Carburantes del Geoportal en sombra

## Reproducir las pruebas locales

El lector XLS y la base de zonas IANA del ensayo están fijados con hashes en
`requirements-geoportal-shadow.lock`. Windows necesita esa base para interpretar
`Europe/Madrid`; no debe sustituirse por UTC ni por un desplazamiento fijo.
Sobre el entorno virtual del proyecto, instalar primero `requirements-dev.lock`
y después el lock específico, igual que hace la CI:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.lock
.\.venv\Scripts\python.exe -m pip install --require-hashes --no-deps --only-binary=:all: -r requirements-geoportal-shadow.lock
.\.venv\Scripts\python.exe -m pytest pipeline/tests/test_geoportal_shadow.py pipeline/tests/test_source_selection.py pipeline/tests/test_geoportal_staging.py pipeline/tests/test_geoportal_continuity.py
```

Estas pruebas usan fixtures y archivos temporales. No invocar la CLI con fuentes
reales para comprobar una modificación del código.

## Evidencias de la fuente

El [catálogo oficial](https://datos.gob.es/es/catalogo/e05068001-instalaciones-de-suministro-de-combustibles-a-vehiculos-con-venta-publica)
y la página pública de descargas describen varias distribuciones. Resultado del
15 de diciembre de 2026:

| Formato                                                                                                                           | Resultado                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [REST XML](https://energia.serviciosmin.gob.es/ServiciosRestCarburantes/PreciosCarburantes/help/operations/PreciosEESSTerrestres) | Documenta el ID IDEESS y la fecha oficial, pero es la misma infraestructura y operación que REST JSON. No se repitió la descarga nacional para probar otro formato. |
| [CSV nacional](https://geoportalgasolineras.es/geoportal/downloadCSVEstacionesDeServicio?idProvincia=)                            | Descargado completo: 12.236 filas con IDs y fecha por estación, pero sin columnas de precios. Cubre también instalaciones no públicas.                              |
| [KML](https://geoportalgasolineras.es/downloadKmlEstacionesDeServicio)                                                            | El fichero del catálogo es un enlace de red a un visor por área, no una descarga nacional estática.                                                                 |
| [SHAPE nacional](https://geoportalgasolineras.es/geoportal/downloadShapeEstacionesDeServicio?idProvincia=)                        | Descargado e inspeccionado: geometría y fecha/hora por instalación; la tabla de atributos no contiene IDEESS ni precios.                                            |
| [XLS horario](https://geoportalgasolineras.es/geoportal/resources/files/preciosEESS_es.xls)                                       | Descargado completo: 11.549 estaciones y fecha oficial 18:00 Madrid. Contiene los 23 combustibles usados por FuelShift, pero no sus IDs.                            |

La auditoría cruza XLS y CSV en coordenadas decimales, margen, provincia, municipio,
código postal, dirección, rótulo y tipo de venta. Solo acepta coincidencias únicas en
ambos sentidos. Trata exclusivamente las diferencias observadas de representación del
exportador; no crea IDs, no permite coordenadas nulas y no escribe datos ni históricos.

Resultado: 11.545 IDs resueltos, incluidos **los seis grupos** de coordenadas y margen
duplicados. Dejó cuatro filas sin asociar: dos rótulos sin identificar, una con
coordenadas nulas y otra que aparece como pública en XLS y restringida en CSV.

## Continuidad con la generación publicada

Se verificaron los hashes, tamaños y recuentos de las 52 provincias del snapshot
MITECO publicado (fecha oficial 09/12/2026 09:54:38, zona no declarada). Frente a
las 11.537 estaciones de referencia, el cruce Geoportal conserva 11.466 IDs. De
estos, 11.462 conservan exactamente las coordenadas, dos presentan cambios de
hasta 0,001 grados y dos mayores (`5560` y `7379`); no se ha acreditado la causa.
Hay 79 IDs asociados solo en el candidato y 71 de la referencia sin cruce: 67 no
están en el CSV, dos siguen con venta pública y dos constan como restringidos.
Una ausencia en el CSV no prueba una baja registral; no sustituir el snapshot por
la mera similitud de los recuentos.

De las cuatro filas sin cruce, las 1388 y 9899 no tienen rótulo identificable,
la 1848 no tiene coordenadas válidas y la 5179 es compatible en identidad con
`6902` salvo por venta pública en el XLS y restringida en el CSV. No se asigna
esa fila. De los 71 IDs previos sin cruce, `12225` y `9114` todavía están como
públicos en el CSV; `6902` y `9560` figuran como restringidos. No se interpreta
ningún caso como una baja confirmada.

El workflow en sombra compara las dos descargas con la publicación completa de
FuelShift, no con una segunda solicitud al Ministerio. También puede repetirse
con `--previous` apuntando a una carpeta local con `manifest.json` y `provinces/`.
Se exige el SHA-256, tamaño, provincia y recuento del manifiesto. El informe
cuenta todas las razones y limita las muestras; las pistas por coordenadas y
margen en filas sin cruce nunca asignan un identificador. No hay generación ni
escritura de histórico. Si la referencia está incompleta o cambia durante la
observación, el workflow falla.

La cifra se refiere a correspondencias CSV/XLS, no a equivalencia con todos los IDs
históricos de MITECO. El informe separa `observation_ok` de `fallback_eligible: false`.
La observación falla ante cabeceras no reconocidas o duplicadas, precios inválidos,
fecha oficial fuera de cuatro horas o ambigua al cambiar de hora, menos de 8.000
filas en cualquiera de los formatos o menos del 99 % de correspondencias. Estos son
umbrales de diagnóstico, no de publicación. Un volumen suficiente no da permiso para
omitir una estación ni copiar un precio anterior con fecha nueva.

Los 23 combustibles tienen columna reconocida y no se detectaron valores no
positivos o malformados entre las celdas que declaran precio. Se excluyeron los cuatro
casos dudosos: no hay publicación parcial ni se reasignan IDs, incluidos los que
figuren como restringidos en cualquiera de los dos ficheros.
Rama `feat/ingesta-geoportal`; commit y PR «feat(ingesta): incorporar el respaldo
oficial de carburantes». Para una ejecución en sombra, abrir la PR en borrador y, desde la cuenta propietaria,
editar su descripción y añadir una línea independiente `FuelShift-Shadow-SHA: <SHA completo>`.
El workflow verifica que sea una aprobación nueva, que el SHA sea el de esa PR y que
la rama proceda del propio repositorio. Repetir como máximo una observación al día,
en tres días y con fechas oficiales nuevas; no repetir un fallo en bucle. Conservar
hashes y resultados. No hay cron, artefactos, despliegues ni secretos nuevos. El
histórico mensual y la cadencia existente quedan aparte. No activar respaldo hasta
verificar estabilidad, continuidad de IDs respecto a producción y tratamiento de discrepancias.

## Primera observación en Actions y política de continuidad

La [ejecución del 15 de diciembre](https://github.com/jorgearcenic7/fuelshift/actions/runs/49609793461)
validó el CSV completo (3.010.410 bytes) y el XLS completo (7.879.168 bytes, fecha
oficial 19:00 Madrid). Asociaciones: 11.547 de 11.550 filas, con tres sin asociar
y 69 IDs anteriores sin cruce (65 no constan en el CSV, dos siguen públicos y dos
figuran restringidos). Los dos desplazamientos de más de 0,001 grados persisten.
Los rótulos incompletos de las candidatas 12225 y 9114 no se sustituyen con el
dato anterior; la ausencia de contradicción visible no acredita su identidad.

Al evaluar el respaldo se distingue la fecha de generación del XLS de
`FechaPvp`/`HoraPvp` del CSV. Estas últimas son observaciones por estación,
no una fecha global de generación del catálogo. La auditoría informa si faltan,
si no son interpretables y si hay valores posteriores al XLS. No equipara por
defecto la zona horaria no declarada de MITECO a la zona que usa la auditoría
del Geoportal. Un intervalo temporal no comparable no permite publicar.

Criterios antes de activar el respaldo:

- Si solo desaparece una fila, se considera no observada: no es una baja ni se
  reusa el identificador. Se contrasta el estado con fuentes oficiales de otra
  edición. Una discrepancia de venta no habilita mostrar la estación como
  pública. Un cambio de coordenadas no autoriza reidentificarla.
- La integración debe validar un candidato completo antes de publicarlo. Si la
  exclusión deja un candidato que no cumple las comprobaciones de continuidad,
  se conserva la generación anterior íntegra, con procedencia y fecha visibles.
  No se mezclan precios anteriores con una fecha nueva. Una ausencia prolongada
  no acredita actividad: la antigüedad debe seguir expuesta y revisarse.
- El flujo programado seguirá intentando primero MITECO. Usará el respaldo solo
  con evidencia suficiente, y volverá a MITECO al obtener datos completos, válidos
  y no anteriores a lo publicado. El histórico no se reconstruirá ni se
  mezclará con observaciones cuyo significado no se haya verificado.

## Conmutación ensayada sin publicación

El selector encapsula el orden principal → respaldo oficial habilitado → último
conjunto verificado. Solo consume candidaturas ya verificadas y no escribe ni
descarga. El respaldo está desactivado por defecto y ningún workflow de
producción invoca este selector. Los tests ejercitan recuperación de la fuente
principal, datos futuros o viejos, misma fecha con otro contenido, datos
sin zona horaria, indisponibilidad total y conservación sin rejuvenecer fechas.

La auditoría de Actions incluye una decisión de sombra simulando la caída de
MITECO, sin hacerle otra petición. Expone por separado transporte y aptitud
del candidato. El CSV/XLS observado sigue bloqueado por los casos sin resolver,
la frescura no acreditada cuando falte evidencia y la validación del productor
sobre un conjunto oficial completo. No se convierte el XLS en una publicación
MITECO ni se interpreta `retrieved_at` como fecha oficial.

## Generación consumible en pruebas aisladas

El adaptador usa el modelo `Station`, los controles de calidad y el generador
transaccional reales. Escribe solamente en una carpeta temporal; comprueba el
JSON Schema 1.0.0 de manifiesto y provincias, los recuentos, hashes e IDs.
Un perfil explícito del verificador Node permite validar el origen Geoportal
en pruebas; el perfil por defecto de entrega solo sigue aceptando MITECO REST.
El precio procede del XLS y el manifiesto cita Geoportal y conserva la fecha
literal del archivo. No añade zona oficial donde no está declarada ni registra
una hora de descarga que no se haya observado.

Los códigos de provincia y municipio solo se reutilizan si una provincia,
municipio y código postal del CSV/XLS tienen una correspondencia geográfica
única en el conjunto previo verificado. Nunca se genera el código desde el
nombre. Una fila sin marca en ambos archivos puede unirse a un IDEESS si se
demuestra además la identidad física exacta en ese mismo ID de la referencia
(coordenadas, dirección, municipio, provincia y postal). No se copia ni
reconstruye la marca. Se mantienen los requisitos de venta pública y unicidad.

Para una generación antigua de MITECO que no declara zona horaria, la prueba
no inventa un instante: solo permite ordenar un candidato cuando su fecha supera
una cota UTC conservadora de 24 horas tras la fecha nominal anterior. Si el
intervalo se solapa, conserva el snapshot. La cota no se guarda como fecha
oficial ni se utiliza para rejuvenecer la generación de referencia.

La prueba de integración lee CSV y XLS binario de prueba y usa el pipeline REST
real con una respuesta de red controlada. Comprueba que un fallo REST provoca
la generación Geoportal, que el perfil normal no la acepta y que un REST
posterior válido recupera la prioridad. La prueba nacional en Actions conserva
los bloqueos por cobertura, filas ambiguas, fechas o desplazamientos; no envía
el snapshot al publicador, incluso cuando la simulación lo elija.

## Ensayo de continuidad con filas en cuarentena

El informe experimental `isolated_partition_preview` prueba por separado si la
falta de unas pocas filas permite **generar**, no publicar, un candidato. Solo
contiene precios del XLS con identidad y venta pública acreditadas. Las filas
ambiguas y los cambios grandes de ubicación quedan fuera; los IDEESS ausentes
se registran como no observados, no como bajas. No se asignan las filas excluidas
a un IDEESS dudoso ni se recuperan precios del snapshot anterior para rellenarlas.
El generador incorpora al manifiesto los recuentos reales de rechazo.

Los límites iniciales del ensayo son 1 % de filas XLS excluidas y 1 % de IDs del
último snapshot MITECO verificado no observados. Además, exige conservar todas
las provincias y al menos el 95 % de los IDs de referencia de cada una. Las altas
no compensan ausencias. Siguen siendo obligatorios los controles de fecha,
validez, formato y códigos geográficos. Estos límites se revisarán con la
observación nacional, no se ajustan automáticamente para que un conjunto pase.

El resultado se borra al salir del directorio temporal y no modifica la decisión
estricta del selector. Antes de habilitar una publicación hay que llevar la
condición «no observado» al consumidor (incluidos enlaces y favoritos) y mantener
una referencia MITECO independiente para no olvidar ausencias de un día al
siguiente. El histórico no consume esta vista.

Cuando el ensayo nacional genera el candidato, verifica además esos mismos bytes
con el perfil Node aislado y con el preparador real del mapa. El informe indica
el SHA-256 del manifiesto, el total de provincias y estaciones, y si la copia
es idéntica. No se repite ninguna descarga ni se expone el resultado en `public/`.
Una observación verde sin generación no equivale a superar estos controles.

### Discrepancias geográficas

El informe incluye todas las filas conciliadas cuyo código geográfico no pudo
acreditarse, con número de fila XLS, IDEESS, provincia, municipio y código postal
del XLS y evidencia del conjunto MITECO verificado. Un código postal de formato
incorrecto o con prefijo incompatible no se confunde con un código válido no
observado en ese municipio. Un municipio distinto del anterior requiere
comprobación: no se considera un alias ni un traslado por defecto. Un IDEESS
ausente de la referencia no acredita por sí solo una nueva apertura.

Las discrepancias no resueltas se suman a la cuarentena y a los denominadores
existentes. Cuando el IDEESS estaba en la referencia cuenta también para
los límites nacional y provincial de continuidad. La selección estricta
conserva sus bloqueos; solo el ensayo aislado admite esa cuarentena.

El [catálogo oficial del INE](https://www.ine.es/dyngs/INEbase/es/operacion.htm?c=Estadistica_C&cid=1254736177031&idp=1254734710990)
es útil para contrastar nombres oficiales y códigos de provincia, pero no
contiene una tabla de conversión a `IDMunicipio` de MITECO ni acredita códigos
postales. Por ejemplo, Madrid y Alcalá de Henares son 28079 y 28005 en el
[GeoServer del INE](https://www.ine.es/geoserver/ogc/features/v1/collections/WMS_INE_SECCIONES_G01%3ASecciones_Censo_Poblacion_Viviendas_2001/items?f=text%2Fhtml&limit=50&startIndex=5800)
y en la [metodología de Indicadores Urbanos](https://www.ine.es/metodologia/iu/metodologia_IU.pdf),
respectivamente, mientras que el [ejemplo del contrato FuelShift](../contracts/examples/miteco/provinces/28.json)
usa 4280 y 4285. La auditoría no sustituye un identificador MITECO por uno del
INE ni añade otra descarga al workflow. Para usar el catálogo como evidencia
adicional se necesitaría una correspondencia oficial verificable y, donde
corresponda, una fuente oficial que vincule el código postal con el municipio.
