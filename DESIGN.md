# Sistema de diseño de FuelShift

Referencia compartida de la interfaz. Describe lo que ya está en
[`src/app/globals.css`](src/app/globals.css) y en los componentes; si cambia el código, se
actualiza aquí. No es una guía de marketing: FuelShift es una aplicación de mapa y el mapa
manda.

## Principios

1. **El mapa es el protagonista.** Los paneles flotan sobre él, ocupan una sola columna en
   escritorio o una hoja inferior en móvil y nunca lo tapan entero. Al calcular, el buscador
   se recoge a una línea.
2. **Datos antes que decoración.** Sin degradados, sin ilustraciones, sin tarjetas dentro de
   tarjetas. La jerarquía se consigue con peso tipográfico, tamaño y espacio.
3. **Honestidad visual.** Lo estimado nunca parece confirmado: los estados «Estimado»,
   «Confirmado», «Pendiente de confirmar» e «Inviable» tienen texto, no solo color.
   Cada cifra indica su origen (MITECO, servicio de rutas o cálculo de FuelShift).
4. **Nativo en el móvil.** Hoja de tres posiciones (`peek`, `half`, `full`) también operable
   con teclado, objetivos táctiles de 44 px, sin zoom del navegador al enfocar campos y
   respeto de las áreas seguras.
5. **Movimiento útil y breve.** 160–320 ms con `--ease-out`, solo en `transform`, `opacity`
   y colores. Con `prefers-reduced-motion`, sin transiciones ni vuelos de cámara.

## Tokens

| Token                                                   | Valor                                      | Uso                                    |
| ------------------------------------------------------- | ------------------------------------------ | -------------------------------------- |
| `--accent` / `--accent-strong` / `--accent-soft`        | `#1f62b0` / `#174d8c` / `#e8f0fa`          | Acción principal, selección, recorrido |
| `--navy`                                                | `#14406f`                                  | Marca, grupos de estaciones grandes    |
| `--night` / `--night-muted`                             | `#0b1f3a` / `#9fb3c8`                      | Barra superior y pantalla de carga     |
| `--brand-green`                                         | `#22c55e`                                  | Punto del logo y de la sección activa  |
| `--ink` / `--ink-2` / `--muted`                         | `#0f1d2e` / `#2e4157` / `#55687d`          | Texto principal, secundario y auxiliar |
| `--canvas` / `--surface` / `--mist` / `--line`          | `#fbfcfd` / `#fff` / `#eef2f6` / `#e4e9ef` | Fondos, superficies, rellenos y bordes |
| `--positive` / `--positive-strong` / `--positive-soft`  | `#0c7a54` / `#0a6145` / `#e3f3ea`          | Ahorro, «Confirmado»                   |
| `--dear` / `--amber`                                    | `#b8322a` / `#e3a21a`                      | Precio alto, avisos                    |
| Violetas de recarga (`energy-layers.ts`, `globals.css`) | `#7b5cc4` / `#5a37a6` / `#3b1d7d`          | Cargadores por potencia; solo recarga  |
| `--ease-out`                                            | `cubic-bezier(0.23, 1, 0.32, 1)`           | Todas las transiciones                 |

- **Tipografía:** Overpass (variable) con cifras tabulares (`.num`) en precios, tiempos y
  distancias. Títulos de 800, cuerpo de 400–600; nunca por debajo de 11 px.
- **Radios:** 12 px en controles, 14–18 px en tarjetas y paneles, 9999 px en chips.
- **Sombras:** contorno de 1 px a 7 % más una sombra difusa desplazada; nunca brillos de color.
- **Modos de accesibilidad:** con `prefers-contrast: more` los paneles pasan a blanco con
  contorno de tinta; con `prefers-reduced-transparency`, sin desenfoque.

## Marca y navegación

Rediseño con formato de aplicación: [ADR 0017](docs/decisions/0017-rediseno-formato-app.md).

