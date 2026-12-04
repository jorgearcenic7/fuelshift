# 0010. Mapa energético unificado: índice nacional de recarga y detalle bajo demanda

Estado: **Propuesta** (3 de diciembre de 2026). Desarrolla la fase de interfaz que dejó abierta
la [ADR 0009](0009-datos-de-recarga-electrica.md), que sigue en estado «Propuesta» y no se
reescribe. No activa REVE, no añade el workflow de publicación de `recarga/` (irá en una PR
aparte) ni toca el motor de rutas ni sus cuotas.

## Contexto

- El conjunto RIPREE completo, descargado el 3 de diciembre de 2026, ocupa 20,6 MB sin
  comprimir: 12 177 emplazamientos, 36 198 EVSE y 43 409 conectores en 51 provincias. Con las
  ~11 500 gasolineras de MITECO, el mapa reúne unas 23 700 instalaciones.
- Descargarlo entero al abrir el mapa sería inasumible en móvil. La ficha necesita, en cambio,
  horario, EVSE y conectores de un solo emplazamiento.
- El mapa ya usaba una instancia de MapLibre con una fuente GeoJSON agrupada (clustering
  nativo) para las gasolineras.
- La web es estática (ADR 0001) y una publicación sustituye todos los archivos a la vez, pero
  un navegador puede tener el índice de una publicación y pedir el detalle de la siguiente.

## Decisión

### Datos y contrato (charging-\* 1.1.0)

- El pipeline escribe, en la misma publicación transaccional que manifiesto y provincias, un
  **índice nacional** `recarga/index.json` (contrato `charging-index`):
  - un registro posicional por emplazamiento: identificador, provincia, coordenadas (5
    decimales), nombre, operador, municipio, dirección, número de EVSE y grupos de conectores;
  - los grupos de conectores reúnen los del mismo estándar, corriente, potencia declarada y
    coherencia de esa potencia, con su recuento. Así un filtro exige las condiciones **en un
    mismo conector**;
  - operadores, municipios, estándares y tipos de corriente van en diccionarios.
- Una **generación** (20 caracteres de SHA-256 del contenido de todas las provincias) figura en
  manifiesto, índice y cada archivo provincial. La publicación se rechaza si no coinciden.
- El índice debe situar cada emplazamiento en la provincia cuyo archivo tiene su detalle y
  declarar las mismas provincias que el manifiesto.
- **Potencias incoherentes**: cada conector provincial lleva `power_inconsistent` y cada grupo
  del índice un quinto elemento (0 o 1). La regla vive solo en el pipeline
  (`Connector.power_inconsistent`): en DC, potencia declarada mayor que 1,1 × tensión ×
  intensidad declaradas. En AC no se comprueba, porque la fuente mezcla tensión de fase y de
  línea, ni sin tensión o intensidad. `max_power_kw` conserva siempre el valor oficial.
- `scripts/charging-dataset.mjs` valida un conjunto antes de sustituir el último válido y lo
  reutilizará la publicación automática. Comprueba:
  - los tres documentos contra los esquemas de `contracts/schemas/`, con Ajv, sin duplicar
    validadores;
  - tamaños, hashes, recuentos y una sola generación;
  - que cada fila del índice coincida con su detalle provincial: provincia, coordenadas,
    textos, número de EVSE y grupos de conectores con su señal.

  Además rechaza enlaces simbólicos y junctions de Windows en el origen, el destino y sus
  carpetas intermedias, y lo vuelve a comprobar antes de cada renombrado o borrado.
  `scripts/prepare-charging-data.mjs` (`npm run data:prepare-charging`) lo usa para copiar el
  conjunto a `public/data/recarga/` de golpe y solo sustituye una carpeta `recarga`. Es la
  preparación local; la publicación automática queda para otra PR.

### Interfaz

- **Una única instancia y una única fuente** GeoJSON con `clusterProperties` que suman
  gasolineras y cargadores por clúster. Los clústeres mixtos muestran el total y una insignia
  con los cargadores; los formados solo por cargadores son violetas.
- Los cargadores se distinguen por **forma, icono y color**: cuadrado redondeado con un rayo,
  en tres tonos de violeta según la potencia máxima (hasta 49 kW, 50–149 kW, 150 kW o más).
  El verde-amarillo-rojo sigue reservado al precio de los carburantes.
