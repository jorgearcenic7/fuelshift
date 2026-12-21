# 0016. Tiempos de ruta: tráfico típico, perfil del trazado, repostaje variable y descansos

Estado: **Propuesta** (21 de diciembre de 2026). Se acepta al fusionar la PR que la
introduce. Amplía el contrato de `/v1/route` y la petición a Geoapify del
[intermediario de rutas](0007-intermediario-de-rutas.md); no cambia presupuesto,
límites ni coste por petición. Las ADR 0007 y 0008 no se reescriben.

## Contexto

Hasta ahora los tiempos de Rutas eran:

- conducción de Geoapify con el modelo por defecto, sin congestión (`free_flow`);
- tramos estimados entre estaciones con **velocidad uniforme** a lo largo del trazado,
  aunque la ruta mezcle ciudad y autovía;
- **5 minutos fijos** por repostaje, compre 5 o 60 litros;
- ningún descanso, aunque el viaje dure seis horas.

El tiempo final de un itinerario validado ya era el del proveedor, pero la elección de
paradas y la llegada estimada eran optimistas.

## Decisión

1. **Tráfico típico.** Ruta y matriz piden `traffic=approximated`, siempre el mismo
   valor (el visitante no lo elige). Geoapify reduce la velocidad en las vías que suelen
   congestionarse. No es tráfico en directo ni depende de la hora de salida. Comprobado
   el 21-12-2026: la [tabla de precios](https://www.geoapify.com/pricing-details/) y la
   [documentación de Routing](https://apidocs.geoapify.com/docs/routing/) no lo incluyen
   entre los parámetros con recargo (`avoid`, `route_details`, `elevation`,
   `optimize_stops`). La prueba del Worker que prohibía `traffic` pasa a exigir solo
   `approximated`; el resto de opciones con recargo siguen prohibidas.
2. **Perfil de tiempo del trazado.** La respuesta de Geoapify trae, sin `details` y sin
   recargo, el tiempo de cada paso (`legs[].steps[].time`) y su vértice final
   (`to_index`). El adaptador lo convierte en `timeline`: tiempo acumulado en vértices
   del trazado. `/v1/route` lo devuelve como campo **opcional**; los clientes anteriores
   lo ignoran. El corredor de combustión y el grafo eléctrico interpolan con él la
   posición en el tiempo de cada estación. Un perfil incompleto o incoherente se
   descarta entero y se vuelve a la velocidad uniforme. Las cotas inferiores con datos
   del proveedor se mantienen, así que la desigualdad triangular sigue garantizada.
3. **Repostaje variable.** Cada parada dura una parte fija más lo que tarda el surtidor
   en cargar lo comprado. Supuestos de FuelShift, no datos oficiales: 4 minutos fijos y
   35 L/min (valor bajo de los surtidores de turismos) para productos en litros; 5
   minutos fijos para productos en kilos, sin un caudal fiable. El optimizador sigue
   siendo exacto: en una secuencia de paradas lo comprado en total es fijo (consumo +
   reserva de llegada − combustible inicial), así que el tiempo total de la secuencia no
   depende de cómo se repartan los litros y el lema de Khuller, Malekian y Mestre se
   mantiene.
4. **Descansos recomendados.** La
   [DGT recomienda](https://www.dgt.es/muevete-con-seguridad/evita-conductas-de-riesgo/Conducir-con-sueno-o-cansancio)
   interrumpir la conducción cada 2 horas o 200 km, con pausas de al menos 20-30
   minutos. `planRests` (`src/domain/trip-plan/rests.ts`) aplica 2 h / 200 km y 20
   minutos. Para que coincidan con las paradas: una parada de 20 minutos o más (una
   recarga) ya es descanso; en una más corta se descansa si se lleva al menos 1 hora o
   100 km y solo se añade lo que falta; si aun así se alcanza el límite, se propone un
   descanso en ruta. El tiempo con descansos se muestra **aparte**: no entra en
   `totalSeconds` ni cambia la elección de paradas, porque para turismos es una
   recomendación y no una obligación.

## Alternativas descartadas

- **Tráfico en directo o por hora de salida**: Geoapify no lo ofrece en este plan; otros
  proveedores exigen planes de pago o compartir la hora del viaje.
- **Pedir `details=route_details`** para tener velocidades: añade un crédito por par de
  puntos. Los pasos sin detalles bastan.
- **Matriz entre todas las estaciones** para no estimar tramos: N × min(N, 10) créditos.
- **Meter los descansos en el optimizador**: complica la frontera de Pareto por una
  recomendación; se deja para una decisión posterior si se pide.

## Consecuencias

- Tiempos más conservadores y estimaciones entre paradas más cercanas a la ruta real,
  sin coste añadido ni cuentas nuevas.
- El contrato de `/v1/route` gana un campo opcional. Hay que **volver a desplegar el
  Worker de rutas** para que use tráfico típico y devuelva el perfil; hasta entonces la
  web funciona igual que antes (sin perfil, velocidad uniforme).
- Los supuestos de repostaje y descanso se muestran en la propia ficha del viaje.

## Despliegue (propietario)

Desde `workers/routing/`, con los mismos valores de activación de la
[ADR 0007](0007-intermediario-de-rutas.md):

```sh
npx wrangler deploy --dry-run --var ROUTING_ENABLED:true --var GEOAPIFY_ENABLED:true --var GEOAPIFY_CHARGE_GUARANTEE:confirmada-por-escrito
npx wrangler deploy --var ROUTING_ENABLED:true --var GEOAPIFY_ENABLED:true --var GEOAPIFY_CHARGE_GUARANTEE:confirmada-por-escrito
```

La web se publica sola con el siguiente despliegue de Pages.
