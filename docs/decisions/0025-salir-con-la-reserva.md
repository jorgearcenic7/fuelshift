# 0025. Usar la reserva para llegar a la primera gasolinera

Estado: **Aceptada**. Propuesta el 1-1-2027 a petición del propietario y aceptada con la fusión de su PR. Solo afecta a los
vehículos de combustión.

## Contexto

La reserva era intocable en todo el viaje. Con 40 L de depósito, 10 L de reserva y 10 L al salir, el combustible
útil era cero: Rutas respondía «no llegas a ninguna gasolinera» en Oviedo, con decenas a pocos kilómetros y unos
180 km de autonomía real. Además, al bajar el nivel con un viaje ya calculado solo se miraban las gasolineras
elegidas para el nivel anterior.

## Decisión

- La reserva se respeta siempre que se pueda. Si con ella no se alcanza ninguna candidata, **solo el tramo hasta
  la primera parada** puede gastar parte.
- Entonces solo se consideran las gasolineras hasta 10 km más allá de la más cercana, por carretera, y nunca se
  baja de 1 L (o kg). No se apura la reserva para ahorrar.
- En esa parada se repone la reserva, y el resto del viaje y la llegada la cumplen como antes.
- La ficha avisa de cuánto queda al llegar a esa primera parada.
- Si se baja el nivel después de calcular y las candidatas que hay obligarían a usar la reserva, se pide volver
  a calcular para buscar otras más cercanas.

## Alternativas descartadas

- **Solo cambiar el mensaje**: seguiría sin ayudar justo a quien más necesita una gasolinera.
- **Ignorar la reserva en todo el viaje**: perdería su función.
- **Permitir gastarla sin límite de distancia**: el coste mínimo elegiría gasolineras baratas y lejanas.

## Consecuencias

Los 10 km y el litro son supuestos de FuelShift, no datos oficiales. No cambian las consultas, los límites ni el
Worker.
