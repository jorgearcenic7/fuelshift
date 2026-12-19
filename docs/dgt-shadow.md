# Recarga DGT DATEX II en sombra

## Objetivo y límites

Evaluar una distribución oficial de MITECO servida por la DGT sin modificar la ingesta
RIPREE, la publicación, la frecuencia, los datos históricos ni el último conjunto válido.
El adaptador procesa el [perfil EnergyInfrastructureTablePublication](https://docs.datex2.eu/levels/mastering/energy/)
del [Punto de Acceso Nacional](https://nap.dgt.es/es/dataset/puntos-de-recarga-electrica-para-vehiculos).
No hace una sustitución de fuentes. La prueba no necesita secretos, Workers ni nuevos
servicios.

El XML se analiza por bloques mediante Expat/ElementTree. Se rechazan DTD y entidades,
exceso de tamaño y complejidad, estructuras malformadas, datos no finitos, fechas sin
zona, IDs duplicados y campos obligatorios inválidos. La ventana se mide sobre
`publicationTime`, no la descarga. El modelo de observación recoge también operador,
dirección, municipio y provincia, código postal original, horarios, accesibilidad,
servicios, métodos de autenticación y potencia, tensión e intensidad declaradas.

El identificador nacional DATEX del punto no se usa como sustituto del ID OCPI. La
comparación con el modelo ChargingSite validado verifica que los puntos y conectores
correspondan uno a uno. Se exige el código registral exacto y, si figura un nombre
con formato OCPI, debe corroborarlo. No asigna por posición ni crea identificadores. DATEX no publica
los IDs locales de conectores RIPREE; en los 12.202 emplazamientos observados la accesibilidad es desconocida. Los horarios
son códigos sin etiqueta en 6.569 casos y texto en 5.633. Hay métodos de autenticación,
que no equivalen a medios de pago. No acredita estado operativo, tarifas, estado
registral ni una fecha por EVSE equivalente a la de RIPREE. No se refrescan campos
heredados como si provinieran de DGT.

## Resultado de la prueba local del 15 de diciembre

- XML de 84.453.787 bytes, fecha de publicación 15/12/2026 10:16:49.570 Madrid:
  12.202 emplazamientos, 36.305 puntos y 43.520 conectores.
- Frente al índice RIPREE de producción: 12.181 IDs en común; 21 solo en DGT y uno solo
  en RIPREE. El ausente es `OSW6QZBBJOJPBKRIJNVH`, Carretera del Agua, Vega de San Mateo.
  El sitio DGT más cercano está a unos 4 km: no se encontró indicio geográfico de que
  simplemente se renombrase. La causa de la ausencia no se conoce.
- Comparación detallada con una muestra verificada por SHA-256 del snapshot publicado:
  2.257 de 2.561 sitios superaron el cruce de identidad y conectores. Los otros 304 no
  superaron el cruce individual de conectores. No extrapolar esta muestra a todo el país.
- No se escribió ni desplegó ninguna generación. No se ha demostrado aptitud para usar DGT como respaldo.

## Repetir en Actions

Abrir la PR «feat(ingesta): incorporar la fuente oficial de recarga de la DGT» desde
`feat/ingesta-datex-dgt`. Para la prueba aislada, abrir la PR en borrador y, desde la cuenta propietaria,
editar su descripción y añadir una línea independiente `FuelShift-Shadow-SHA: <SHA completo>`.
El workflow comprueba el SHA exacto y exige una aprobación nueva desde esa cuenta,
en una rama del propio repositorio y sin permisos de escritura. No hay cron adicional.
El runner descarga el XML completo, contrasta el índice RIPREE con la generación y
SHA-256 del manifiesto e informa la fecha oficial, coberturas y hashes. Distingue
`observation_ok` de `fallback_eligible: false`; la primera exige al menos 8.000
sitios, una ventana de 48 horas y al menos el 95 % de los IDs RIPREE presentes, no
equivalencia. Actions contrasta también los puntos y los conectores con las provincias
publicadas por FuelShift. Los archivos provinciales se comprueban por generación,
recuento y SHA-256; un fichero ausente o de otra generación invalida la observación.

El nuevo desglose cuenta emplazamientos afectados, no conectores, y los motivos
pueden solaparse: enum sin mapeo, valor distinto, sin candidato compatible, varios
candidatos o reutilización del mismo conector. No admite equivalencias relajadas ni
atribuye identidad por descarte. Si la vía local emplea `--sample-baseline`, el
alcance sigue siendo una muestra y no una prueba nacional.

Repetir como máximo una observación al día, en tres días y con fechas oficiales
distintas. Conservar hashes y resultado de cada ejecución.

No promover DGT mientras falte cobertura o compatibilidad de IDs/campos. La puesta en
producción, si posteriormente se aprueba, debe validar en staging y dejar intacto el
último snapshot completo si fallan ambas fuentes.

## Comprobación del límite de publicación

La prueba del consumidor de entrega intenta seleccionar un candidato de recarga
más reciente con procedencia DGT y verifica que se conserva RIPREE byte a byte:
manifiesto, provincias, índice, huella y fecha. Sin una referencia válida,
el candidato se rechaza. Si aparece un nuevo RIPREE oficial y válido, vuelve a
ser seleccionado. No se asignan por posición IDs de conector ni se renombran
datos DGT como RIPREE para superar esta frontera.

## Prototipo de modo reducido para el mismo mapa

`--preview-discovery` prueba una vista de tamaño acotado contra la referencia
RIPREE completa y verificada. No se guarda ni publica el resultado. Se aceptan
solo IDs de emplazamiento que ambas fuentes acreditan en la misma provincia y
ubicación; una ausencia se considera no observada, no retirada. No se emiten
IDs de punto/toma, datos de accesibilidad, horarios, recuentos inferidos o tarifas.
Un grupo de filtro contiene un estándar, modo y potencia de la misma toma DATEX;
desconocido no significa inexistente. Se conserva `publicationTime` de la DGT.

La variante de datos reducidos permite mantener los componentes del mapa,
conservar favoritos y enlaces `c:<id>` y mostrar (por separado) la fecha y la
procedencia. No debe cargar el detalle RIPREE cuando el mapa muestre otra
generación. El planificador eléctrico exige un índice y detalles coherentes con
los IDs de sus preferencias y tarifas, y el lector actual no acredita una fecha
oficial global RIPREE: `retrieved_at` es solo la descarga. La primera integración
deberá deshabilitar temporalmente la planificación eléctrica en modo reducido
sin borrar configuración y rehabilitarla solo al volver a RIPREE válido.

El lector del mapa admite la variante en la misma ruta `recarga/index.json`
solo con activación explícita de la compilación (`NEXT_PUBLIC_ENABLE_DGT_DISCOVERY`,
desactivada por defecto; se habilita en el build E2E). No solicita provincias
RIPREE en ese modo. Muestra fecha de publicación DATEX, aviso y fichas reducidas;
la ausencia temporal conserva el favorito y el enlace. Las firmas agrupadas no
presentan recuentos inferidos. El trabajador de planificación impide iniciar o
confirmar un itinerario con un índice DGT y no escribe las preferencias. En modo
DGT, el mapa revalida el índice al recuperar el foco, como máximo cada cinco
minutos; si falla, mantiene el último conjunto en memoria.

`scripts/charging-fallback.mjs` prueba la selección con archivos locales reales
y sin publicador. Valida el RIPREE con el verificador de entrega, exige que el
respaldo mantenga los IDs de la referencia RIPREE, y conserva los bytes de la
última generación si fallan ambas fuentes. Para volver a RIPREE solo compara
cotas conservadoras derivadas de horas locales de registros, sin convertirlas en
fecha oficial global. Si no puede demostrar actualidad o un avance, no cambia.
Este selector no está conectado a despliegues ni cron de producción.
