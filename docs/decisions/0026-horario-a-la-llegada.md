# 0026. Horario de las gasolineras a la hora de llegada

Estado: **Aceptada**. Propuesta el 2-1-2027 a petición del propietario y aceptada con la fusión de su PR. Solo afecta a los
vehículos de combustión.

## Contexto

Rutas elegía las paradas por precio, desvío y autonomía, sin mirar el horario ni avisarlo. Con los datos del
26-12-2026, un sábado a las 0:10 constan cerradas 5.652 de 11.533 gasolineras. Saliendo con poco, parar en una
cerrada puede dejar a alguien tirado.

## Decisión

- Se sale «Ahora» o a la hora que se elija. La hora no se envía a ningún servicio.
- Antes de pedir los tramos se estima en local a qué hora se pasa por cada gasolinera y se descartan las que
  constan cerradas entonces o al final de un colchón: 20 minutos más lo que añaden los descansos recomendados.
- Un horario que MITECO no publica o no se entiende (506 gasolineras) no se descarta: la parada indica
  «horario sin confirmar».
- Cada parada muestra la hora de llegada, sin descansos, y su horario. Si al descansar ya habría cerrado, lo
  avisa.
- Si no queda ninguna abierta que sirva, se dice. No se propone una cerrada.
- Cambiar la hora de salida retira el resultado y pide volver a calcular.

## Alternativas descartadas

- **Mirar si está abierta ahora**: falla en cualquier viaje que cruce la hora de cierre.
- **Solo avisar**: seguiría eligiendo cerradas y habría que corregirlo a mano.
- **Excluir los horarios desconocidos**: dejaría fuera gasolineras que pueden estar abiertas.

## Consecuencias

De noche hay menos donde elegir y el viaje puede costar más. MITECO no indica festivos, y un surtidor automático
puede funcionar con la tienda cerrada. El número de consultas, los límites y el Worker no cambian.