- **Logotipo** (`brand/`, fuente única): sobre claro, «Fuel» en `#0B1F3A` y «Shift» en
  `#15A04A`; sobre oscuro, «Fuel» en blanco y «Shift» en `#34D399`, el verde del punto de
  esa versión. El icono no cambia.
- **El verde de la marca no significa «barato».** Solo va en el logotipo y en el punto de
  la sección activa; el precio barato usa `--positive` y siempre lleva la cifra.
- **Barra superior** azul noche (`--night`) con el logotipo oscuro. Secciones en
  `--night-muted` (7,6:1) y la activa en blanco con el punto verde debajo. «Sugerencias»
  es una píldora translúcida a la derecha.
- **Barra inferior móvil** blanca: la pestaña activa lleva una píldora `--accent-soft`
  tras el icono y el punto verde.
- **Pantalla de carga** sobre `--night`, con el icono contorneado como en
  `fuelshift-logo-dark.svg`; `theme-color` es `#0b1f3a`.

## Componentes del mapa

- **Panel flotante** (desde 48 rem): tarjeta de `--panel-w` (21,5 / 25 / 27,5 rem) a
  0,75 rem de los bordes, radio de 20 px y sombra difusa; el mapa ocupa toda el área.
  La cámara usa ese ancho como margen izquierdo (`leftInset` en `StationMap`): centrar,
  encuadrar y la «zona visible» del ranking solo cuentan la parte del mapa que se ve. La
  vista del mapa, los avisos, la leyenda y la escala se colocan a la derecha del panel
  (`--map-left`).
- **Píldoras:** buscador del mapa con fondo `--mist`, botón «Buscar» blanco, controles
  segmentados y grupos de controles del mapa con radio completo.
- **Controles del mapa** (`MapControls`, `src/components/map/map-controls.tsx`), iguales en
  Mapa y Rutas: una pastilla con acercar y alejar, y otra con el encuadre de territorios
  (Península y Baleares, Baleares, Canarias, Ceuta, Melilla) y, en Rutas, «Ver todo el
  recorrido». Se mantienen en móvil como alternativa de un dedo al pellizco (WCAG 2.5.1).
- **Cámara** (`src/components/map/map-camera.ts`): sin `maxBounds`, zoom de 2 a 18, norte
  siempre arriba, inercia algo más larga que la de MapLibre. España es el encuadre inicial,
  no un límite. Ningún filtro ni carga de datos mueve la cámara; solo un resultado nuevo, la
  selección de una estación o un botón del usuario.
- **Marcadores del itinerario:** paradas numeradas en azul por orden cronológico; ámbar si la
  parada compra poco; puntos blancos para las paradas de otras estrategias.
- **Leyenda móvil:** abierta, deja libre la columna de controles de la derecha.
- **Aviso de analítica:** en móvil, sobre la barra de pestañas y nunca más alto que el hueco
  disponible (se desplaza dentro). En el mapa de tableta y escritorio ocupa el pie de la
  columna lateral, sin tapar el mapa, sus controles, la leyenda ni la atribución; mientras está
  abierto, la columna reserva su alto al final para que el pie y el foco se puedan sacar de debajo.
- **Atribución:** el control de MapLibre en escritorio y en Rutas sin hoja; con la hoja móvil
  abierta, `MapCredits` en su cabecera, visible en las tres posiciones y enfocable.
- **Encuadre del recorrido:** uno solo por resultado, 150 ms después del último cambio del hueco
  libre; un gesto del usuario detiene los reajustes automáticos.

## Comparador, Estadísticas y Sugerencias (ADR 0017)

- **Comparador:** datos y resultado en dos tarjetas blancas que se recalculan al momento.
  «Usar las medias de hoy» toma las medias nacionales de gasolina 95 E5 y gasóleo A de
  `/data/estadisticas.json` (las mismas de Estadísticas), dice de qué fecha son y deja la
  electricidad como está, porque no tiene una media oficial.
- **Estadísticas:** se abre con tarjetas: la media nacional en azul noche, tres cifras
  (estaciones, mínimo y máximo) y el coste de llenar 50 L, junto al mapa de provincias.
