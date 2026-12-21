# 0017. Rediseño con formato de aplicación y nueva combinación del logotipo

Estado: **Propuesta** (22 de diciembre de 2026). El propietario aprobó los fotogramas
del rediseño ese mismo día. Se acepta al fusionar la primera PR que lo aplica. Se aplica
en cuatro PR acotadas: marca y navegación, Mapa, Rutas, y Comparador con Estadísticas
y Sugerencias. Sustituye parte del «diseño de referencia aprobado» descrito en
[DESIGN.md](../../DESIGN.md); el resto de principios (el mapa manda, honestidad visual,
accesibilidad, movimiento breve) se mantiene.

## Contexto

- La web funciona bien pero se percibe como una página con paneles, no como una
  aplicación de mapas: cabecera blanca con navegación en una píldora gris, panel lateral
  pegado al borde y controles repartidos.
- En el logotipo, «Shift» iba en un azul eléctrico (`#1F6BFF`, `#6EA2FF` en oscuro) que
  no aparece en ningún otro sitio de la interfaz y compite con el verde del punto.
- Estadísticas se abre con un titular largo y obliga a desplazarse para ver el mapa, el
  ranking y la evolución.
- El aviso de Turnstile en Sugerencias añade un bloque y un botón propios antes de poder
  enviar.

## Decisión

1. **Logotipo.** «Shift» toma el verde del punto del icono:
   - sobre claro (`fuelshift-logo.svg`), «Fuel» en azul noche `#0B1F3A` y «Shift» en
     `#15A04A`, un verde algo más oscuro que el punto (`#22C55E`) para que el texto se
     lea sobre blanco;
   - sobre oscuro (`fuelshift-logo-dark.svg`), «Fuel» en blanco y «Shift» en `#34D399`,
     el mismo verde que el punto de esa versión;
   - el icono, el favicon y los iconos de aplicación no cambian. Se regeneran los PNG
     del logotipo y la imagen para compartir.
2. **Barra superior azul noche** (`--night: #0b1f3a`, el fondo del icono) con el
   logotipo oscuro. La sección activa se marca con el punto verde del logotipo bajo la
   etiqueta; en la barra inferior móvil, con una píldora clara tras el icono y el mismo
   punto. La pantalla de carga usa el mismo fondo.
3. **El verde de la marca no significa «barato».** Solo aparece en el logotipo y en el
   punto de la sección activa. El precio barato conserva su verde propio
   (`--positive`), siempre con la cifra.
4. **Formato de aplicación** (PR siguientes): mapa a pantalla completa con buscador en
   píldora, chips de carburante, tarjetas y ficha flotantes, botón de capas y leyenda en
   píldora; hoja inferior en móvil. Rutas presenta resumen, estrategias como botones e
   itinerario en línea de tiempo. Comparador recalcula al momento y ofrece usar las medias
   del día publicadas. Estadísticas se abre como un panel que cabe en una pantalla:
   media del día con tendencia, coste de llenar 50 L, mapa de provincias que se toca,
   ranking y evolución con periodos.
5. **Sugerencias.** El propietario sustituye la aceptación previa de Turnstile
   ([ADR 0013](0013-sugerencias.md), decisión 4) por una línea informativa junto a
   «Enviar»: pulsar Enviar, con esa información a la vista, es la acción expresa que carga
   la verificación. Se aplica en la PR de Sugerencias y se documenta allí.

## Alternativas descartadas

- **Usar el verde como color de acción.** Chocaría con el verde de «barato» en los precios
  y en el mapa de calor.
- **Mantener el azul eléctrico en «Shift».** Es el motivo del cambio.
- **«Shift» en `#22C55E` sobre blanco.** Contraste de 2,3:1: el logotipo está exento de
  WCAG, pero se lee peor; `#15A04A` mantiene el tono con 3,4:1.
- **Un rediseño en una sola PR.** Demasiado grande para revisarlo y probarlo bien.
- **Librerías de componentes o de gráficos.** Se mantienen los componentes y los SVG
  propios; la única herramienta nueva es `@axe-core/playwright` para auditar la
  accesibilidad en desarrollo.

## Consecuencias

- `theme-color` pasa a `#0b1f3a`: la barra del navegador móvil continúa la cabecera.
- DESIGN.md se actualiza en cada PR con lo que cambia.
- Las capturas de cada PR se hacen con Playwright sobre el mapa real y se revisan con
  axe y con el comprobador estático de Hallmark.
- Sin servicios nuevos ni coste.

## Revisar si

- Algún texto o control sobre la barra azul noche baja de 4,5:1.
- Las personas usuarias confunden el punto verde de la sección activa con un indicador
  de precio.