- **Gasolineras y cargadores visibles por defecto**. Cada tipo se puede ocultar y sus filtros
  propios (combustible, marca y precio; operador, conector, corriente y potencia) nunca ocultan
  el otro. La búsqueda es común y local; la geocodificación solo se pide con Intro o «Buscar»,
  a través del Worker de rutas existente y de su presupuesto de autocompletado.
- **Detalle bajo demanda**: al abrir una ficha se descarga solo su archivo provincial. Caché
  de cuatro provincias como máximo (la menos usada sale primero), peticiones simultáneas
  compartidas y cancelación cuando ya nadie espera el resultado.
- **Coherencia**: si el detalle es de otra generación, se recarga el índice sin la copia del
  navegador una sola vez y se vuelve a pedir; si sigue sin coincidir, se pide recargar la
  página. Nunca se mezclan dos publicaciones en una ficha.
- **Estados independientes**: índice de recarga cargando, listo, no publicado (404) o con
  error, sin afectar a los carburantes. Hasta que exista el workflow, producción mostrará
  «Puntos de recarga: datos aún no publicados».
- **Sin fusiones**: dos instalaciones en el mismo punto (510 emplazamientos de RIPREE repiten
  las coordenadas de otro; 545 con los 5 decimales del índice) se ofrecen en una lista al
  pulsar; nunca se unen por proximidad, nombre o marca.
- **Sin datos inventados**: la ficha muestra «Precio: no informado» y «Disponibilidad: no
  informada», con su motivo (RIPREE no los publica y REVE está desactivado).
- **Potencias incoherentes de la fuente**: 616 conectores DC (396 emplazamientos) declaran
  más de un 10 % por encima de tensión × intensidad; el peor, 1000 kW con 1000 V y 200 A.
  - **Se muestra el valor oficial como «potencia declarada», con aviso**: texto «declarada» y
    explicación en la fila de la lista, punto ámbar en el marcador, tooltip («1000 kW
    declarados, incoherentes con su tensión e intensidad»), cabecera de la ficha («máximo
    declarado» y aviso) y cada conector afectado. Nunca se sustituye por una potencia
    calculada.
  - **No cuenta para lo que afirma FuelShift**: el filtro de potencia mínima y la ordenación
    por potencia solo usan conectores coherentes. Un emplazamiento no aparece en «150 kW o
    más» ni encabeza la lista por una cifra dudosa. Estándar y corriente sí cuentan, porque
    el conector existe.
  - El color del marcador sigue la potencia máxima declarada; el punto ámbar indica que es
    dudosa.
- **Rendimiento**: la selección va en `feature-state` (no reconstruye ni reenvía el GeoJSON);
  las entidades se reutilizan por tipo y los cambios de filtro se envían al Worker de MapLibre
  como diferencias (`updateData`) cuando afectan a menos de la mitad de los puntos.

## Resultados medidos

Equipo: AMD Ryzen 5 5600H (6 núcleos), 15,3 GB de RAM, Windows 11. Chromium 1248 de
Playwright con la GPU integrada AMD Radeon (ANGLE, Direct3D 11) y, por comparación, con WebGL
por software (SwiftShader), que es lo que usan las demás pruebas. Reproducible con
`RENDIMIENTO=1 [RENDIMIENTO_GPU=1] npx playwright test e2e/rendimiento.spec.ts --project=chromium-escritorio`.

| Objetivo                                | Resultado (GPU)                       | Resultado (software) |
| --------------------------------------- | ------------------------------------- | -------------------- |
| Índice < 1 MiB comprimido               | 502 KiB gzip, 389 KiB Brotli          | igual                |
| Ninguna provincia antes de una ficha    | 0 (una al abrir la primera ficha)     | igual                |
| Filtros de recarga, p95 < 200 ms        | **189–195 ms**                        | 524–584 ms           |
| Ocultar o mostrar un tipo, p95 < 200 ms | **257–277 ms (no se cumple)**         | 733–741 ms           |
| Navegación, mediana ≥ 30 FPS            | 60 FPS                                | 34–36 FPS            |
| Abrir una ficha (detalle provincial)    | 311–314 ms                            | 649–1290 ms          |
| Memoria acotada                         | 82–125 MB de montón JS tras una ficha | 87–179 MB            |

