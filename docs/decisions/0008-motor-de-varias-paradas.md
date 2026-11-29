# 0008. Motor de varias paradas: validación con legs reales y reparto del presupuesto

Estado: **Aceptada parcialmente** (29 de noviembre de 2026). El propietario autoriza la ruta con
varias paradas, los legs reales, sus validaciones, el reparto del presupuesto (ruta 450, matriz
1650, total 2400) y el adaptador `routeThrough`. **No** autoriza ampliar los límites por
visitante ni el presupuesto global, ni activar servicios de pago. Complementa la
[ADR 0007](0007-intermediario-de-rutas.md), que no se reescribe: todo lo que esta no cambia
sigue vigente.

## Contexto

El PR 2 de la sección Rutas añade un optimizador de repostajes de varias paradas
(`src/domain/trip-plan/`). Con el contrato de la ADR 0007 el motor podía planificar, pero solo
validar itinerarios de **una** parada. Para confirmar dos o más paradas hace falta una ruta que
pase por todas ellas y devuelva la distancia y el tiempo de cada tramo.

Documentación de Geoapify consultada el 29 de noviembre de 2026
([precios](https://www.geoapify.com/pricing-details/),
[routing](https://apidocs.geoapify.com/docs/routing/),
[route matrix](https://apidocs.geoapify.com/docs/route-matrix/)):

- Ruta: «1 credit per each pair of waypoints» (puntos − 1) y «1 additional credit … for each
  500 km of result route length if route length > 500 km», sobre la longitud **total**.
- La respuesta incluye `legs[]` con `distance` y `time` por tramo; por defecto los puntos
  intermedios separan la ruta en legs (`stopover`). El máximo de puntos no figura en la parte
  verificada de la documentación; FuelShift limita a 6 (4 paradas).
- Matriz: `max(sources, targets) × min(sources, targets, 10)` más `floor(distance / 500000)`
  por cada distancia devuelta; hasta 1000 celdas por petición.
- Ninguna de las tres páginas permite expresamente guardar resultados de rutas o matrices: la
  caché sigue solo en memoria.

## Decisión

### Contrato de `/v1/route`

| Cuerpo                                  | Acción del presupuesto | Respuesta                                 |
| --------------------------------------- | ---------------------- | ----------------------------------------- |
| `{ start, end }`                        | `trip-route`           | `leg`, `legs` (1), `geometry`             |
| `{ start, end, via }` (contrato previo) | `selected-route`       | `leg`, `legs` (2 o vacío), `geometry`     |
| `{ start, end, vias: [1..4] }`          | `itinerary-route` (≥2) | `leg`, `legs` (uno por tramo), `geometry` |

- `via` y `vias` nunca a la vez; claves extra, tipos ajenos o listas vacías se rechazan con 400
  antes de reservar.
- Con dos o más paradas, además de las reglas de la ADR 0007 (España, mismo territorio):
  - Ningún punto a menos de 100 m de otro: no se admiten duplicados ni ida y vuelta.
  - La suma de saltos en línea recta no puede superar 2 × la recta origen–destino + 100 km.
    Así se impiden los zigzags que solo buscan recargos.
- Si el proveedor no devuelve un leg legible por tramo:
  - con dos o más paradas, el coste se liquida igualmente y se responde «no disponible»: un
    itinerario nunca se confirma a medias;
  - con `via` o sin paradas, la respuesta es la de siempre con `legs` vacío, para no romper el
    repostaje de una parada.
- `itinerary-route` cuenta como una búsqueda del visitante, igual que las demás rutas.
- El campo `legs` es nuevo en la respuesta. Los clientes anteriores lo ignoran y `via` se
  mantiene, así que la web publicada sigue funcionando con el Worker nuevo.

### Presupuesto (autorizado)

| Límite                | ADR 0007      | Ahora                       |
| --------------------- | ------------- | --------------------------- |
| Global (24 h)         | 2400          | 2400                        |
| Matriz                | 1800          | **1650**                    |
| Ruta                  | 300           | **450**                     |
| Autocompletado        | 300           | 300                         |
| Visitante (búsquedas) | 3/min, 10/día | 3/min, 10/día (sin cambios) |
| Global (búsquedas)    | 30/min        | 30/min                      |
| Puntos por `legs`     | 15            | 15                          |
| Paradas por ruta      | 1             | **4**                       |
| Créditos por reserva  | 120           | 120                         |

### Protección frente a recargos

No se puede garantizar un límite estricto antes de conocer la distancia que calcula el
proveedor: un rodeo o un corte pueden multiplicarla. Por eso se combinan cuatro medidas:

1. **Estimación conservadora previa.** Cada ruta y cada celda de matriz reservan el mínimo
   fijo más el recargo estimado con la línea recta × 1,35 (`ROAD_DISTANCE_FACTOR`). La
   relación habitual en la península está entre 1,2 y 1,3.
2. **Reserva atómica.** La reserva se hace en la transacción del Durable Object de la ADR 0007,
   con una sola operación en curso a la vez. Si la estimación no cabe en el cupo, no se llama.
3. **Contabilización posterior.** Se liquida el máximo entre lo reservado y el coste real.
4. **Operación completa aunque el visitante se desconecte.** El Worker registra cada operación
   con `ctx.waitUntil`, para que las llamadas y su liquidación terminen y ninguna reserva quede
   en curso bloqueando el servicio. No se ha comprobado en Cloudflare real cómo cancela una
   petición cuyo cliente se desconecta; `waitUntil` es la vía documentada para seguir
   trabajando tras responder.
5. **Sin devoluciones.** Una petición enviada nunca devuelve créditos aunque cueste menos de lo
   reservado, falle, agote el tiempo o se cancele en el navegador.

Consecuencias de estas medidas:

- **Discrepancias:** el gasto solo puede rebasar el cupo con la última operación admitida y por
  la diferencia entre su coste real y su estimación. Lo liquidado corta todas las siguientes.
  El margen de 600 créditos hasta la cuota y el 429 de Geoapify, que no genera cargos según la
  confirmación escrita, cubren ese caso.
- **Cliente:** el navegador lleva su propio presupuesto de cortesía por planificación
  (70 créditos y 2 validaciones):
  - mide los créditos con las respuestas;
  - cuenta como cobrado el mínimo de cualquier fallo que pudo llegar al proveedor;
  - no cuenta los rechazos previos del Worker (límite por visitante, petición inválida o
    servicio apagado).

### Límites por visitante (sin cambios)

Comprobado con el banco de pruebas: una planificación completa son 3 operaciones (ruta
directa, `legs` y una validación) y cabe en 3 por minuto. Con 10 al día caben 3 planificaciones
completas y una validación más. Una segunda validación en el mismo minuto, por ejemplo tras
reoptimizar, recibe un 429 sin coste y puede repetirse al minuto siguiente.

Solo se propondrá un cambio si el uso real muestra bloqueos legítimos frecuentes. En ese caso
se presentarán datos de uso y una cifra concreta antes de tocar el límite.

## Consumo medido

Lo reproduce la prueba «consumo de créditos (cifras de la ADR 0008)» de
`src/domain/trip-plan/planner.test.ts`: proveedor simulado, fórmulas publicadas aplicadas a las
distancias devueltas
(estaciones cada 12 km, 15 candidatas como máximo). No son créditos reales de Geoapify:

| Viaje                   | Modelo PR 1 (una parada)     | Estimación previa del research         | Motor nuevo              |
| ----------------------- | ---------------------------- | -------------------------------------- | ------------------------ |
| 300 km, sin repostar    | ≈ 31 (siempre pide matrices) | ≈ 1                                    | **1** (no pide matrices) |
| 620 km, una parada      | ≈ 37 + 3 al ver la ruta      | ≈ 55 (N = 20)                          | **37 + 3** al validar    |
| 1150 km, varias paradas | no lo resuelve               | ≈ 85 (N = 24, matriz entre estaciones) | **55 + 7** al validar    |

- **Una parada:** consume lo mismo que en el PR 1. La mejora está en resolver varias paradas
  sin matriz entre estaciones.
- **Reserva conservadora:** la estimación con factor 1,35 puede reservar 1 o 2 créditos más por
  planificación larga que no se devuelven.
- **Capacidad con los cupos nuevos** (cálculo a partir de esas cifras, no medido):
  - ruta: unas 56 planificaciones con una validación al día;
  - matriz: entre 32 (1150 km) y 47 (620 km).

### Límites conocidos

- El motor explora como máximo 4 paradas (`ENGINE_MAX_STOPS`), igual que admite `/v1/route`:
  un itinerario más largo nunca podría validarse.
- Una validación que la caché en memoria resuelve sin red cuenta igualmente en el presupuesto
  del plan en el navegador: es conservador.
- El navegador no comprueba antes de enviar la separación de 100 m ni el límite de zigzag; el
  Worker los rechaza con 400 sin coste y el itinerario queda «no evaluado».
- El simulador de las pruebas E2E (`e2e/routing-mock.ts`) aún no implementa `vias` ni `legs`;
  hará falta en el PR 3, cuando la interfaz use el motor.

## Alternativas descartadas

- **Matriz entre todas las candidatas:** N × min(N, 10) créditos (150 con N = 15) por plan.
- **Matrices por tramos consecutivos:** 25 a 50 créditos más por plan y no eliminan la
  validación.
- **Validar todas las estrategias automáticamente:** triplica el gasto de ruta; se valida bajo
  demanda.
- **Devolver la parte no usada de la reserva:** daría un saldo más ajustado, pero contradice la
  regla de no recuperar créditos de peticiones enviadas.
- **Identificador de plan en el Worker:** exigiría estado por plan y otra superficie de abuso.
- **Ampliar los límites por visitante:** no autorizado; los actuales bastan para un itinerario.

## Desplegar y revertir (lo hace el propietario)

El orden de despliegue no importa:

- **Worker nuevo con la web anterior:** la web envía `via` e ignora `legs`.
- **Web nueva con el Worker anterior:** los itinerarios de una parada se validan con `via`,
  como antes. Con dos o más paradas, `vias` se rechaza con 400 antes de reservar. El motor lo
  trata como «no evaluado», sin gastar créditos, y el itinerario sigue como estimado.

Desplegar desde `workers/routing/`, como en la ADR 0007:

```sh
npx wrangler deploy --dry-run --var ROUTING_ENABLED:true --var GEOAPIFY_ENABLED:true --var GEOAPIFY_CHARGE_GUARANTEE:confirmada-por-escrito
npx wrangler deploy --var ROUTING_ENABLED:true --var GEOAPIFY_ENABLED:true --var GEOAPIFY_CHARGE_GUARANTEE:confirmada-por-escrito
```

Revertir:

1. Volver al código anterior del Worker (`git checkout <commit-anterior> -- workers/routing`
   en una rama local) y desplegarlo con el mismo comando, o desactivarlo con el comando de
   emergencia de la ADR 0007.
2. El esquema del Durable Object no cambia. Los créditos ya gastados siguen contando en su
   ventana de 24 h.
3. Si en esa ventana la ruta superó los 300 créditos del cupo anterior, la versión anterior
   bloqueará rutas hasta que caduquen, por diseño (fail-closed).

## Consecuencias

- Cambian `routing-api.ts`, el adaptador de Geoapify (lee `legs`), el cliente del Worker
  (`routeThrough`, `maxVias`), la caché en memoria, `limits.ts`, `costs.ts`, `budget.ts` e
  `index.ts`.
- El presupuesto global, el proveedor y la ausencia de facturación no cambian: 0 €/mes.

## Revisar si

- Geoapify publica el máximo de puntos por ruta o cambia el cálculo de créditos.
- El consumo real por planificación difiere de forma apreciable del medido con el simulador.
- La relación carretera / línea recta real se aleja del factor 1,35.
- El presupuesto se agota de forma habitual o los límites por visitante bloquean usos legítimos.
