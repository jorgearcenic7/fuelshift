# Rendimiento

Medidas del 26 de diciembre de 2026: `main` en `bec3668` frente a la rama
`perf/apertura-y-navegacion`, con los datos publicados ese día. Mediana de 3 repeticiones, en ms.

## Resultado

| Qué                                   | Ordenador antes | Ordenador ahora | Móvil antes | Móvil ahora |
| ------------------------------------- | --------------: | --------------: | ----------: | ----------: |
| Mapa utilizable, primera visita       |            4978 |            1105 |       11508 |        4425 |
| Mapa utilizable, segunda visita       |            5294 |             959 |       13200 |        3649 |
| Volver al mapa desde Estadísticas     |            5379 |            1020 |       14675 |        3429 |
| Tiempo con el hilo bloqueado al abrir |            1238 |             210 |        4588 |        1581 |
| Respuesta al escribir en el buscador  |             216 |             144 |         608 |         136 |
| Respuesta al cambiar de combustible   |             296 |              24 |        1160 |          64 |
| Rutas, primera visita                 |             332 |             338 |        1384 |        1406 |
| Comparador, primera visita            |             229 |             217 |         867 |         866 |
| Estadísticas, primera visita          |             231 |             214 |         822 |         932 |

Rutas, Comparador y Estadísticas no mejoran en la primera visita: ya abrían en menos de 1,5 s y
las diferencias están dentro del ruido (±15 %). El primer pintado del mapa tampoco mejora.

Con precarga (Chrome y Edge, al apuntar al menú 0,9 s antes de pulsar), una medida única en
ordenador sin limitar red: volver al mapa 4638 → 390 ms, Rutas 152 → 69, Comparador 60 → 20 y
Estadísticas 75 → 20.

## Método y límites

- Chrome sin pantalla y con WebGL por software en un equipo de 2 núcleos: los valores absolutos
  son peores que en un equipo con tarjeta gráfica. Vale la comparación, no la cifra.
- «Móvil» es una simulación: CPU cuatro veces más lenta, 150 ms de latencia y 9 Mb/s. Ordenador:
  25 ms y 50 Mb/s. Safari no se ha medido.
- Servidor local HTTP/2 con brotli y las reglas de `_headers`. Mapa base servido desde una copia
  local para que el proveedor no añada variación.
- Descarga de las provincias y la recarga contra Cloudflare real, con la red móvil simulada: de
  2478 ms (cuatro a la vez) a 1308 ms (todas a la vez), sin fallos en 64 sesiones.

## Qué costaba y qué se hizo

1. **52 actualizaciones completas al abrir.** Cada provincia recalculaba filtros, orden, ranking y
   mapa. `use-fuel-data.ts` las agrupa.
2. **Los datos esperaban al JavaScript.** `early-data.ts` los pide desde el HTML de la portada. En
   Rutas no: allí retrasaba el buscador.
3. **La pantalla de carga esperaba a todas las teselas.** Ahora basta el estilo del mapa base.
4. **6.420 opciones ocultas.** Dos desplegables con 3.210 marcas se creaban con el panel cerrado.
5. **Reenvío del mapa entero al filtrar.** Las entidades se reutilizan y solo se envían cambios.
6. **Archivos con hash sin caché.** Véase [cabeceras](security-headers.md).

Descartado tras medirlo: validar las provincias de otra forma (sin mejora) y ordenar con
`Intl.Collator` en cada comparación (más lento que `localeCompare` en Chrome).