Software: SwiftShader, sin GPU, con el mismo equipo. Los rangos reúnen las ejecuciones previas
y la del código final (4 de diciembre de 2026, tras la revisión independiente); la memoria
varía sobre todo con el momento de la recolección de basura. Las pruebas no comparan píxeles; las
cifras salen de 30 muestras por ejecución (15 cambios de filtro o de tipo, dos vueltas) y varían
algunas decenas de milisegundos entre ejecuciones.

Con la señal de potencia incoherente, el índice pasa de 1 592 334 a 1 631 874 B sin comprimir,
de 511 648 a 513 711 B con gzip (+2,0 KiB) y de 397 340 a 398 105 B con Brotli, medidos con la
misma herramienta (zlib de Node, nivel por defecto, en `e2e/rendimiento.spec.ts`).

**Medición tras el segundo ciclo de correcciones (4 de diciembre de 2026, 19:10–19:20).** El
portátil funcionaba con batería (29 %, descargando) y el plan de energía «Equilibrado», que
limita la CPU. En esas condiciones:

| Medida                         | GPU        | Software |
| ------------------------------ | ---------- | -------- |
| Filtros de recarga, p95        | 374–444 ms | 939 ms   |
| Ocultar o mostrar un tipo, p95 | 541–624 ms | 1177 ms  |
| Navegación, mediana            | 60 FPS     | 24 FPS   |
| Abrir una ficha                | 578–620 ms | 1143 ms  |

Una comparación A/B en esas mismas condiciones, con y sin la nueva capa de aviso del marcador,
dio los mismos tiempos (filtros p95 392–444 ms y cambio de tipo 542–548 ms sin la capa): el
aumento se debe a la alimentación, no al código. En las mediciones de la tabla principal no se
registró la alimentación. Antes de fusionar conviene repetirlas con el equipo enchufado.

El propietario acepta provisionalmente los 257–277 ms de ocultar o mostrar un tipo con GPU;
no se persiguen más optimizaciones del agrupamiento.

El tiempo de un filtro se mide desde el cambio hasta que la fuente común tiene los datos
nuevos; React actualiza listas y contadores en 9–20 ms. Ocultar un tipo añade o quita unos
12 000 puntos y obliga a reagrupar todo en el Worker: con la API pública de MapLibre no hay
forma de filtrar la fuente sin reenviar los datos.

## Alternativas descartadas

- **Descargar todas las provincias al abrir:** 20,6 MB; incumple el objetivo de tamaño.
- **Teselas vectoriales (PMTiles) propias:** exigen generar y alojar teselas, con otra
  herramienta en el pipeline; el índice de 0,5 MB basta para el volumen nacional actual.
- **Dos fuentes separadas:** los clústeres no podrían contar ambos tipos ni evitar que unos
  tapen a otros; además duplicaría capas y eventos.
- **Marcadores HTML:** miles de nodos DOM; inviables en móvil.
- **Reordenar o deduplicar instalaciones cercanas:** ocultaría instalaciones reales
  (ADR 0009, alternativas descartadas).

## Consecuencias

- 0 €/mes: archivos estáticos en Cloudflare Pages y el Worker existente solo para geocodificar
  con Intro, dentro de su presupuesto.
- Contrato de recarga 1.1.0 (`generation` en manifiesto y provincias, índice nuevo). Nada lo
  consumía aún en producción.
- Hasta la PR del workflow, `recarga/` solo existe en local; la interfaz lo indica.
- **Planificador eléctrico futuro**: una potencia marcada como incoherente no puede usarse
  como velocidad de carga ni para elegir paradas. Deberá tratarse como desconocida y limitarse
  a los conectores coherentes, a la potencia que admita el vehículo y, si se activa, al dato de
  REVE. Si algún día se estima una potencia, se presentará como estimación con su origen,
  nunca como el dato oficial.

## Revisar si

- Se aprueba el workflow de publicación de `recarga/` o la activación de REVE (tarifas y estado
  cambiarían la ficha y el índice).
- El índice supera 1 MiB comprimido o el volumen crece de forma notable: valorar teselas.
- MapLibre ofrece un filtro de fuente agrupada sin reenviar datos: resolvería el p95 de los
  cambios de tipo.
- Usuarios en dispositivos modestos notan lentitud al filtrar.