- **Sugerencias:** sin bloque de aceptación previa. Una línea junto a «Enviar» explica qué
  hace Turnstile y ofrece el correo; pulsar «Enviar» carga la verificación («Verificando…»)
  y envía al recibir el token. Ante un fallo del widget, el botón vuelve a estar libre.

## ¿Lleno hoy o espero?

Tarjeta de Estadísticas (`FillTimingCard`, `src/domain/fill-timing.ts`) con el histórico
nacional diario del combustible elegido: tendencia de los últimos tres días (se considera
movimiento a partir de 1 cént./L) y el día de la semana más barato frente a los días de
alrededor (ventana centrada de 7 días, al menos cuatro semanas y 0,2 cént./L de ventaja).
Siempre termina con «Es lo que han hecho los precios, no una predicción».

## Páginas por provincia y municipio (ADR 0018)

HTML simple generado tras el build (`scripts/local-pages.mjs`), sin JavaScript: barra azul
noche con el icono y «Fuel**Shift**», migas, titular, resumen con la más barata y las
medias, botón azul «Ver en el mapa» y tabla con cifras tabulares (la gasolina 98 se oculta
por debajo de 40 rem). El pie da la fecha de MITECO, la licencia y los enlaces legales.

## Mapa energético

Gasolineras y cargadores comparten mapa, búsqueda y lista ([ADR 0010](docs/decisions/0010-mapa-energetico-unificado.md)).

- **Codificación doble:** las gasolineras son círculos coloreados por precio (verde-ámbar-rojo,
  reservado al precio de los carburantes); los cargadores, cuadrados redondeados con un rayo
  blanco en tres violetas según la potencia máxima: `#7b5cc4` hasta 49 kW, `#5a37a6` de 50 a
  149 kW y `#3b1d7d` desde 150 kW. Forma e icono distinguen el tipo sin depender del color.
- **Grupos:** un solo clúster cuenta ambos tipos (radio de agrupación de 56 px, hasta el zoom
  13), con el total en cifras españolas y nada superpuesto al número. Solo gasolineras:
  círculo blanco o azul marino según el tamaño. Mixto: el mismo círculo con un segundo anillo
  violeta (`#4a2b94`) separado por un borde blanco y, debajo, «rayo + nº de cargadores» con
  halo blanco, que se omite si choca con otra etiqueta. Solo cargadores: cuadrado redondeado
  violeta, la forma de su marcador. Forma, anillo e icono distinguen el contenido sin depender
  del color; al pasar el ratón, el grupo indica cuántas gasolineras y cargadores contiene.
- **Jerarquía por zoom:** las gasolineras sueltas crecen con el zoom (4,5 px de radio a zoom
  6, 7 px a zoom 15). Desde el zoom 13, cada una muestra su precio al lado («1,459», tres
  decimales; la unidad está en la leyenda y el tooltip): prueba cuatro posiciones y se omite
  si pisaría otra etiqueta, un icono de recarga o un total. Las más baratas se colocan primero.
  No se añade un surtidor dentro del círculo: el blanco no contrasta con el amarillo de la
  rampa y la forma ya separa los tipos.
- **Selección:** capas propias por encima de todos los marcadores, filtradas por identificador
  con `setFilter` (la fuente no se reconstruye): halo azul con contorno marino y el marcador
  ampliado. Sin animaciones. Elegir una instalación vuela hasta ella al zoom 14, también si un
  filtro la oculta cuando se conoce su ubicación (favoritos, enlaces compartidos).
- **Tipos de instalación:** dos botones conmutables (`aria-pressed`) con su recuento filtrado,
  también cuando el tipo está oculto, y «de N» si un filtro lo reduce; el lector oye
  «Gasolineras, 1234 de 11.495». Si no cabe en una línea (320 px), el recuento baja a la
  siguiente dentro del botón. Los filtros de un tipo nunca ocultan el otro.
