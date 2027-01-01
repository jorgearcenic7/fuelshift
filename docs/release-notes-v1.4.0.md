# FuelShift 1.4.0

[FuelShift](https://fuelshift.pages.dev/) mejora el planificador de rutas, deja más sitio al mapa en el
móvil y admite imágenes en Sugerencias. Esta versión reúne las PR #145 a #161 desde la 1.3.0.

## Rutas

- **Más mapa en el móvil.** El buscador empieza en una línea, «¿A dónde vas?», y crece por pasos.
- **Paradas que merecen la pena.** Ninguna propone menos de 10 L si hay alternativa. Con «Llenar el
  depósito en cada parada» se recalcula sin gastar consultas.
- **Salir con poco.** Si con la reserva intacta no se llega a ninguna gasolinera, propone una cercana y
  avisa de cuánto queda al llegar.
- **Tiempos más fieles.** Se retira el tráfico simulado, que alargaba los viajes. Los tiempos no cuentan
  atascos: en ciudad y en hora punta pueden ser mayores.
- **Más consultas.** 5 por minuto y 15 al día por persona. El presupuesto total no cambia.

## Mapa y estadísticas

- El mapa abre antes y responde al momento al filtrar. En el móvil, «Las más baratas cerca de mí» centra la
  zona y muestra el ranking.
- El histórico por estación permite ver 7, 14, 21, 28 y 90 días.
- Cambiar de periodo en Estadísticas ya no cierra la página.

## Sugerencias y privacidad

- Sugerencias admite hasta dos fotos o capturas, sin ubicación ni datos de la cámara. Se borran a los
  90 días.
- «Reportar un problema» en las fichas de gasolineras y cargadores.
- El recuento de uso es agregado y sin identificadores, y se puede rechazar en Privacidad. Cloudflare Web
  Analytics sigue requiriendo aceptación.

## Límites conocidos

- Las tarifas de REVE siguen desactivadas a la espera de confirmación.
- El mapa necesita un navegador con WebGL 2.
- Los recorridos automáticos de Rutas se ejecutaron en Chromium; Safari se revisa a mano.

[Registro de cambios](../CHANGELOG.md) · [Comparación con v1.3.0](https://github.com/jorgearcenic7/fuelshift/compare/v1.3.0...v1.4.0)
