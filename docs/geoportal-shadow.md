# Carburantes del Geoportal en sombra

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