- **Lista:** con los dos tipos visibles, un control segmentado «Gasolineras / Cargadores». Las
  filas de recarga muestran nombre, municipio, conectores agrupados y potencia máxima.
- **Cómo llegar:** en las dos fichas, botón principal a Google Maps (con la salida si se
  ha compartido la ubicación) y, debajo, píldoras para Waze, Apple Maps y OpenStreetMap
  (`NavigationLinks`, URL en `src/domain/navigation-links.ts`).
- **Abiertas ahora:** conmutador redondo bajo el combustible (azul noche activo) y filtro
  activo «Abiertas ahora». Usa el horario de MITECO (`src/domain/opening-hours.ts`) con la
  hora local de cada gasolinera (Canarias, una hora menos), sin festivos; el horario no
  reconocido nunca cuenta como abierto. La ficha muestra «Abierta ahora», «Cerrada ahora»
  u «Horario no reconocido» con texto, no solo color.
- **Mis descuentos:** desplegable del panel (marca, importe, cént./L o %). Se guarda en
  `fuelshift:descuentos:v1` y solo añade «X con tu descuento» bajo el precio del ranking y
  un recuadro en la ficha; el precio oficial, el orden y los colores no cambian.
- **Mismo punto:** si varias instalaciones comparten coordenadas, `OverlapChooser` las lista
  para elegir; nunca se fusionan.
- **Ficha de recarga:** tarjeta clara con acento violeta; potencia máxima, conectores, «Precio:
  no informado» y «Disponibilidad: no informada» con su motivo, horario, cada punto de recarga
  y la fuente con fecha.
- **Potencia declarada incoherente** (DC por encima de tensión × intensidad): siempre con
  texto y con el ámbar de aviso (`--amber`), nunca solo con color.
  - Lista: «declarada» con un triángulo bajo la cifra.
  - Marcador: punto ámbar con borde blanco en la esquina del icono.
  - Tooltip: «declarados, incoherentes con su tensión e intensidad».
  - Ficha: «máximo declarado», una caja ámbar con la explicación y una línea en cada
    conector afectado.

  El valor oficial no se corrige ni se sustituye por uno calculado.

- **Estados por fuente:** carga, «datos aún no publicados» o error de recarga en su propia
  píldora; un fallo de carburantes con cargadores disponibles es un aviso que no tapa el mapa.

## Planificador (Rutas)

- **Escritorio (≥ 1024 px):** buscador y panel del viaje en una columna de 376 px a la
  izquierda; el resto es mapa. **Tableta:** el panel ocupa la franja inferior.
  **Móvil:** hoja inferior de tres posiciones bajo el buscador recogido.
- **Buscador en móvil, por pasos:** en reposo, una línea («¿A dónde vas?») y el botón del
  vehículo; al tocarla, salida y destino; con los dos puestos, los niveles del depósito, el
  vehículo y «Calcular». La barra y los litros exactos se abren con «ajustar». Nunca ocupa
  más de medio mapa salvo con las sugerencias o los ajustes abiertos. Tocar el mapa con
  los campos vacíos vuelve al reposo.
- **Buscador:** salida y destino como combobox; primero los municipios de los datos
  cargados y, aparte, «Direcciones · servicio externo» tras 700 ms de pausa, con la lupa
  o con Intro si ningún municipio coincide (máximo 8 automáticas por visita). Un
  municipio elegido muestra «Punto aproximado: una gasolinera del municipio». Debajo,
  el perfil elegido (nombre, energía y cifras) y el control del nivel al salir, que es
  condición del viaje y no del perfil. Sin salida ni destino, tres primeros pasos. Tras
  un cálculo, «Planificar la vuelta».
- **Perfiles:** el diálogo «Tu vehículo» lista los perfiles (radios) con «Nuevo perfil»,
  «Duplicar» y «Eliminar» con confirmación en línea; el tipo de un perfil existente no
  cambia.
