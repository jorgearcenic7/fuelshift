FuelShift 1.2.0 reúne carburantes y recarga en un mapa energético, añade el planificador de
rutas de varias paradas y renueva el comparador y las estadísticas: <https://fuelshift.pages.dev>.

## Novedades

- **Mapa energético**: gasolineras y puntos de recarga del catálogo oficial RIPREE en un
  mismo mapa, con búsqueda normalizada, filtros visibles, ranking con ámbito y fecha,
  favoritos guardados en el navegador y enlaces para compartir una instalación.
- **Rutas**: planificador de varias paradas para combustión y electricidad, con estrategias,
  itinerario numerado, evolución estimada del depósito o la batería y perfiles de vehículo
  guardados en el navegador.
- **Comparador**: modo personalizado que copia el consumo de un perfil de Rutas y estima la
  recarga en casa, pública o mixta con precios introducidos por la persona.
- **Estadísticas**: medias, extremos, diferencias territoriales y coste de un depósito de
  referencia, con el histórico diario de FuelShift y el mensual de MITECO por separado.
- **Sugerencias y privacidad**: formulario que solo carga Turnstile tras aceptarlo y analítica
  opcional con Aceptar y Rechazar al mismo nivel y retirada desde Privacidad.
- **Operación**: vigilancia que no confunde ejecuciones omitidas con una recuperación,
  dependencias actualizadas por avisos de seguridad y ensayo en sombra de los respaldos
  Geoportal y DGT, que siguen desactivados.

REVE permanece desactivado: no hay tarifas oficiales ni disponibilidad de recarga en tiempo
real. Los costes del comparador son estimaciones con los valores que introduce la persona.

La versión del código no indica la fecha de los datos: cada página muestra cuándo se
descargaron. Cambios completos en [CHANGELOG.md](../CHANGELOG.md).
