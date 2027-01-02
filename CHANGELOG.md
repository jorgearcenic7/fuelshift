# Registro de cambios

Todos los cambios relevantes de FuelShift. El formato sigue
[Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y las versiones siguen
[Versionado Semántico](https://semver.org/lang/es/). El procedimiento de publicación está en
[`docs/release.md`](docs/release.md).

## [Sin publicar]

### Añadido (Rutas con mucha gente)

- Modo de reserva: si se agotan los créditos que miden el desvío a cada gasolinera, Rutas sigue con la ruta
  real y desvíos aproximados por lo alto, y lo avisa. Se puede confirmar con la ruta real
  ([ADR 0027](docs/decisions/0027-modo-de-reserva.md)).
- El presupuesto de Geoapify pasa de 2400 a 2800 créditos cada 24 horas, bajo los 3000 gratuitos.
- Si otra persona está calculando en ese instante, el servicio espera unos segundos en vez de dar error.
  Requiere desplegar el Worker de rutas.

### Corregido (gasolineras cerradas)

- Rutas podía proponer una gasolinera cerrada. Ahora cuenta la hora a la que llegas a cada una, descarta
  las cerradas según MITECO y muestra la hora y el horario en cada parada. Se puede elegir otra hora de
  salida ([ADR 0026](docs/decisions/0026-horario-a-la-llegada.md)). No añade consultas.
- Si ninguna abierta sirve, lo dice en vez de proponer una cerrada.

### Rendimiento (Rutas)

- Elegir las gasolineras del recorrido ya no mide todas las de España contra cada punto del trazado. Con
  11.533 gasolineras y un trazado de prueba de 895 km y 6.000 puntos baja de 3,2 s a 0,09 s, con las
  mismas elegidas.

### Seguridad

- Actualizadas `ws`, `js-yaml` y `minimatch`, herramientas de desarrollo con fallos conocidos.
- La web envía HSTS. [Revisión completa](docs/security-audit.md).

## [1.4.0] — 2027-01-01

Reúne las PR #145–#161 desde la 1.3.0. Las [notas de la versión](docs/release-notes-v1.4.0.md)
resumen los cambios para usuarios.

### Añadido (privacidad y mapa)

- Sin aviso flotante de analítica: el recuento propio, agregado y sin identificadores, funciona
  por defecto y se puede rechazar en Privacidad. Incluye país, tipo de dispositivo y procedencia. Cloudflare Web Analytics sigue requiriendo
  aceptación. Los rechazos anteriores se conservan ([ADR 0021](docs/decisions/0021-medicion-agregada.md)).
- Pictogramas propios a color para Google Maps, Waze y Apple Maps, sin usar sus logotipos.
- Búsquedas recientes guardadas solo en el navegador, sin coordenadas, con borrado individual y total.
- Sugerencias admite hasta dos fotos o capturas. El navegador las reduce y les quita la ubicación y
  los datos de la cámara. Se borran a los 90 días y se consultan en el panel privado
  ([ADR 0023](docs/decisions/0023-imagenes-en-sugerencias.md)). El campo aparece solo cuando el
  Worker publicado las admite.
- «Reportar un problema» en las fichas de gasolineras y cargadores, con motivo e identificador.
- Las fichas distinguen comunicación a MITECO, consulta y publicación. El histórico por estación
  permite ver 7, 14, 21, 28 y 90 días sin rellenar huecos.

- Invitación discreta a aceptar Cloudflare Web Analytics en el mapa y al pie de las páginas.

- Rutas admite 5 consultas por minuto y 15 al día por persona, antes 3 y 10
  ([ADR 0022](docs/decisions/0022-limites-por-visitante-rutas.md)). El presupuesto total no cambia.

- Imagen nueva al compartir la web: el mapa de España dibujado con las gasolineras reales, coloreadas
  por su precio de gasolina 95 del 26-12-2026, y los cargadores en morado.

### Corregido (salir con poco)

- Saliendo con un nivel igual o menor que la reserva, Rutas decía que no se llegaba a ninguna
  gasolinera aunque hubiera decenas al lado. Ahora propone una de las más cercanas y avisa de que
  gasta parte de la reserva. Al bajar el nivel con un viaje ya calculado, pide volver a calcular en
  vez de darlo por imposible ([ADR 0025](docs/decisions/0025-salir-con-la-reserva.md)).

### Corregido (tiempos de ruta)

- Los viajes duraban de más: Oviedo → Rota salía en 10 h 42 min de conducción frente a las 8 h 15 min
  de Google Maps. Se deja de usar el tráfico simulado de Geoapify y la ficha avisa de que no cuenta
  atascos ([ADR 0024](docs/decisions/0024-tiempos-sin-trafico-simulado.md)).

### Rutas: repostajes

- Ninguna parada propone menos de 10 L (o medio depósito útil si es menor). Antes podían salir
  paradas de 0,3 L por unos céntimos de ahorro.
- Opción nueva «Llenar el depósito en cada parada», en el buscador y en el resultado. Se recalcula
  sin gastar consultas y se recuerda con el vehículo.
- Saliendo con poco combustible, algunos viajes salían como imposibles aunque hubiera gasolineras
  al alcance: ahora siempre se estudia alguna a la que se llega.

### Corregido (Estadísticas)

- Cambiar de periodo después de tocar la gráfica diaria ya no cierra la página.
- Los fallos inesperados muestran un aviso en español con opción de recargar.

### Cambiado (sencillez en el móvil)

- El mapa abre con el buscador, el combustible y «Las más baratas cerca de mí», que centra la zona y
  muestra el ranking. El origen de los datos pasa a un desplegable.
- Rutas abre con una sola línea, «¿A dónde vas?», y el mapa a la vista. Al tocarla salen la salida y el
  destino, y con los dos puestos, el depósito y «Calcular». «Llenar el depósito en cada parada» queda
  en el resultado.
- Rutas quita los pasos iniciales y pliega el detalle de los datos que se envían.
- Los créditos del mapa se pliegan a los 5 segundos en móvil; el botón «i» los muestra.
- El Comparador parte de los precios medios del día, sin guardar nada hasta que se edita.

### Rendimiento (apertura y paso entre pantallas)

- El mapa se abre antes: los datos se piden desde el HTML, las provincias se descargan a la vez
  y se muestran en una sola actualización en lugar de 52. Los pines aparecen con el estilo del
  mapa base, sin esperar a todas las teselas.
- Escribir en el buscador y cambiar de combustible responden al momento; lista, ranking y mapa
  se actualizan a continuación. Los desplegables con más de 3.000 marcas solo se crean al abrirlos.
- Los archivos de `/_next/static/` se guardan un año en el navegador. En Chrome y Edge, apuntar
  o tocar una sección del menú la prepara antes de entrar; la analítica solo la cuenta si se visita.
- Pruebas: sin una espera real de 16 s y sin ejecutar dos veces las de `scripts/` en CI.
- Medidas y método en [`docs/rendimiento.md`](docs/rendimiento.md).

## [1.3.0] — 2026-12-26

Reúne las PR #107–#143 desde la 1.2.0. Las [notas de la versión](docs/release-notes-v1.3.0.md)
resumen los cambios para usuarios y responsables de operación.

### Añadido (administración, #138–#142)

- [Panel privado](docs/admin.md) con Resumen, Sugerencias, Analítica y Sistema. El candado de
  la cabecera abre el acceso de Cloudflare. El Worker comprueba la firma y las condiciones
  del JWT y autoriza al propietario en cada petición. La entrada protegida muestra
  «Administración» tras confirmar la sesión y permite volver a FuelShift o cerrarla.
- Bandeja con filtros, búsqueda, detalle, estados, notas y borrado con confirmación.
  La migración de D1 conserva los registros y amplía el esquema de sugerencias.
- Tráfico y rendimiento de Web Analytics y recuentos estimados de funcionalidades de
  Analytics Engine por periodos de 24 horas, 7 y 30 días.
- Sistema contrasta la versión publicada, el recibo, los manifiestos y las ejecuciones de
  GitHub Actions. Distingue fallos, fuentes desconocidas y comprobaciones CORS parciales
  de rutas, sugerencias y eventos. Las consultas de Actions admiten un token de lectura
  opcional y respetan las pausas de cuota.

### Corregido (seguridad y recuperación, #143)

- El productor y el publicador del histórico mensual comprueban la identidad del repositorio,
  el workflow, la rama, el evento, la conclusión y la correspondencia del artefacto con la
  ejecución. La descarga por ID verifica el SHA-256 de GitHub antes de abrir el ZIP y limita
  la extracción a archivos JSON previstos. RIPREE y el respaldo energético comparten el
  mecanismo. Se conserva la recuperación desde Pages y el control de conflictos.
- La salida UE devuelve mensajes controlados ante excepciones de conexión, incluida la
  sonda pública. Conserva el HTTP 502 y la caché de la sonda.
- Las pruebas de mapa comprueban el escape de enlaces con varios parámetros y el nombre
  accesible de los botones de instalación sin eliminar etiquetas con expresiones regulares.

### Cambiado (recarga y REVE, #126–#137)

- La actualización de RIPREE se programa cada cuatro horas. El flujo de tarifas de REVE
  utiliza la salida UE, guarda el avance en caché y puede entregar el catálogo sin tarifas
  cuando falta una sincronización completa. Se retiró el workflow manual de la sonda REVE.
- Se corrigieron la recuperación del avance, la pausa antes del límite de ejecución y
  la asociación entre el conector y el identificador interno del punto de recarga.
- La ficha admite precios y condiciones de REVE cuando la generación publicada aporta
  tarifas atribuibles y vigentes. La cobertura depende del conjunto publicado.
  La disponibilidad en tiempo real queda fuera del alcance.

### Cambiado (licencia)

- El código propio pasa de MIT a la [licencia de atribución de Jorge Arce Nicolás](LICENSE).
  Se exige crédito visible en los usos indicados en su sección 4. Las licencias anteriores
  conservan su vigencia. `/licencias/` explica las atribuciones.

### Cambiado (Rutas más sencilla)

- El resultado muestra primero las paradas, «Confirmar con la ruta real» y «Empezar a navegar».
  Las demás opciones, el depósito con los descansos y el coste con sus notas quedan en
  bloques plegables.
- Cada parada lleva el logotipo o el monograma de su marca.
- «Empezar a navegar»: botón grande «Ir con Google Maps» y Waze y Apple Maps al lado.
- Tras el límite de búsquedas por minuto, el botón de confirmar muestra una cuenta atrás de
  60 s en lugar de un aviso grande.
- Combustión: el nivel al salir se elige como en la aguja del coche (Reserva, ¼, ½, ¾, Lleno)
  y se puede escribir en litros exactos, con la autonomía estimada.

### Añadido (histórico por gasolinera, ADR 0019)

- Gráfica del precio de los últimos 90 días en la ficha de cada gasolinera, con mínimo y máximo
  y su fecha; mientras se completa, indica cuántos días hay guardados.
- `scripts/station-history.mjs`: un precio por estación y día en `estaciones/` de la rama
  `data/historico`, ventana de 90 días y publicación por provincia en
  `/data/historico/estaciones/NN.json`, con esquemas nuevos en `contracts/`.
- El despliegue registra, publica y guarda estos precios sin bloquear el resto si fallan.

### Añadido (páginas por provincia y municipio, ADR 0018)

- Páginas estáticas en `/gasolineras/` con los precios publicados de cada gasolinera,
  la más barata, la media local y la de España, y enlace al mapa. Se generan en cada
  despliegue según la cobertura del catálogo, con su propio sitemap declarado en `robots.txt`.

### Añadido («¿Lleno hoy o espero?»)

- Tarjeta en Estadísticas que describe, con el histórico nacional diario ya publicado, si
  los precios han subido, bajado o seguido estables en los últimos tres días y qué día de
  la semana ha sido más barato en las últimas semanas. No es una predicción.

### Añadido (descuentos por marca)

- «Mis descuentos» en el panel del mapa: la persona apunta su descuento por marca
  (céntimos por litro o porcentaje, hasta 20 marcas). Se guarda solo en su navegador. El
  ranking y la ficha muestran el precio estimado con el descuento junto al oficial de
  MITECO, que no cambia ni altera el orden. Privacidad incluye el nuevo dato local.

### Añadido (abiertas ahora)

- Filtro «Abiertas ahora» en el mapa con el horario que cada gasolinera comunica a MITECO,
  con su hora local (Canarias incluida) y sin festivos. Los horarios que el lector no
  interpreta se marcan como desconocidos. La ficha indica el estado según ese horario.

### Añadido (páginas legales y navegación)

- Aviso legal (titular, condiciones de uso, origen de los datos, responsabilidad, marcas y
  ley aplicable), Cookies y almacenamiento, y Créditos y licencias (fuentes de datos,
  cartografía y programas con su aviso de copyright y licencia). Enlazadas en el pie, en
  el panel del mapa y en el sitemap. NIF y domicilio del titular quedan como campos
  opcionales en `src/domain/privacy-controller.ts`, ocultos mientras estén vacíos.
- Fichas de gasolinera y de recarga: «Cómo llegar» abre Google Maps y, debajo, Waze, Apple
  Maps y OpenStreetMap. Privacidad explica qué coordenadas recibe cada servicio.

### Cambiado (rediseño, Comparador, Estadísticas y Sugerencias, ADR 0017)

- Estadísticas se abre con tarjetas: media nacional, estaciones, mínimo, máximo y coste de
  llenar 50 L, junto al mapa de provincias.
- Comparador en dos tarjetas y botón «Usar las medias de hoy», que aplica las medias
  nacionales de gasolina 95 E5 y gasóleo A publicadas por la propia web, con su fecha.
- Sugerencias: se retira el bloque «Aceptar y verificar». Turnstile se carga al pulsar
  «Enviar», con la información a la vista junto al botón, y el envío sale al recibir el
  token. Política de privacidad actualizada.

### Cambiado (rediseño, Rutas, ADR 0017)

- La estrategia elegida (más rápida, equilibrada o económica) se marca en azul noche con
  el texto en claro; buscador y panel del viaje con esquinas de 20 px, como el mapa.

### Cambiado (rediseño, mapa, ADR 0017)

- Desde tableta, el panel del mapa flota sobre él como una tarjeta y el mapa ocupa toda
  el área. La cámara descuenta lo que tapa el panel: el centrado, los encuadres y el
  ranking de la «zona visible» solo cuentan la parte del mapa que se ve.
- Buscador en píldora, controles segmentados y botones del mapa redondeados; la vista del
  mapa, los avisos, la leyenda y la escala se colocan junto al panel.

### Cambiado (rediseño, marca y navegación, ADR 0017)

- Logotipo: «Shift» pasa al verde del punto del icono (`#15A04A` sobre claro, `#34D399`
  sobre oscuro); se regeneran sus PNG y la imagen para compartir. El icono no cambia.
- Barra superior azul noche con el logotipo oscuro; la sección activa se marca con el
  punto verde del logotipo. En móvil, la pestaña activa lleva una píldora tras el icono.
- Pantalla de carga sobre el mismo azul noche y `theme-color` a juego.
- Se retira la etiqueta «España» de la cabecera.
- `@axe-core/playwright` 4.14.1 en `devDependencies` para auditar la accesibilidad de las
  capturas en desarrollo; no llega a producción.

### Cambiado (tiempos de ruta, ADR 0016)

- Rutas y matrices usan el tráfico típico de Geoapify (`traffic=approximated`), sin
  recargo: tiempos menos optimistas. No es tráfico en directo.
- Los tramos estimados entre paradas reparten el tiempo con el perfil de la propia ruta
  (pasos del proveedor, sin coste) en lugar de suponer velocidad uniforme. `/v1/route`
  añade el campo opcional `timeline`; sin él se mantiene el cálculo anterior.
- Cada repostaje dura 4 minutos más el llenado a 35 L/min (productos en litros); en
  kilos sigue siendo de 5 minutos.
- Descansos recomendados por la DGT (cada 2 h o 200 km, 20 minutos), que aprovechan
  las paradas cuando conviene. Se muestran aparte, con la llegada estimada con
  descansos, y no cambian la elección de paradas.

### Añadido (recuperación del histórico diario)

- Workflow manual `recuperar-historico.yml` para rellenar días sin observación con el
  histórico oficial de MITECO (`EstacionesTerrestresHist`), con la misma ingesta y el
  mismo cálculo de estadísticas que la web. Solo añade días que falten; los recuperados
  conservan la `Fecha` oficial de las 0:00 y la fecha real de descarga.
- `esbuild` se declara en `devDependencies` (ya estaba en el lockfile por Vitest).

### Corregido (ingesta MITECO y RIPREE, incidencia #81)

- Desde el 9-12-2026 `energia.serviciosmin.gob.es` solo acepta conexiones desde la
  UE y los runners de GitHub salen desde EE. UU. Nuevo Worker `fuelshift-salida-ue`
  (Workers Free) que delega la descarga en un Durable Object con jurisdicción UE.
  Reenvía las rutas autorizadas de carburantes, RIPREE y REVE con token, y ofrece `/sonda`.
- El pipeline usa esa salida si existe `FUELSHIFT_EGRESS_URL`; la procedencia
  publicada sigue siendo la URL oficial. Activación en
  [`docs/salida-ue.md`](docs/salida-ue.md).

### Eliminado (limpieza, #108)

- Workflows de sombra de Geoportal y DGT, que dependían de ramas y de la PR #94 ya
  cerradas. El código del respaldo se conserva.
- Exportaciones que solo usaba su propio módulo (76) y tres símbolos sin uso.

### Cambiado

- `js-yaml` se declara en `devDependencies`; ya lo usaban las pruebas de scripts.
- README, monitorización y guía de navegación reflejan la corrección de la #81.

## [1.2.0] — 2026-12-19

Reúne lo fusionado en `main` desde la 1.1.0 hasta el cierre de la versión (#104).
Las notas resumidas están en [`docs/release-notes-v1.2.0.md`](docs/release-notes-v1.2.0.md).

### Añadido (V2: comparador energético)

- Escenarios de recarga doméstica, pública y mixta con precios introducidos por
  la persona. La opción mixta pondera el precio por los kWh de cada modalidad.
  No son tarifas oficiales ni una estimación del coste total de propiedad.
- El modo personalizado permite copiar el consumo de un perfil de Rutas
  compatible, sin cambiar el perfil original. Las preferencias se guardan en
  este navegador; no se guarda automáticamente el precio recibido desde el
  mapa. La proyección mantiene constantes precios, consumo y kilometraje.

### Añadido (V2, bloque 3: rutas y vehículos)

- Autocompletado de salida y destino mientras se escribe: los municipios salen de
  los datos oficiales ya cargados (sin peticiones), con tildes, mayúsculas y
  espacios normalizados («Gi» → Gijón, Girona). Si lo escrito no coincide con un
  municipio, tras 700 ms de pausa (o con Intro o la lupa) se piden direcciones al
  servicio externo: como mucho 8 consultas automáticas por visita, con caché, sin
  repetir una consulta en curso y descartando respuestas desfasadas. Intro sobre
  un municipio que ya coincide lo elige sin consultar fuera. Ante cuota o límite
  dejan de hacerse solas y los municipios siguen disponibles. Un municipio se
  sitúa en una de sus gasolineras (punto aproximado, no el centro oficial), y el
  campo elegido lo indica. El Worker y sus cuotas no cambian.
- Campos de lugar como combobox accesible: flechas, Intro, Escape, opciones de
  44 px agrupadas en «Municipios» y «Direcciones», y estados de búsqueda, sin
  resultados y cuota agotada.
- Perfiles de vehículo locales con nombre (hasta 10): crear, editar, elegir,
  duplicar y eliminar, de combustión o eléctricos. Se recuerda el elegido. Las
  preferencias anteriores se migran sin perder lo válido; datos dañados,
  versiones futuras y almacenamiento bloqueado tienen una alternativa segura.
- El nivel del depósito o de la batería al salir pasa al buscador como condición
  del viaje, separada de las características del vehículo.
- Primeros pasos en el estado inicial y botón «Planificar la vuelta», que
  prepara el regreso como viaje independiente: no suma costes ni supone el
  nivel de llegada, y solo calcula al pulsar «Calcular».
- Itinerario: las tarjetas de estrategia muestran duración, distancia, paradas,
  gasto y energía al llegar. En eléctrico, conducción, desvíos y recarga van por
  separado y la línea de tiempo es la misma que en combustión. Se distingue la
  energía comprada en las paradas del coste energético completo estimado, con su
  supuesto, o «Sin valorar» si faltan tarifas. Hay un aviso destacado si los
  precios o el catálogo de cargadores tienen más de 48 horas, y enlaces de
  navegación externos también en eléctrico, con aviso de qué coordenadas reciben.

### Cambiado (V2, bloque 3: rutas y vehículos)

- Cambiar salida o destino retira el itinerario anterior y avisa de que hay que
  volver a calcular; en eléctrico, también cambiar de vehículo o de nivel al
  salir. En combustión, depósito, consumo, reserva y nivel (también al elegir
  otro perfil) se siguen recalculando en el navegador sin nuevas consultas;
  cambiar de combustible pide calcular de nuevo, y una confirmación solo se
  conserva si sus tramos siguen siendo los mismos.
- Nombres, direcciones y cifras del itinerario y del vehículo ya no se recortan.
- `/privacidad` describe el autocompletado (municipios sin envío; direcciones
  tras una pausa o con Intro) y los perfiles con nombre.

### Cambiado (V2: estadísticas de carburantes)

- El histórico diario nacional se muestra por separado si no está disponible
  la vista de precios actuales. Sin inventario provincial validado no ofrece
  selección provincial para el diario. Las fotografías mensuales oficiales
  conservan sus propios filtros y no completan huecos del diario.

### Añadido (V2, bloque 2: mapa y búsqueda)

- Búsqueda normalizada: ignora mayúsculas, tildes, signos y espacios repetidos, y
  exige todas las palabras en marca, dirección, municipio, provincia o código postal.
- Coincidencias locales (municipios, provincias, marcas y operadores) sugeridas
  mientras se escribe, sin peticiones; las direcciones del servicio externo siguen
  pidiéndose solo con Intro o «Buscar» y se presentan en un apartado propio.
- Filtros activos visibles como etiquetas que se quitan una a una; «Limpiar filtros»
  solo se habilita si hay alguno. Los recuentos muestran «filtradas de total».
- Ranking antes del cálculo de desplazamiento, con su ámbito geográfico explícito,
  la fecha de los precios (y aviso si no son actuales) y distancias en línea recta
  rotuladas como tales. Excluye precios vacíos, nulos o no válidos.
- Favoritos locales de gasolineras y cargadores: solo identificadores versionados en
  `localStorage` (máximo 100), pestaña «Favoritos» con estado vacío, aviso si el
  almacenamiento está bloqueado e indicación de instalaciones que ya no aparecen; si
  falta alguna provincia, se indica que no se pudo comprobar en lugar de darla por
  desaparecida.
- Enlaces para compartir (`?gasolinera=` y `?cargador=`) que abren y seleccionan la
  instalación, con avisos para enlaces no válidos o instalaciones desaparecidas; si
  un fallo de carga, total o provincial, impide localizarla, el enlace se conserva en
  la dirección para reintentar al recargar;
  «Compartir» usa Web Share con copia al portapapeles como alternativa, y «Copiar
  dirección» copia la dirección postal.
- `/privacidad` describe los favoritos y los enlaces compartidos.

### Cambiado (V2, bloque 2: mapa y búsqueda)

- Clústeres menos saturados y sin contadores superpuestos: círculo para
  gasolineras, cuadrado violeta para cargadores y anillo violeta con «rayo + N»
  bajo los mixtos. Los totales se escriben enteros con formato español.
- Jerarquía por zoom: precios junto a cada gasolinera desde el zoom 13, colocados
  sin solaparse y priorizando los más baratos; la selección se dibuja encima de
  todo sin reconstruir la fuente del mapa.
- Las coincidencias de provincia o municipio encuadran su zona en el mapa.
- Contadores «filtradas de total» en los botones de tipo de instalación, que ya
  no desbordan a 320 px; avisos de carga sin invadir los controles del mapa y
  panel lateral sin desplazamiento horizontal al enfocar campos.
- El aviso de analítica, en el mapa de escritorio, ocupa el pie de la columna
  lateral en lugar de tapar el mapa.

### Preparado (V2, cierre de privacidad; servicios apagados)

- Decisiones de privacidad del bloque 1 en la ADR 0013: DPA aplicable por el
  contrato Self-Serve (§2.6 y §6.1), D1 en la UE, aceptación previa de Turnstile y
  consentimiento específico del correo. No certifican el cumplimiento legal.
- Turnstile no se descarga hasta pulsar «Aceptar y verificar», tras informar de lo
  que trata y guarda Cloudflare; el correo del responsable queda como alternativa.
- Casilla propia, sin marcar, para el correo opcional. El contrato compartido
  añade `emailConsent` y el Worker rechaza un correo sin él; sin correo se puede
  enviar igual.
- Consentimiento de analítica propio y sin dependencias (ADR 0014): aviso con
  «Rechazar» y «Aceptar» equivalentes, «Preferencias de analítica» para cambiar o
  retirar, elección guardada 24 meses sin identificador y DNT/GPC respetados. Web
  Analytics y los eventos no se cargan ni envían antes de aceptar. Cada lote
  comprueba de nuevo la elección y DNT/GPC; al retirarla, aquí o en otra pestaña,
  se descarta lo pendiente y la página se recarga si Web Analytics estaba cargado.
- Comprobación del registro del Data Privacy Framework completada por el revisor
  independiente (13-12-2026): Cloudflare, Inc. activa, HR y Non-HR, próxima
  recertificación el 15-09-2027. Documentada en la ADR 0013 aparte de las
  interpretaciones jurídicas; no certifica el cumplimiento de FuelShift.
- Evidencias corregidas: `cf.turnstile.u` en Chrome normal e incógnito; ninguna
  cookie de `challenges.cloudflare.com` en incógnito; cuatro cookies de Cloudflare
  de origen no determinado en la sesión normal.
- `/privacidad` (13-12-2026) describe esas decisiones solo en builds con los
  servicios configurados; sin ellos mantiene «No usa cookies».
- Guía de activación definitiva de sugerencias con comprobaciones sin D1 y
  rollback escalonado; guía de analítica con la comprobación del consentimiento.

### Preparado (V2, activación de servicios; Workers apagados)

- Configuración real de D1 (jurisdicción UE) incorporada al Worker de sugerencias
  y a la guía de operación, con el estado de los recursos creados por el propietario.
- Aviso de la auditoría privada desde 4000 sugerencias conservadas (80 % del techo
  de la ADR 0015), sin publicar el recuento exacto en el informe público.
- Analítica agrupada: lotes con recuento enviados como `text/plain` sin preflight,
  una petición por lote; el colector limita lotes por isolate y tamaño. Consultas
  ponderadas por `double1`. Rate Limiting de Workers descartado por falta de
  confirmación oficial de gratuidad.
- Revisión de privacidad de las ADR 0013 y 0014 con fuentes oficiales del
  13-12-2026; la jurisdicción UE queda resuelta y el resto sigue pendiente de
  decisión. Prueba controlada del widget Turnstile real preparada.

### Preparado (V2, servicios y analítica; sin activación)

- Consulta y auditoría privada de sugerencias: recuentos de purga y capacidad D1,
  estado de revisión y guía de activación. Auditoría integrada en la vigilancia
  existente, desactivada hasta configurar y autorizar un token de lectura.
- Protección de capacidad aprobada en ADR 0015: máximo de 5000 sugerencias
  conservadas, con rechazo atómico de nuevas altas al llenarse. No borra datos
  para aceptar otro envío ni cambia los plazos; mantiene el servicio OFF.
- Analítica optativa con Web Analytics y Worker independiente para Analytics
  Engine: catálogo cerrado de acciones, sin direcciones, coordenadas ni usuarios.
  Instrumentación de mapa, filtros, rutas, estrategias, comparador y sugerencias;
  consultas privadas con muestreo ponderado. ADR 0014 propuesta para revisión.
- CSP y privacidad preparadas de forma condicional en el build: sin configurar
  servicios no se cargan terceros nuevos ni se amplían los orígenes permitidos.
- Cron MITECO al minuto 13 cada cuatro horas, sin cambiar timeouts ni arquitectura
  de ingesta. No acredita recuperación de la fuente ni cierre de la incidencia #81.

### Añadido (sugerencias, fase 1; ADR 0013 aceptada parcialmente)

- Formulario de sugerencias reutilizable en un diálogo modal accesible (foco
  atrapado, Esc, foco devuelto al acceso): tipo, mensaje de 10 a 2000
  caracteres, correo opcional y contexto visible y opcional (vista, filtros por
  nombre y estación; nunca la ubicación ni el texto buscado). Estados de envío,
  éxito y error. Envía el mismo texto normalizado que valida el Worker (Unicode
  en NFC y contado por puntos de código) y un contexto ya recortado a sus límites,
  así que el servidor no rechaza por tamaño lo que el formulario acepta. Si
  Turnstile no carga o falla, lo explica y ofrece reintentar sin perder lo
  escrito.
- Accesos en la cabecera («Sugerencias»; en móvil, icono con nombre accesible),
  al pie del panel y en la ficha de cada gasolinera, con su identificador.
  **Ocultos** mientras el build no reciba la URL del servicio y la clave de
  Turnstile.
- Worker independiente `workers/feedback` (desactivado, sin desplegar ni
  recursos creados): validación con el contrato compartido, Turnstile
  verificado en el servidor (acción, dominio y tiempo máximo) antes de tocar D1,
  campo trampa, límite de envíos atómico en D1 que no se supera con envíos
  simultáneos, y purga horaria: sugerencias 365 días, correo 180 días y registro
  seudónimo 24 h, cada uno borrado como mucho una hora después de su plazo (más
  7 días de Time Travel). Los intentos rechazados no consultan D1. No modifica
  el Worker de rutas ni sus cuotas; comparte con él la cuota diaria de
  peticiones de la cuenta (riesgo descrito en la ADR).
- `AGENTS.md` admite D1 exclusivamente para las sugerencias. La ADR 0013 recoge
  la consulta y la eliminación desde Cloudflare sin panel propio, y el texto de
  privacidad propuesto, que se publicará al activar el servicio.

### Añadido (pantalla de carga del mapa)

- Pantalla de carga en la portada, incluida en el HTML estático con su CSS
  crítico. El indicador es el propio icono de FuelShift: el trazo del símbolo es
  la barra de progreso. Debajo, el logotipo, una línea de estado por fase
  («Cargando precios de carburantes», «Cargando puntos de recarga», «Preparando
  el mapa», «Todo listo») y los pasos Gasolineras · Cargadores · Mapa.
- Progreso real, sin temporizadores ni cifras en pantalla. El trazo avanza solo
  cuando termina algo: cada provincia de carburantes (de las del manifiesto), el
  índice de recarga o el mapa base. Mientras el paso en curso no es medible, se
  queda quieto; la actividad la indican el destino que late y el paso activo.
  Antes de hidratar, un tramo recorre la ruta solo con CSS.
- Espera a la base mínima de la primera vista (gasolineras de todas las
  provincias, índice de recarga y mapa base). Si todo cargó bien y la pantalla
  llegó a verse, cierra con el punto verde (rebote y onda) y funde 400 ms
  después. Con provincias fallidas o algún paso no disponible no hay «Todo
  listo» ni punto verde: indica «Carga incompleta» y marca el paso como
  incompleto.
- Solo aparece si la carga supera 300 ms y, una vez visible, dura al menos
  700 ms, cierre incluido. A los 8 s avisa de la espera y ofrece entrar; a los
  20 s entra igualmente y lo pendiente sigue cargando con su aviso. Sin
  carburantes ni cargadores ofrece «Reintentar»; con cargadores disponibles, el
  fallo de carburantes sigue siendo un aviso que no tapa el mapa. Fallos de
  recarga o del mapa base no bloquean; su paso se marca como no disponible.
  Los plazos cuentan desde el primer pintado, no desde la hidratación. Si
  JavaScript no llega a hidratar, el CSS de la pantalla la retira a los 20 s.
- Accesible: avance en `aria-valuenow` solo cuando es medible, estado
  anunciado y pasos con su estado para lectores de pantalla. Con movimiento
  reducido, sin latido, onda ni rebote. Oculta sin JavaScript.
- Marcas de rendimiento `fuelshift:base-lista`, `fuelshift:pantalla-retirada`
  (al empezar el fundido por cualquier motivo, cuando la aplicación deja de
  estar inerte) y `fuelshift:mapa-utilizable` (retirada y con la base lista; no
  llega si se entra sin esperar y la base no termina), registradas por
  `e2e/rendimiento.spec.ts`.

### Cambiado (contadores del mapa energético)

- El panel distingue el avance de carga de gasolineras («Gasolineras: X de 52
  provincias») del total nacional, que solo se muestra con la carga completa
  («N gasolineras en España»). Una carga con provincias fallidas se rotula
  como datos parciales. Los cargadores se cuentan como emplazamientos del índice
  nacional («N emplazamientos de recarga en España»); las cifras salen del
  dato publicado.

### Documentación

- README centrado en producto, demo, arquitectura y retos técnicos; instalación y
  comprobaciones reunidas en una guía local. Índice documental reorganizado,
  estados de implementación separados del despliegue y procedimientos actualizados.
- Simplificadas las guías de desarrollo asistido y ECC, conservando agentes, skills,
  garantías y evidencias históricas. Ejemplos E2E con salida nueva fuera del repositorio.

### Corregido

- Tarifas personalizadas: los importes se editan como texto y se validan al
  guardar, con coma o punto. Antes, escribir «0,» o «0,40» perdía caracteres.
- Estrategia eléctrica económica: entre compras que difieren como mucho 0,50 €
  del mínimo estricto, elige la más rápida y con menos recargas, y muestra el
  mínimo estricto cuando es otra alternativa (ADR 0012). Se rotula
  «Económica» para no presentar una opción más cara como la más barata.
  El motor conserva todas las rutas completas no superadas en tiempo, compras
  y paradas para no perder la económica cuando no es la más rápida ni la más
  barata de su número de paradas.
- Los importes de las tarifas solo admiten cifras con una coma o un punto; se
  rechazan formatos como «0x1A» o «1e1». El error de cada importe queda ligado
  a su campo.
- El mensaje de confirmación eléctrica acompaña solo a la alternativa
  confirmada: al cambiar de estrategia ya no aparece sobre una estimada.
- Límites de uso diferenciados: límite temporal de búsquedas, cuota diaria del
  servicio y presupuesto del cálculo o de sus confirmaciones. El presupuesto
  local ya no se presenta como cuota agotada. Sin cambios de cuotas ni del Worker.
- Textos del planificador eléctrico más sencillos, con los mismos supuestos,
  límites y procedencias.

- El planificador eléctrico rechazaba el catálogo RIPREE publicado («El detalle
  eléctrico no corresponde al índice»): comparaba con igualdad exacta las
  coordenadas del índice, redondeadas a 5 decimales, con las completas del
  detalle provincial. Ahora admite media unidad de la última cifra del índice y
  sigue usando las coordenadas del detalle para las rutas.

### Añadido (planificador único; ADR 0011, PR 6)

- Selector de combustión o electricidad en Rutas, conservando ambos perfiles
  locales y las preferencias heredadas sin convertir unidades.
- Configuración eléctrica sencilla y avanzada, autonomía hasta reserva, carga AC
  voluntaria (inicialmente apagada salvo vehículo exclusivamente AC), curva DC y
  tarifas personales por conector, operador o ámbito general.
- Estrategias, recargas numeradas y gráfico SVG de batería dentro del mapa,
  columna y hoja móvil existentes. Geometría confirmada separada de batería,
  carga y costes estimados; precio y disponibilidad desconocidos explícitos.
- Catálogo RIPREE bajo demanda con generación y procedencia conservadas.
  Cálculo eléctrico en un hilo de navegador, sin nuevos servicios ni dependencias.
  Los cambios de parámetros retiran resultados y confirmaciones anteriores.

### Añadido (optimizador eléctrico; ADR 0011, PR 5)

- Selección compatible con cobertura espacial e identidades conservadas, grafo
  de progreso y etiquetas Pareto con objetivos de carga del 1 % y balance continuo.
- Estrategias rápida, equilibrada dentro de 900 s y económica condicionada a
  tarifas suficientes; máximo cuatro paradas y quince candidatos evaluados.
- Validación con el contrato de rutas existente y recálculo de energía con legs
  reales, sin confundir carretera confirmada con carga o disponibilidad reales.
- Reutilización del coordinador, cancelación y libro de créditos compartidos,
  con 70 créditos y dos validaciones por plan. Sin interfaz ni servicios nuevos.

### Añadido (dominio eléctrico puro; ADR 0011, PR 4)

- Modelo validado de batería útil, consumo desde batería, SOC y reserva, con curvas
  AC/DC independientes. DC integra el descenso configurable y sus cruces con los
  límites de potencia; calibra opcionalmente con el tiempo 10–80 % del usuario.
- Sesiones estimadas con energía suministrada, almacenada, pérdidas y tiempos
  separados, rendimiento del 90 % y 180 s por parada sin duplicidades.
- Compatibilidad sobre el mismo conector, conservación de identidades y estados
  1.1.0/1.2.0, exclusión de potencias incoherentes y AC desactivado por defecto
  salvo vehículos declarados solo AC.
- Tarifas personalizadas por conector, operador y generales, con tratamiento de
  ambigüedades, impuestos y cargos desconocidos. Sin precio suficiente no se
  certifica coste comparable. No se modifica RIPREE ni se activa REVE.
- Sin optimizador, UI, nuevas APIs, dependencias, infraestructura o presupuesto.

### Cambiado (preparación de la promoción RIPREE 1.2.0)

- `update-ripree.yml` selecciona explícitamente `--schema-version 1.2.0` para la
  siguiente ingesta autorizada tras incorporar esta PR a `main`. La CLI mantiene
  su valor por defecto 1.1.0. No se ejecutan workflows ni se publica desde esta tarea.
- Se mantienen validación, presupuestos, respaldos, recuperación y protección N1.
  El rollback selecciona 1.1.0 con una descarga nueva válida y conserva los lectores
  duales; la regresión comprueba que candidatas antiguas o corruptas no sustituyen
  el conjunto 1.2.0 válido. Sin cambios en REVE, Worker, cuotas o coste operativo.

### Añadido (productor de recarga 1.2.0, sin promoción; ADR 0011, PR 3)

- El pipeline sabe publicar el contrato 1.2.0 con `power_consistency` en cada conector:
  - `consistent` o `inconsistent` solo en DC con tensión e intensidad;
  - `unverified` en AC, sin datos o con un cero.

  El estado forma parte de la clave de los grupos del índice. Valores oficiales,
  identificadores, fechas y procedencia no cambian.

- La regla se calcula con aritmética exacta, igual que los lectores. Antes de
  publicar 1.2.0 se recalcula sobre los textos escritos y se comprueban los grupos
  del índice.
- La CLI `publicar` admite `--schema-version` y conserva `1.1.0` por defecto.
  En esa entrega el workflow aún no seleccionaba 1.2.0; la promoción quedaba para
  una PR posterior autorizada por el propietario.
- Salidas exactas del productor 1.1.0 y 1.2.0 en `pipeline/tests/fixtures/recarga-productor/`.
  Pytest las regenera byte a byte y las pruebas de scripts recorren con ellas
  validación, preparación, recibo, vigilancia y recuperación.
- Procedimiento de promoción y rollback, con la medición sobre la exportación real
  del 3 de diciembre: 25,1 MB en 1.2.0 frente a 23,4 MB en 1.1.0, y un snapshot de
  33,2 MB, dentro de 32/64 MiB.

### Corregido (productor de recarga)

- `power_inconsistent` deja de depender de la precisión de 28 cifras de `Decimal`.
  El propietario aprobó el 7 de diciembre de 2026 esta diferencia semántica también
  en 1.1.0: determinados valores límite, incluso con 28 cifras significativas o menos,
  pueden cambiar el booleano, los grupos del índice y los hashes al eliminar el
  redondeo de operaciones intermedias. Se mantienen los esquemas, la serialización
  heredada y los validadores; no se garantiza identidad universal byte a byte ni
  equivalencia semántica absoluta con el productor anterior. La medición local de
  la exportación del 3 de diciembre y las fixtures anteriores sí registraron igualdad
  byte a byte para sus entradas concretas. No se reescriben publicaciones ni respaldos.

### Añadido (contrato de recarga 1.2.0, solo lectores; ADR 0011, PR 1)

- Esquemas `charging-*.v1.2` y ejemplo sintético `contracts/examples/recarga-1.2/`. Cada
  conector lleva `power_consistency` (`consistent`, `inconsistent` o `unverified`) y cada
  grupo del índice lo añade como sexto elemento. Los esquemas 1.1.0 no cambian.
- El validador, el preparador, el publicador, los respaldos y la vigilancia aceptan 1.1.0 y
  1.2.0, cada una con sus esquemas exactos. Se rechazan las versiones desconocidas, las
  mezclas de versiones o generaciones y los estados que contradicen tensión × intensidad.
  En 1.2.0 una intensidad cero es dato insuficiente y solo admite `unverified`.
- La caché de detalles provinciales separa versiones de contrato con la misma generación y
  comprueba cada resultado guardado o compartido contra el índice de quien lo pide.
- La web lee ambas versiones. Los datos 1.1.0 se adaptan solo en memoria
  (`true → inconsistent` y `false → unverified`) y no se reescriben bytes, hashes,
  generaciones ni fechas. El productor sigue publicando 1.1.0 y el mapa no cambia.

### Añadido (automatización RIPREE, desactivada)

- Ingesta diaria independiente a las 05:17 UTC, entrega validada al publicador único
  de Pages y recuperación completa por fuente, sin activar `RIPREE_ENABLED` ni REVE.
- Validación de procedencia, esquemas, hashes, tamaños y generaciones; conservación
  de fechas, estadísticas e históricos ante fallos independientes.
- Recibo público y comprobación posterior de todos los archivos. Respaldos temporales
  de tres días, presupuestos de almacenamiento y protección de `workflow_run`.
- Vigilancia de recarga y guía de activación, coste cero y recuperación en
  [automatización RIPREE](docs/ripree-automation.md).

### Cambiado (orquestación compartida del planificador; ADR 0011, PR 2)

- La ruta base, las matrices del corredor, el ajuste al presupuesto de créditos, la
  confirmación de itinerarios, la cancelación y la cola de validaciones pasan a módulos
  comunes de `src/domain/trip-plan/`. El motor de combustión los usa sin cambiar su API,
  sus resultados ni las consultas y créditos de cada plan.
- Entrada del planificador discriminada por vehículo, con unidades separadas para
  combustión y electricidad. El motor eléctrico se declara no disponible: no consulta
  rutas ni devuelve itinerarios, y la interfaz no cambia.
- Los vehículos guardados sin tipo de energía siguen leyéndose como combustión y su
  formato no cambia; un registro de otra energía no se reinterpreta.

### Añadido (mapa energético unificado, ADR 0010)

- Gasolineras y puntos de recarga RIPREE en el mismo mapa, con una sola fuente agrupada: los
  grupos cuentan ambos tipos y los cargadores se distinguen por forma, icono y tres violetas
  según la potencia máxima.
- Botones para mostrar u ocultar cada tipo, con su recuento. Filtros propios de recarga
  (operador, conector, corriente y potencia mínima, que se cumplen en un mismo conector), que
  nunca ocultan las gasolineras. Búsqueda común y local; la dirección solo se geocodifica con
  Intro o «Buscar».
- Lista de cargadores y ficha con operador, potencia, conectores, horario, cada punto de
  recarga y fuente con fecha. Precio y disponibilidad figuran como «no informados», con su
  motivo.
- Elección entre instalaciones que comparten coordenadas, sin fusionarlas.
- Contrato de recarga 1.1.0: índice nacional `recarga/index.json` y `generation` común en
  manifiesto, índice y provincias. El detalle se descarga por provincia al abrir una ficha,
  con una caché de cuatro provincias. Si cambia la publicación, el índice se recarga una vez.
- `npm run data:prepare-charging` valida generación, hashes, rutas, provincias y recuentos
  antes de copiar el conjunto a `public/data/recarga/`. La publicación automática irá en otra
  PR.
- Potencias DC incoherentes (declaradas por encima de tensión × intensidad): el pipeline las
  marca en el detalle (`power_inconsistent`) y en el índice (quinto elemento de cada grupo).
  La web las muestra como «potencia declarada» con aviso en la lista, el marcador, el tooltip
  y la ficha. No cuentan para el filtro de potencia mínima ni para ordenar por potencia. El
  valor oficial no se corrige.
- E2E del mapa energético con datos simulados y medición de rendimiento bajo demanda
  (`RENDIMIENTO=1`).

### Corregido (revisión independiente del mapa energético)

- Un cambio de publicación ya no descarga la provincia dos veces ni muestra un error que luego
  se corrige; la recarga del índice es una por ficha.
- Un fallo de los precios de carburantes ya no tapa el mapa si hay cargadores disponibles.
- El botón «Cargadores» mantiene su recuento cuando el tipo está oculto, como el de
  gasolineras.
- La preparación local solo sustituye una carpeta `recarga` y contrasta provincias, versión
  del índice e identificadores repetidos. El pipeline también contrasta las provincias del
  índice con el manifiesto.

### Corregido (segunda revisión independiente)

- La preparación de `recarga/` ya no sigue enlaces ni junctions de Windows: comprueba las
  rutas físicas del origen, el destino y sus carpetas intermedias antes de cada renombrado o
  borrado.
- La validación compartida (`scripts/charging-dataset.mjs`) comprueba los tres esquemas,
  versiones, tamaños, hashes, recuentos, generación y la correspondencia completa del índice
  con el detalle antes de sustituir el último conjunto válido.
- Editar el buscador descarta una búsqueda de direcciones pendiente: una respuesta antigua ya
  no aparece.
- La lista de gasolineras es una lista semántica, como la de cargadores.

### Añadido (integración visual del planificador de varias paradas)

- Rutas integra el motor de varias paradas (`src/domain/trip-plan/`):
  - estrategias más rápida, equilibrada (por defecto) y más económica sobre la misma ruta;
  - itinerario cronológico con paradas numeradas: litros, precio, coste, desvío, tiempo
    parado y combustible al llegar y al salir;
  - totales de conducción, desvíos, paradas y ahorro frente a una referencia comparable;
  - gráfico SVG propio del nivel del depósito y la reserva a lo largo del viaje;
  - deslizador del tiempo extra aceptado y cambios del vehículo recalculados en local, sin
    consultas;
  - aviso configurable de repostajes de menos de 10 L, con la alternativa más barata sin
    ellos y lo que cuesta de más;
  - confirmación bajo demanda con la ruta real por todas las paradas (`vias` y `legs`, ADR
    0008), con estados «Estimado», «Confirmado», «Pendiente de confirmar» e «Inviable»;
  - marcadores, itinerario y alternativas sincronizados;
  - enlaces para abrir el itinerario en Google Maps y Waze.
- Vehículo de Rutas con depósito, consumo, reserva mínima y nivel al salir. Los textos de
  energía salen de un vocabulario común, para reutilizar los componentes en el futuro
  planificador eléctrico sin mezclar algoritmos.
- Control para encuadrar la península y Baleares, Baleares, Canarias, Ceuta o Melilla, igual
  en Mapa y Rutas.
- [`DESIGN.md`](DESIGN.md): sistema de diseño compartido y auditoría con Hallmark (herramienta
  de desarrollo, no dependencia).

### Cambiado (navegación y paneles)

- Los mapas de Mapa y Rutas se navegan libremente, también fuera de España: sin `maxBounds`,
  zoom mínimo 2 e inercia más larga. España sigue siendo el encuadre inicial. La cobertura de
  datos y del servicio de rutas no cambia.
- Rutas en escritorio: buscador y panel del viaje en una sola columna a la izquierda; el
  buscador se recoge tras calcular, con acceso directo al vehículo. En móvil, el encuadre
  inicial deja España a la vista bajo el buscador.
- Los controles de zoom del mapa principal pasan al mismo componente que Rutas y se muestran
  también en móvil.
- El mapa principal conserva «Cerca de mí»; «Durante un viaje» se sustituye por un acceso a
  Rutas, que centraliza la planificación. Desaparece el traspaso de direcciones por el
  almacenamiento de la sesión.
- Política de privacidad: paradas enviadas al confirmar, enlaces de navegación externos,
  datos del vehículo y retirada del traspaso por la sesión.

### Corregido (revisión independiente)

- El ahorro se muestra como «Ahorro estimado» siempre que el itinerario o la referencia usen
  tramos aproximados, también con el itinerario confirmado.
- El aviso de repostajes pequeños ya no promete eliminarlos todos: la alternativa propuesta
  tiene menos (o ninguno, y entonces lo dice). Es un aviso con umbral fijo de 10 L,
  desactivable, que no cambia el cálculo.
- Créditos de la cartografía visibles y enlazados en las tres posiciones de la hoja móvil:
  con la hoja abierta van en su cabecera; el control de MapLibre quedaba tapado por los
  controles o el buscador recogido.
- Asa de la hoja de 44 px y textos del gráfico de 11 px como mínimo (DESIGN.md).
- Un resultado nuevo encuadra el mapa una sola vez, cuando el panel ya ocupa su sitio; durante
  el cálculo España no se reencuadra.
- Aviso de cobertura incompleta si alguna provincia no se descarga: el plan solo compara las
  gasolineras cargadas.

### Pruebas

- `e2e/routing-mock.ts` admite `vias` con un leg por tramo, el Worker anterior a la ADR 0008
  (`legacyWorker`) y fallos solo al confirmar (`validationScenario`).
- E2E nuevas para una y varias paradas, estrategias, recálculo local, confirmación, Worker
  anterior, sincronización mapa–itinerario, columna de escritorio, encuadre inicial móvil,
  navegación libre y encuadre de territorios en ambos mapas.

### Añadido (datos de recarga eléctrica, ADR 0009)

- Ingesta del catálogo oficial RIPREE de MITECO (CC BY 4.0) en `pipeline/src/fuelshift_data/charging/`:
  emplazamientos, EVSE y conectores con validación estricta de columnas, horarios, potencias y
  provincias, controles de calidad y publicación transaccional en `recarga/`
  (`python -m fuelshift_data.charging publicar`). No se publica todavía en la web.
- Cliente y sincronización de la API externa de REVE (Red Eléctrica) para tarifas por conector
  y estado operativo, **desactivados**: consultar o publicar datos de REVE requiere
  `FUELSHIFT_REVE_ENABLED=true` y autorización del propietario.
  - Cuota persistente: 4 peticiones por URL y 900 por hora, por debajo de los límites
    publicados; 5 por ejecución hasta confirmar el rol de la clave; los 429 se recuerdan.
  - Sincronización incremental y reanudable con cerrojo exclusivo (recupera los abandonados).
  - Bloqueo hasta revisión, sin reintentos indefinidos, si una página falla 3 veces (contrato)
    o 10 (red, 5xx), o si un recorrido completo llega vacío, incompleto, con muchos rechazos o
    con una caída del 20 %; comando `desbloquear-reve` y opción `--aceptar-caida`.
  - Códigos de salida 0, 1, 3 (revisión) y 75 (transitorio) para automatizaciones.
  - La clave no aparece en mensajes, causas encadenadas, tracebacks, estado ni salidas, y no
    se siguen redirecciones.
  - Tarifas completas: decimales exactos, IVA ausente distinto de 0 %, restricciones, campos
    OCPI `type`, `min_price`, `max_price` y textos alternativos; un campo desconocido invalida
    la tarifa. Se distinguen tarifas vigentes, futuras y caducadas, y el estado de tarifa de
    cada EVSE (comunicada, sin tarifa, caducada, ambigua o desconocida).
  - Cruce inequívoco: no se publican tarifas ni estado de EVSE ambiguos en REVE.
- Contratos `charging-manifest` y `charging-province` con ejemplos sintéticos, atribuciones
  separadas (CC BY 4.0 con las modificaciones para RIPREE; uso no comercial para REVE),
  pruebas sin red y la guía [`docs/movilidad-electrica.md`](docs/movilidad-electrica.md).

### Cambiado (identidad visual)

- Nuevo logotipo de FuelShift en la cabecera, el README y la tarjeta para compartir. Fuentes en
  `brand/`; favicon, iconos de app, manifiesto web y `og-image.png` estáticos en `public/`.

### Cambiado (documentación)

- README reorganizado: estado de cada funcionalidad (publicada, implementada pendiente de
  integración o planificada), arquitectura, fuentes y licencias, automatización, coste y
  roadmap. Los detalles técnicos remiten a `docs/`.

### Añadido (motor de varias paradas)

- Motor determinista de repostajes de varias paradas para vehículos de combustión
  (`src/domain/trip-plan/`):
  - programación dinámica exacta con frontera de Pareto (coste, tiempo y paradas) y estados de
    combustible del lema de Khuller, Malekian y Mestre;
  - estrategias más rápida, equilibrada (15 min por defecto) y más económica;
  - cantidades, combustible y autonomía en cada parada;
  - ahorro frente a una referencia sin optimizar precios;
  - validación bajo demanda con los legs reales y estados estimado, validado, superado,
    inviable, no evaluado y sin presupuesto;
  - recálculo local sin consultas y deduplicación por contenido.
  - Lo comprueban dos oráculos independientes: litros enteros y programación lineal con
    decimales.
- Worker de rutas (ADR 0008):
  - `/v1/route` admite hasta 4 paradas (`vias`) y devuelve `legs[]`, con validación de
    duplicados, separación y zigzags; `via` sigue funcionando;
  - el cliente añade `routeThrough`.

### Cambiado (Worker de rutas)

- Reparto del presupuesto diario: ruta 300 → 450 y matriz 1800 → 1650, sin cambiar el total
  de 2400 créditos.
- Matriz y ruta reservan antes de llamar el recargo por distancia estimado (línea recta × 1,35)
  y liquidan el máximo entre lo reservado y lo real, sin devoluciones.
- Los límites por visitante no cambian.

### Cambiado

- Mapa en móvil con más espacio útil: hoja inferior más baja, leyenda junto a la escala
  y abierta hacia arriba, sin botones de zoom (se amplía con el gesto) y sin giro ni
  inclinación del mapa. La página ya no se desplaza al arrastrar.
- La hoja inferior del mapa en móvil se abre y se cierra arrastrándola, además de
  tocando su asa.
- La leyenda móvil muestra siempre el nombre completo del combustible.
- Dependabot deja de proponer saltos de versión mayor; se revisan a mano.

### Añadido

- Sección **Rutas** (`/rutas/`) en la navegación principal: mapa a pantalla completa con
  buscador flotante de salida y destino (ubicación opcional e intercambio), vehículo en un
  diálogo guardado solo en el navegador, trazado con contorno y gasolineras numeradas por
  ahorro neto. Panel del viaje flotante y plegable en escritorio y hoja de tres posiciones en
  móvil (gesto, asa y teclado). El encuadre deja el recorrido fuera de los paneles. Reutiliza
  el cálculo de una parada de «Durante un viaje» y el mismo Worker, sin cambiar su contrato.
- «Planificar el viaje completo en Rutas» desde el panel del mapa: traslada vehículo y
  direcciones por la sesión del navegador, no por la URL.
- Pruebas E2E con `@playwright/test` (Chromium y WebKit, escritorio y móvil) sobre un build
  con el servicio de rutas simulado (`npm run build:e2e`, `npm run test:e2e`), y capturas de
  revisión bajo demanda. Research y decisiones en `docs/rutas-research.md`.
- Confirmación escrita de Geoapify (27 de noviembre de 2026): el plan Free no genera cargos al
  superar la cuota (responde con HTTP 429), admite el uso público en producción y aplica su DPA
  estándar. El Worker de rutas se activa con
  `GEOAPIFY_CHARGE_GUARANTEE = "confirmada-por-escrito"` y un único presupuesto de 2400
  créditos por cada 24 h; los valores de `wrangler.toml` siguen desactivados (ADR 0007).
- Página `/privacidad/` con el tratamiento real de datos (Cloudflare, Geoapify, OpenFreeMap,
  ubicación, seudónimos y plazos), enlazada desde el mapa, el panel de repostaje, el
  comparador, las estadísticas y la página 404, con la identidad y el contacto del responsable
  del tratamiento.
- Atribución con el texto exacto «Powered by Geoapify | © OpenStreetMap contributors» junto a
  las sugerencias de direcciones, la dirección elegida y los resultados de rutas.
- Workers Logs desactivado en el Worker de rutas para no registrar las direcciones buscadas.
- Correcciones finales de rutas: diario persistente de liquidaciones y pausas,
  bloqueo ante deuda sin reconciliar, matrices contabilizadas y reintentadas por
  separado, límite global de llamadas por segundo y borrado mediante alarma.
  Geometría real bajo demanda para una sola estación, con caché, cancelación y
  contraste frente a las distancias del ahorro. Proveedores aún desactivados.
- Next.js y sus paquetes relacionados actualizados de 16.4.3 a 16.4.6 por seguridad;
  sin actualizaciones de dependencias ajenas a Next.js.

- Motor de repostaje por carretera: contrato común de rutas, adaptador de Geoapify,
  preselección de estaciones, ahorro bruto y neto frente a una estación
  de referencia, desvíos durante un viaje y GeoJSON para el mapa.
- Paneles «Cerca de mí» y «Durante un viaje»: supuestos de cantidad y consumo, búsqueda
  de direcciones bajo demanda, ahorro bruto, coste del desplazamiento y ahorro neto,
  cambio de referencia sin nuevas peticiones, ruta y gasolineras numeradas en MapLibre,
  y estados de carga, error, cuota agotada y servicio desactivado. Conectados al Worker
  mediante `NEXT_PUBLIC_ROUTING_URL` y `connect-src`.
- Worker de rutas en Workers Free, con consultas desactivadas (ADR 0007 aceptada):
  presupuesto global persistente y atómico en Durable Object SQLite con reserva previa y sin devoluciones,
  límites por visitante y globales, validación estricta, interruptores de emergencia y
  política fail-closed. Matriz y ruta quedan bloqueadas mientras no exista garantía
  escrita de Geoapify de ausencia de cargos, porque su recargo por distancia no tiene
  cota verificable antes de la petición.

- Metodología reducida de desarrollo asistido por IA, tres perfiles especializados
  para Codex y Claude Code y dos skills de FuelShift, con control humano de Git.

- Dependabot mensual para npm, Python y GitHub Actions, con actualizaciones agrupadas; la CI
  admite sus ramas `dependabot/`.

### Retirado

- Modo de activación provisional del Worker de rutas (`provisional-sin-confirmacion`) y su
  presupuesto reducido de 300 créditos: la excepción terminó con la confirmación escrita de
  Geoapify. Ese valor vuelve a bloquear matriz y ruta.

## [1.1.0] — 2026-11-16

### Añadido

- Histórico oficial de MITECO en `/estadisticas`, independiente del diario: muestras
  mensuales desde enero de 2007 de gasolina 95 E5, 98 E5 y gasóleo A, para España
  y los 52 ámbitos provinciales. Gráfico responsive con tooltip, teclado y recuentos;
  periodos según cobertura, precios inicial/final y variación, con huecos explícitos.
- Pipeline Python reproducible con caché, consultas secuenciales acotadas, reintentos,
  deduplicación, procedencia por muestra y publicación atómica de JSON por ámbito y combustible.
- Actualización mensual incremental con persistencia en artefactos y recuperación de la
  última copia publicada. Integrada con el despliegue gratuito existente, con validación
  de los archivos del build y bloqueo ante pérdidas, conflictos o datos corruptos.
  Activación tras el merge mediante `MITECO_MONTHLY_ENABLED=true`, sin secretos nuevos.
- Contrato y pruebas locales del histórico mensual; documentación de la API realmente
  verificada, metodología y limitación del histórico individual de estaciones.

### Cambiado

- Rediseño visual de mapa, comparador y estadísticas: fuente local, leyenda de colores de
  estaciones, mapa provincial y controles segmentados, adaptados a escritorio y móvil (#39).
- Refuerzo de las cabeceras de seguridad y auditorías de rediseño y seguridad documentadas (#39).
- README con capturas actualizadas de la web publicada (#40).

## [1.0.0] — 2026-11-15

Primera versión pública estable. Reúne todo lo fusionado en `main` desde el 11 de octubre de
2026 y las correcciones de preparación de la versión.

### Añadido

- Ingesta reproducible del conjunto nacional de estaciones terrestres de MITECO, con validación,
  controles de calidad y publicación transaccional que conserva el último conjunto válido (#3).
- Mapa de gasolineras con datos reales, búsqueda, filtros por combustible, marca y precio,
  ordenación por precio o distancia y geolocalización opcional (#4).
- Ranking por precio en la zona visible o en todos los resultados, y ficha de estación con
  todos los precios comunicados (#5).
- Logotipos verificados de las marcas de carburantes (#6).
- Despliegue estático en Cloudflare Pages Free con comprobación de MITECO cada cuatro horas (#7,
  #8).
- Comparador de gasto energético de gasolina, diésel y eléctrico, con enlace desde la ficha de
  una estación (#9).
- Mapa de calor continuo de precios con escala nacional estable por combustible (#11, #12).
- Página de estadísticas: medias nacional y provincial, mínimos, máximos y provincias más barata
  y más cara (#13).
- Histórico diario automático en la rama de datos `data/historico`, activo desde el 19 de
  octubre de 2026 (#16).
- Contrato de datos en JSON Schema compartido por el pipeline y la web (#20).
- Comprobación con ESLint de las fronteras entre capas de `src/` (#21).
- Registro de decisiones de arquitectura en `docs/decisions/` (#22).
- Página 404 en español, metadatos Open Graph y X, URL canónicas, imagen para compartir,
  `sitemap.xml` y `robots.txt` (#26).
- Cabeceras de seguridad en `public/_headers` (CSP, `X-Frame-Options`, `Permissions-Policy` y
  otras) (#27).
- Vigilancia horaria de producción con alertas por incidencia de GitHub: páginas, recursos,
  integridad y antigüedad de los datos, histórico y fallos seguidos de la ingesta
  (`docs/monitoring.md`) (#31).
- Capturas reales en el README y guía de operación, recuperación y rollback (#31).

### Cambiado

- Experiencia móvil: el mapa aparece tras la búsqueda y el combustible, los filtros avanzados se
  pliegan y el orden del teclado coincide con el visual (#24).
- Los precios muestran su unidad (€/L o €/kg) según los anexos vigentes de la Orden
  ITC/2308/2007 (Resolución de 5 de diciembre de 2025), en el mapa, las fichas y las
  estadísticas (#25).
- Documentación de publicación y de la versión 1.0.0 (#28, #32).
- Next.js 16.4.0 → 16.4.3, que corrige avisos de seguridad del servidor de Next (optimización de
  imágenes, Server Actions y `use cache`). La web es una exportación estática y no usaba esas
  funciones en producción (#31).
- Finales de línea LF fijados con `.gitattributes` para que formato y diff den lo mismo en Windows
  y en CI (#31).

### Eliminado

- Configuración de shadcn/ui sin uso (`components.json` y `src/components/ui/`) y un registro de
  pruebas de la fase inicial que ya no aportaba (#31).

### Corregido

- Validación de datos y cobertura de pruebas (#10).
- Estabilidad de las pruebas de hidratación y renderizado del mapa (#15).
- Una localidad vacía en los datos de MITECO ya no impide cargar su provincia (#20).
- En escritorio, la página ya no muestra una barra de desplazamiento fantasma (#24).
- Contraste insuficiente de los textos verdes y rojos, y el foco del teclado acompaña a la ficha
  al elegir una estación de la lista en pantallas estrechas (#25).

[Sin publicar]: https://github.com/jorgearcenic7/fuelshift/compare/v1.4.0...main
[1.4.0]: https://github.com/jorgearcenic7/fuelshift/releases/tag/v1.4.0
[1.3.0]: https://github.com/jorgearcenic7/fuelshift/releases/tag/v1.3.0
[1.2.0]: https://github.com/jorgearcenic7/fuelshift/releases/tag/v1.2.0
[1.1.0]: https://github.com/jorgearcenic7/fuelshift/releases/tag/v1.1.0
[1.0.0]: https://github.com/jorgearcenic7/fuelshift/releases/tag/v1.0.0