- **Cabecera del viaje:** duración, distancia, estado, repostajes, gasto y ahorro («Ahorro
  estimado» si el itinerario o la referencia usan tramos aproximados). Siempre visible, también
  con el detalle plegado. En móvil, el asa mide 44 px de alto.
- **Gráfico del depósito:** SVG propio, textos de 11 px como mínimo, marcadores numerados.
- **Estrategias:** tres tarjetas comparables; la elegida en azul noche (`--night`) con el
  texto en claro, como un botón activado. Buscador y panel del viaje con radio de 20 px.
- **Detalle:** estrategias (más rápida, equilibrada, más económica) → tiempo extra aceptado →
  «Llenar el depósito en cada parada» → aviso de repostajes pequeños → confirmación con la ruta real → itinerario → nivel del
  depósito → totales → enlaces de navegación → origen de los datos.
- **Itinerario:** una tarjeta por parada con nombre y coste, lugar, cantidad y precio, y los
  datos de la parada separados por espacio (no por «·»).
- **Energía:** los textos salen de `energyVocabulary` (`src/domain/routes/energy.ts`), para que
  el planificador eléctrico reutilice los componentes con «recarga», «kWh» y «batería» sin
  mezclar su algoritmo con el de combustión.
- **Vehículo eléctrico:** selector dentro del mismo diálogo; capacidad útil, consumo,
  batería inicial, reserva y compatibilidad en sencillo. Curva DC, inclusión voluntaria de
  AC y tarifas personales en avanzada. Autonomía y supuestos visibles con avanzada cerrada.
- **Resultados eléctricos:** mismas cabeceras, mapa y gráfico SVG (batería en porcentaje).
  Paradas numeradas con conector, potencia declarada, SOC, energía y tiempo estimados.
  «Ruta confirmada» acredita solo geometría; carga y batería siguen estimadas. El mensaje de
  una confirmación solo acompaña a la alternativa confirmada. La «Económica» (no «Más
  económica») explica su margen de 0,50 € y el mínimo estricto cuando difiere
  ([ADR 0012](docs/decisions/0012-tolerancia-economica-electrica.md)); permanece
  visible y deshabilitada con explicación si faltan tarifas suficientes.
- **Límites de uso:** «Límite temporal de búsquedas» (por minuto o diario por visitante, que
  el contrato no separa), «Cuota diaria agotada» (cuota compartida del servicio) y «Límite de
  consultas del cálculo» o confirmaciones agotadas (presupuesto local de cada cálculo).

## Auditoría con Hallmark

[Hallmark](https://github.com/Nutlope/hallmark) 2.0.0 (MIT, commit `04977e1`) se usó como
herramienta de auditoría de desarrollo, sin instalarlo ni activar sus hooks: solo su
comprobador estático `sloplint.mjs`, leído antes de ejecutarlo (sin dependencias, sin red y
sin escritura salvo con `--before`), con `--scope app`. No forma parte del proyecto ni de
producción. Decisiones sobre sus hallazgos:

| Hallazgo                                                | Decisión                                                                          |
| ------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Transición de `bottom` en los controles de Rutas (10a)  | **Corregido:** `transform`                                                        |
| Cadenas de «·» en la ficha de cada parada (63)          | **Corregido:** jerarquía por líneas y separación por espacio                      |
| SVG sin `aria-hidden` en la cabecera (33)               | Falso positivo: lo aportan `ICON_PROPS`                                           |
| `#fff` y colores literales fuera de tokens (7a, 7b, 48) | Se mantienen: superficies blancas de la marca aprobada; sin valor para el usuario |
| `overflow: hidden` en `html`/`body` de Rutas (34)       | Deliberado: la página no se desplaza, solo sus paneles                            |
| Guion en rangos («1,2–1,5») (19)                        | Deliberado: tipografía correcta en español                                        |
| Desenfoque de la barra inferior (29)                    | Se mantiene, con alternativa sin transparencia                                    |
| Sello CSS de Hallmark (20), temas y patrones de landing | No aplica: FuelShift no es una landing                                            |
