# Planificador de rutas: research y decisiones

Research del 28 y 29 de noviembre de 2026 para la sección **Rutas** de FuelShift 1.2.0. Recoge
las referencias estudiadas, sus licencias, lo que se reutiliza (ideas o código) y las decisiones
aprobadas por el propietario. Las decisiones de arquitectura que cambien el Worker de rutas irán
en una ADR propia; aquí no se aprueba ninguna.

## Referencias funcionales

| Referencia                                                                                                  | Licencia                           | Qué se inspeccionó                                                                                                                                                                                          | Qué se adopta                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Pumperly](https://github.com/GeiserX/Pumperly) · [demo](https://pumperly.com/)                             | **AGPL-3.0-or-later** (no GPL-3.0) | `src/lib/refuel-planner.ts`, `src/app/api/route-detour/route.ts`, `src/lib/valhalla.ts`, `src/components/search/bottom-sheet.tsx` y `route-alternatives.tsx`; demo Madrid → Barcelona en escritorio y móvil | Solo ideas: programación dinámica por (paradas, estación, combustible); poda por tramos (más barata, menor desvío, más temprana, mayor alcance); motivos de inviabilidad tipados; hoja inferior de tres posiciones. **No se copia código**: AGPL no es compatible con la licencia MIT de FuelShift. Su infraestructura (Valhalla propio, PostgreSQL, Prisma) no cabe en 0 €/mes. |
| [GraphHopper Maps](https://github.com/graphhopper/graphhopper-maps) · [demo](https://graphhopper.com/maps/) | Apache-2.0                         | `src/layers/UsePathsLayer.tsx`, `src/App.tsx` (diseño en pantallas estrechas); demo con alternativas                                                                                                        | Patrones: ruta elegida gruesa encima y alternativas claras debajo; la selección por clic; encuadre que respeta el panel; tarjetas con duración y distancia. Usa OpenLayers, no MapLibre: no aporta código directo.                                                                                                                                                               |
| [Organic Maps](https://github.com/organicmaps/organicmaps)                                                  | Apache-2.0                         | `android/.../routing/` (`RoutingPlanController`, `RoutingBottomMenuController`, `ManageRouteController`)                                                                                                    | Separar la planificación de los puntos del menú inferior con el resumen; controles flotantes con jerarquía clara. Aplicación nativa: solo patrones.                                                                                                                                                                                                                              |
| Google Maps, Waze, A Better Routeplanner                                                                    | Propietarias                       | Documentación y conocimiento público; **no se abrieron en esta sesión**                                                                                                                                     | Patrones generales: alternativas en gris con duración; resumen siempre visible; en ABRP, combustible o carga al llegar y al salir de cada parada y tiempo partido en conducción y carga. Sin copiar recursos, marcas ni diseños.                                                                                                                                                 |

### Fallos observados en las referencias (a evitar)

- Pumperly, escritorio (1440 × 900): el encuadre de la ruta no tiene en cuenta el panel lateral y
  el origen queda tapado.
- Pumperly, móvil (390 × 844): la hoja a media altura tapa casi todo el trazado y el encuadre no
  sube la ruta.

FuelShift calcula el margen del encuadre midiendo buscador, controles y panel
(`src/domain/routes/map-padding.ts`) y vuelve a encuadrar al subir o bajar la hoja mientras la
cámara sigue el recorrido.

## Librerías evaluadas

| Librería                                                                                                                     | Licencia                             | Decisión                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [maplibre-gl-directions](https://github.com/maplibre/maplibre-gl-directions) 0.10.1                                          | MIT; compatible con `maplibre-gl` ^6 | **Descartada.** Pide rutas desde el navegador en formato OSRM y repite la petición en cada arrastre de un punto: se saltaría el Worker, su validación y el presupuesto de créditos.                                               |
| [react-modal-sheet](https://github.com/Temzasse/react-modal-sheet) 5.7                                                       | MIT                                  | **Descartada.** Necesita `motion` como dependencia. El gesto ya resuelto en `use-sheet-drag.ts` se ha generalizado a tres posiciones (`use-snap-sheet.ts`) con la lógica pura y probada en `sheet-snap.ts`.                       |
| [maplibre-agent-skills](https://github.com/maplibre/maplibre-agent-skills) (`maplibre-cartography`, `maplibre-tile-sources`) | MIT                                  | Consultadas como referencia, sin instalarlas. Se aplica: la ruta va **debajo** de las etiquetas del mapa base; contorno del mismo tono, más oscuro que el relleno; halo para separar del fondo; GeoJSON suficiente a esta escala. |
| [Playwright MCP](https://github.com/microsoft/playwright-mcp)                                                                | Apache-2.0                           | Ya disponible en el entorno de desarrollo; no se instala nada en el repositorio. Chrome DevTools MCP de ECC queda para rendimiento y Lighthouse.                                                                                  |
| `@playwright/test` 1.64.0                                                                                                    | Apache-2.0                           | **Añadida** como dependencia de desarrollo con autorización del propietario: misma versión que `playwright-core`, mismos navegadores.                                                                                             |

## Geoapify: lo que condiciona el diseño

Documentación consultada el 28 de noviembre de 2026 ([routing](https://apidocs.geoapify.com/docs/routing/),
[route matrix](https://apidocs.geoapify.com/docs/route-matrix/)):

- **No hay parámetro de rutas alternativas.** `type` admite `balanced`, `short` y
  `less_maneuvers`; cada valor exige otra petición (inferido, no documentado) y puede devolver el
  mismo trazado. Por eso las alternativas por carretera quedan **pospuestas** y no se confunden con
  las estrategias de repostaje sobre un mismo trazado.
- La respuesta GeoJSON incluye `legs[]` con distancia y tiempo entre paradas consecutivas, sin
  coste adicional: base para validar un itinerario con varias paradas.
- Coste: ruta = (puntos − 1) + `floor(distancia / 500 km)`; matriz = `max × min(…, 10)` +
  `floor(d / 500 km)` por **cada** celda devuelta. Máximo 1000 celdas por matriz.
- No publica reglas de caché para rutas: la caché sigue solo en memoria (ADR 0007).

### Consumo estimado por cálculo (propuesta, sin aprobar)

| Viaje                                       | Ruta base | Matrices (N candidatas) | Validación | Total |
| ------------------------------------------- | --------- | ----------------------- | ---------- | ----- |
| Sin repostar, 300 km                        | 1         | 0 (se omiten)           | 0          | ≈ 1   |
| Madrid–Barcelona, 620 km, 1 parada, N = 20  | 2         | 40 + ≈ 10               | 3          | ≈ 55  |
| A Coruña–Málaga, 1150 km, 2 paradas, N = 24 | 3         | 48 + ≈ 29               | 5          | ≈ 85  |

Con los límites actuales (ADR 0007) caben del orden de 20 a 35 planes al día en total y unos 3 por
visitante. El propietario **no ha aprobado** todavía redistribuir el presupuesto: antes del PR 2
se estudiarán preselección adaptativa, búsqueda progresiva según autonomía, reutilización de
matrices al cambiar el vehículo, recálculo local de estrategias, límites por plan y reserva previa
de créditos.

## Decisiones aprobadas para la sección Rutas

1. Sección independiente `/rutas/`; navegación Mapa · Rutas · Comparador · Estadísticas.
2. Mapa protagonista; buscador flotante de salida y destino; vehículo en un diálogo; panel del
   viaje flotante y plegable en escritorio y hoja de tres posiciones en móvil.
3. PR 1 reutiliza el motor de una parada (`findTripRefuel`) sin cambiar el Worker.
4. Estrategias del PR 2: más rápida (mínima duración total con paradas), más económica (mínimo
   coste con las restricciones) y equilibrada (máximo ahorro con un límite de tiempo adicional
   sobre el plan viable más rápido; 15 min por defecto, configurable). Sin valor monetario del
   tiempo sin autorización del usuario.
5. Planes estimados por FuelShift y planes validados con los `legs[]` reales del proveedor se
   distinguen siempre; ninguna solución aproximada se presenta como confirmada ni como óptimo
   global fuera del conjunto de candidatas evaluado.
6. Vehículos eléctricos: fuente prevista REVE, sin integrar hasta tener clave y condiciones de
   reutilización. El optimizador eléctrico necesitará otro algoritmo (curva de carga no lineal).

## Privacidad del traspaso desde el mapa

«Planificar el viaje completo en Rutas» (panel «Durante un viaje» del mapa) entrega vehículo y
direcciones elegidas por `sessionStorage`, no por la URL: nada queda en el historial, en
marcadores ni en la cabecera Referer. El planificador lo lee una vez, lo borra y lo descarta si
tiene más de 10 minutos. La ubicación actual no se copia. Los datos del vehículo se guardan solo
en `localStorage` del navegador. La página de privacidad lo explica.

## Pruebas en navegador y sus límites

- `npm run build:e2e` compila con el servicio de rutas apuntando a `https://rutas.e2e.test`
  (dominio reservado). `e2e/global-setup.ts` se niega a ejecutar si el build contiene la URL del
  Worker real; las pruebas abortan además cualquier petición a `workers.dev` o `geoapify.com`.
- `npm run test:e2e` cubre Chromium y WebKit en escritorio (1440 × 900) y móvil (390 × 844 en
  Chromium; iPhone 13 en WebKit, 390 × 664 visibles). Las capturas de revisión se generan con
  `CAPTURAS=1 npx playwright test e2e/capturas.spec.ts` en 1920 × 1080, 1440 × 900, 768 × 1024,
  390 × 844 y 375 × 667.
- **WebKit no es un iPhone.** No reproduce las barras dinámicas de Safari, el teclado virtual ni
  las áreas seguras (`env(safe-area-inset-*)` vale 0). El gesto táctil de la hoja solo se simula en
  Chromium (CDP). Queda pendiente una comprobación en un iPhone físico: hoja con la barra de
  Safari visible y oculta, teclado al buscar direcciones y franja inferior con el indicador de
  inicio.

## Cancelación, respuestas obsoletas y créditos (PR 1)

- Un cálculo son dos peticiones secuenciales al Worker: ruta directa y, después, las matrices de
  las candidatas. Cancelar aborta la petición en curso y descarta su respuesta. Si se cancela
  durante la ruta, **las matrices no llegan a pedirse** (el grueso de los créditos). Lo que el
  Worker ya haya enviado a Geoapify se cobra igualmente: abortar en el navegador no lo detiene.
- Cambiar salida o destino cancela el cálculo en curso o retira el resultado anterior, para no
  mostrar un viaje distinto del del buscador. Cambiar cantidad o consumo recalcula en local, sin
  consultas; cambiar de combustible pide volver a calcular.
- Corregido durante el desarrollo: «Cancelar» ocupaba el sitio de «Calcular». Al cancelar, React
  reutilizaba el elemento, que pasaba a `type="submit"` antes de la acción por defecto del clic y
  lanzaba un cálculo nuevo, con su gasto de créditos. Además, un doble clic cancelaba el cálculo
  recién pedido. Ahora «Calcular» se queda en su sitio con `aria-disabled` durante el cálculo, un
  segundo envío no hace nada y «Cancelar» es un botón aparte. Las pruebas E2E comprueban que tras
  cancelar no se piden matrices, que un doble clic hace un solo cálculo y que cambiar el destino
  durante el cálculo lo cancela.

## Mejoras no bloqueantes para el PR 3

- Marcadores: con muchas candidatas en una ciudad los círculos se solapan con el mapa alejado.
  Hoy solo se numeran las cinco mejores y la elegida; valorar agrupación o desplazamiento ligero.
- Atribución de MapLibre: se muestra desplegada al cargar y se recoge con el primer gesto, igual
  que en el mapa. En móvil ocupa ancho sobre el mapa hasta entonces.
- Hoja móvil en `half`: el contenido no se desplaza (decisión de diseño); revisar con usuarios si
  conviene permitirlo.
- Tableta (768 × 1024): el panel ocupa el ancho bajo el buscador; revisar la proporción cuando
  lleguen itinerario y estrategias.
- Prueba en un iPhone físico (Safari): barras dinámicas, teclado y áreas seguras.
- Las pruebas E2E no forman parte de CI todavía: necesitan los datos de MITECO en `out/data` y un
  build específico. Proponer un job aparte cuando se apruebe.
- `RefuelResults` (lista compartida con el mapa) muestra métricas del modo de una parada; el
  itinerario del PR 3 necesitará su propia ficha por parada.
- La CSP real (`public/_headers`) no se aplica en el servidor estático de pruebas: una regresión
  de `connect-src` o `worker-src` en `/rutas/` no se detectaría en E2E. Comprobarla tras el
  despliegue o con una prueba que sirva esas cabeceras.
- Fuera de CI, Playwright reutiliza un servidor que ya escuche en el puerto 4173; el build de
  pruebas y el bloqueo global de `workers.dev` y `geoapify.com` lo mitigan.
- La instancia de MapLibre se expone solo con `navigator.webdriver` para las pruebas; valorar
  condicionarla a una constante del build E2E.
