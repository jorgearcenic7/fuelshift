# 0012. Tolerancia económica de 0,50 € en la estrategia eléctrica

Estado: **Aceptada** (9 de diciembre de 2026). El propietario aprueba el
margen económico de 0,50 €, conservando el mínimo estricto entre las
alternativas evaluadas y explicando el criterio al usuario. Se implementa en la
rama `fix/pulido-planificador-rutas` para corregir un defecto observado en
producción. Precisa la definición de «Económica» de la [ADR 0011](0011-planificador-electrico-unificado.md)
(D1), que no se reescribe. No cambia el motor de combustión, el Worker, sus
cuotas ni el contrato de datos.

## Contexto

En Madrid–A Coruña, con una tarifa personal, el planificador eléctrico mostró:

| Estrategia | Compras | Recargas | Tiempo     |
| ---------- | ------- | -------- | ---------- |
| Más rápida | 30,38 € | 2        | 6 h 27 min |
| Económica  | 30,37 € | 4        | 7 h 08 min |

La económica de la ADR 0011 D1 es el **mínimo estricto** de compras. Por un
céntimo recomendaba dos paradas y 41 minutos más. Esa diferencia está muy por
debajo de la precisión del cálculo: las tarifas son simulaciones del usuario y
la energía cargada depende de una curva genérica, un rendimiento supuesto del
90 % y objetivos de batería discretizados al 1 %.

La causa no es un error de cálculo, sino de criterio: `selectElectricStrategies`
ordenaba por importe y solo desempataba por tiempo con importes idénticos.

## Decisión

- **Margen explícito:** `ECONOMIC_TOLERANCE_EUROS = 0.5`
  (`src/domain/electric-trip-plan/optimizer.ts`). Dos planes cuyas compras no
  difieren en más de 0,50 € del mínimo estricto se consideran equivalentes en
  coste.
- **Económica:** entre los planes con precio comparable y compras ≤ mínimo
  estricto + 0,50 €, el de **menor tiempo total**; después, **menos recargas**;
  después, menor importe; por último, identificador estable. El margen se mide
  siempre desde el mínimo, nunca encadenado entre planes, y es inclusivo.
- **Mínimo estricto conservado:** se calcula igual que antes y se expone como
  `ElectricPlan.cheapest`, con el mismo estado de validación que el resto de
  estrategias. No es una opción seleccionable nueva.
- **Presentación honesta:** la estrategia se rotula «Económica», no «Más
  económica». Una nota indica el margen y, si el mínimo estricto es otra
  alternativa, su importe, la diferencia, sus recargas y su tiempo. Nunca se
  presenta una opción más cara como la más barata.
- **Alternativas conservadas:** el motor guarda todas las rutas completas que
  ninguna otra supera a la vez en tiempo, compras y paradas. Conservar solo la
  más rápida y la más barata por número de paradas, como antes, perdía la
  económica cuando no era ninguna de las dos (hallazgo P1 de la revisión
  independiente).
- Las reglas de la ADR 0011 que no cambian siguen vigentes: sin tarifas
  suficientes no hay económica ni mínimo; un precio ausente no cuenta como cero;
  la comparación usa el mismo estado de validación que la rápida.

## Alternativas descartadas

- **Mantener el mínimo estricto:** reproduce el defecto y recomienda paradas
  que el usuario no rentabiliza.
- **Poner precio al tiempo del usuario:** introduce una valoración subjetiva que
  FuelShift no tiene y que la ADR 0011 evita.
- **Margen relativo (porcentaje):** en viajes largos permitiría diferencias de
  varios euros. Un importe fijo es más fácil de explicar y de comprobar.
- **Aplicarlo también a combustión:** la ADR 0011 prohíbe cambiar en silencio
  sus estrategias, y su «Más económica» conserva el mínimo con un empate
  práctico de medio céntimo. Requeriría una decisión propia.

## Consecuencias

- La económica puede costar hasta 0,50 € más que el mínimo estricto; la interfaz
  lo dice con el importe exacto.
- Con planes idénticos en coste, el resultado no cambia respecto a la ADR 0011.
- Pruebas de regresión deterministas en `optimizer.test.ts`:
  - Del criterio de selección, con planes sintéticos que no pasan por el
    motor: los importes y tiempos del caso Madrid–A Coruña, el límite
    inclusivo, los desempates y los planes sin precio. No reproducen la ruta
    real ni ejercitan la búsqueda.
  - Del motor completo (`optimizeElectric`), con grafos sintéticos de una y de
    dos paradas donde la económica no es ni la más rápida ni la más barata, y un
    oráculo independiente que comprueba el mínimo estricto y la económica con el
    margen.
- `electric-view.test.ts` comprueba la nota con el mínimo estricto.

## Revisar si

- Se dispone de tarifas oficiales o verificadas (por ejemplo, REVE) con una
  precisión que justifique un margen menor.
- Los usuarios indican que prefieren el mínimo estricto aun a costa de tiempo.
