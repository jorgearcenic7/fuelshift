# 0011. Planificador eléctrico unificado y migración del contrato de recarga

Estado: **Aceptada** (5 de diciembre de 2026). El propietario aprueba
D1–D7 y precisa la definición de τ. **Implementación pendiente**: esta ADR y su
[plan de PR](../planificador-electrico-plan.md) solo documentan el alcance.
Complementa las ADR [0007](0007-intermediario-de-rutas.md),
[0008](0008-motor-de-varias-paradas.md),
[0009](0009-datos-de-recarga-electrica.md) y
[0010](0010-mapa-energetico-unificado.md), sin reescribirlas ni aprobar REVE o
ampliaciones del Worker. Los estados de las propuestas 0009/0010 no cambian por
esta aprobación parcial de su continuación.

## Contexto

RIPREE funciona en producción con **12.178 emplazamientos**, según el estado
confirmado por el propietario para esta decisión; no es una verificación remota
realizada durante la redacción ni un recuento contractual fijo. Su publicación,
respaldos y vigilancia existentes son la base operativa que debe conservarse.
RIPREE no aporta tarifas ni disponibilidad de recarga. REVE permanece desactivado.

El planificador de combustión ya separa vocabulario energético, selección,
presupuesto y validación de rutas. Su optimizador supone un tiempo de parada
independiente de la cantidad comprada; esa hipótesis no sirve para la recarga.
El contrato publicado de recarga es 1.1.0: un booleano de incoherencia no permite
distinguir una potencia comprobada de otra que nunca se ha podido comprobar.

## Decisión

### D1. Estrategias eléctricas

- **Rápida:** menor tiempo total modelado: conducción, desvíos, carga y operación
  de las paradas. No se optimiza solo la potencia máxima del cargador.
- **Equilibrada:** menor número de paradas entre los planes cuyo tiempo total no
  supera al de la rápida en **900 segundos**. Desempate por menor tiempo y después
  por identificadores estables. El margen se aplica con las mismas entradas,
  candidatos y estado de validación; una nueva validación obliga a recalcularlo.
- **Económica:** menor coste de recargas comparable, únicamente con tarifas
  suficientes y aplicables a todas las opciones del conjunto comparado. No se
  interpreta un precio ausente como cero ni se ocultan candidatos sin precio
  para anunciar una alternativa como la más barata.

La suficiencia exige cubrir energía, impuestos y cargos aplicables, incluidas las
restricciones que puedan afectar al precio. Una tarifa no modelable deja esa
comparación sin evaluar. El coste de recargas compradas no se presenta como el
coste energético completo del viaje: la energía inicial y la batería restante
se informan por separado. Las comparaciones económicas que atribuyan ahorro al
viaje completo deben usar la misma base de valoración y nivel final, o quedar
deshabilitadas. Sin tarifas, rápida y equilibrada siguen disponibles.

Son estrategias dentro del conjunto explorado, no una prueba de optimalidad sobre
todos los cargadores de España. No se cambia silenciosamente la definición de
equilibrada del motor de combustión existente.

### D2. Modelo energético, curvas y unidades

Entradas: capacidad **útil** `C` en kWh, consumo desde batería en kWh/100 km,
estado de carga `s` entre 0 y 1, conectores y límites AC/DC del vehículo. El tiempo
10–80 % es **opcional**, en segundos de carga efectiva, sin los tiempos de entrada,
conexión o pago. Se conservan su valor y procedencia aportada por el usuario.

Se fija rendimiento de carga `η = 0,90` y **180 segundos adicionales por parada**.
El consumo del trayecto ya se expresa desde batería; no se vuelve a dividir por
η. Para almacenar `ΔE_batería`, se suministra `ΔE_red = ΔE_batería / η`.
La energía facturada es la suministrada, según las dimensiones de la tarifa.
η no se aplica una segunda vez al coste ni al tiempo.

La potencia DC se modela en el lado de entrada al vehículo, en kW:

```text
f(s) = 1                                      si 0 ≤ s ≤ 0,8
f(s) = 1 − (1 − τ) × (s − 0,8) / 0,2          si 0,8 < s ≤ 1
P_DC(s) = P_ref × f(s)
P_efectiva_DC(s) = min(P_DC(s), P_vehículo_DC_máx, P_conector_utilizable)
t_carga = 3600 × C × integral(ds / (η × P_efectiva_DC(s)))
```

**τ = 0,25**, configurable y adimensional: es la fracción de `P_ref` al llegar al
100 %. Se valida `0 < τ ≤ 1`; con el valor por defecto la potencia baja linealmente
del 100 % al 25 % entre el 80 % y el 100 % de batería. Es un supuesto de FuelShift,
no una curva real de fabricante ni un dato oficial. Llegar al 100 % en este modelo
tiene tiempo finito; no implica que la carga real siga esa evolución.

Si se aporta `t_10_80`, la referencia se calibra, antes de aplicar los límites:

```text
P_ref = 3600 × 0,7 × C / (η × t_10_80)
```

Ejemplo de comprobación, no perfil de vehículo: `C = 60 kWh`, `t_10_80 = 1800 s`
dan `P_ref ≈ 93,33 kW`; sin límites activos se almacenan 42 kWh, se suministran
46,67 kWh y se recuperan los mismos 1800 s, no 2000 s. El rendimiento ya queda
incorporado a la calibración. Si una limitación del vehículo o del cargador está
activa, el tiempo aumenta. Si el dato aportado exige superar el máximo del
vehículo, se avisa de la incompatibilidad de entradas/modelo y se respeta el
límite; no se promete reproducir aquel tiempo.

Si falta `t_10_80`, se usa como referencia la potencia DC máxima del vehículo
introducida por el usuario, con el aviso explícito **«Tiempo estimado sin dato
10–80 %; referencia basada en la potencia máxima indicada»**. Es una hipótesis
optimista de meseta, no una velocidad sostenida acreditada. Sin una referencia de
potencia utilizable se solicitan datos; no se inventa una potencia de vehículo.

**AC usa otro modelo:** potencia constante limitada por el cargador embarcado AC
y el conector compatible; `t = 3600 × ΔE_batería / (η × P_efectiva_AC)`.
No usa τ ni se calibra con el tiempo DC 10–80 %. El 90 % es también un supuesto
simplificador para AC, que debe figurar en el resultado. No se calcula potencia
trifásica a partir de una tensión cuya referencia fase/línea no esté acreditada.

Se añaden los 180 s una sola vez por parada real, después de calcular su carga.
Desvíos proceden de los tramos; no se incluyen también en esos 180 s. Colas,
reparto dinámico de potencia, temperatura, degradación, climatización y ocupación
no quedan confirmados por este modelo. Una sesión sin energía comprada no se
añade como parada de recarga ficticia.

### D3. Contrato 1.2.0 y compatibilidad operativa

El nuevo contrato conserva identidades, campos oficiales y el booleano legado,
y añade `power_consistency` con valores `consistent`, `inconsistent`, `unverified`
(«coherente», «incoherente», «sin verificar»). Coherente significa que pasó la
comprobación documentada, no que la potencia esté disponible en tiempo real.

**Excepción semántica aprobada por el propietario el 7 de diciembre de 2026:**
el campo `power_inconsistent` se conserva en 1.1.0, pero su cálculo utiliza la
comparación matemática exacta también en esa versión. Sustituye el redondeo de
las operaciones intermedias de `Decimal`. Se aceptan diferencias en el booleano,
las agrupaciones del índice y los hashes de nuevas publicaciones 1.1.0 para
determinados valores límite, incluso con 28 cifras significativas o menos.
No se garantiza equivalencia semántica absoluta ni identidad universal byte a
byte con el productor anterior. Los esquemas, la normalización y serialización
heredadas de 1.1.0 y los controles de validación se mantienen; los conjuntos ya
publicados y sus respaldos no se reescriben. Esta excepción no autoriza la
promoción a 1.2.0.

- En DC se conserva el contraste de la ADR 0010: potencia declarada mayor que
  `1,1 × V × A / 1000` es incoherente. Con los datos necesarios positivos y una
  comprobación aplicable que no detecte contradicción, es coherente.
- Sin los datos necesarios, y en AC mientras no se acredite la referencia de
  tensión y fases, el estado es sin verificar. No se inventan fases ni se
  sustituye la potencia oficial por `V × A`.
- `power_inconsistent` equivale a `power_consistency === "inconsistent"` en
  1.2.0. El índice distingue los tres estados sin mezclar conectores de estados
  distintos: conserva las cinco posiciones del grupo 1.1.0 y añade el estado
  como sexto elemento textual. La fila del emplazamiento conserva su identidad.
- Al leer 1.1.0, `true` se adapta a incoherente y `false` a **sin verificar**;
  no se convierte un booleano falso en una comprobación positiva inexistente.
  La adaptación solo afecta a la vista en memoria, no a los bytes del respaldo.
- Las potencias incoherentes se excluyen del cálculo eléctrico automático.
  Las no verificadas solo permiten estimaciones explícitas si hay una potencia
  declarada positiva y compatible; sin ella se informa de datos insuficientes.

La migración es **lectores primero, productor después**. Los esquemas 1.1.0 y sus
fixtures se conservan; se añaden esquemas 1.2.0 separados y selección estricta por
versión. Frontend, preparación, validadores, recuperación, publicador y vigilancia
deben admitir ambas antes de producir 1.2.0. No basta con relajar una comparación
de versión. Manifiesto, índice y provincias de una generación mantienen la misma
versión, hashes y recuentos coherentes.

Los snapshots y recibos existentes no se convierten ni se regeneran. La
serialización canónica, los lexemas numéricos, la fecha original y los hashes de
1.1.0 se validan como antes. El recibo operativo mantiene su contrato; no cambia
el de carburantes ni el de los históricos. Se conserva el bloqueo ante ausencia
no acreditable de recarga y ante retrocesos respecto a la publicación conocida.

La compatibilidad es de **lectura de datos antiguos por el nuevo software**.
Un lector antiguo que exige 1.1.0 no puede leer 1.2.0: por eso la promoción del
productor requiere haber desplegado y verificado antes todos los consumidores.
Las pestañas con JavaScript anterior deben recargar ante la versión no admitida;
no se resuelve mezclando generaciones. Tras promover, el mínimo de rollback de
código es la versión que admite ambos contratos.

No se duplican permanentemente los conjuntos 1.1/1.2 ni se añaden almacenes. Se
mantienen **300 MB** de presupuesto, límites de **32 MiB** por entrega RIPREE y
**64 MiB** por snapshot, y las retenciones vigentes. La promoción se bloquea si
el nuevo formato no cabe: no autoriza a aumentar límites ni borrar respaldos.

### D4–D5. AC y tarifas personalizadas

AC está desactivado por defecto para vehículos con DC. En vehículos declarados
explícitamente **exclusivamente AC**, se permite AC desde el inicio. La ausencia
de un dato DC no basta para deducir esa condición. El modo avanzado permite
incluir AC voluntariamente; los límites de paradas y presupuesto son los mismos.

Se admiten tarifas del usuario, separadas del catálogo oficial, con ámbito
explícito (general, operador o conector), moneda, unidades e impuestos declarados.
Una regla específica prevalece sobre una general; los conflictos no se resuelven
arbitrariamente. La interfaz dice **«Tarifa personalizada»** y conserva su origen;
no se escriben en RIPREE, sus hashes ni sus respaldos. Un supuesto general se
identifica como simulación, no como precio real de cada estación. La suficiencia
de D1 se evalúa tras aplicar estas reglas. No se activa REVE para completar huecos.

### D6–D7. Producción, candidatos y límites

El catálogo en producción se conserva operativo durante toda la transición. Un
único planificador en `/rutas/` elige motor mediante selector de vehículo; no
aparecen una segunda página o un segundo planificador eléctrico paralelo.

Se permiten como máximo **cuatro paradas**. Se reutilizan las restricciones
actuales del Worker: hasta **15 candidatas** por petición `legs`, presupuesto
cliente de **70 créditos y dos validaciones**, global de **2400 créditos/24 h**
(ruta 450, matriz 1650, autocompletado 300), límites por visitante **3/min y 10/día**
y global de **30 búsquedas/min**. No son cupos nuevos para el motor eléctrico.

La preselección puede agrupar candidatos próximos para distribuir cobertura y
elegir representantes dentro de esos límites. Conserva todos los identificadores
de emplazamiento, EVSE y conector; nunca fusiona instalaciones ni sus tarifas,
potencias o accesos. Una medición del representante no confirma el acceso de los
otros miembros. La validación utiliza las coordenadas del emplazamiento elegido.

Las rutas de varias paradas siguen rechazando puntos separados por menos de
100 m, incluso respecto a origen/destino, y zigzags que excedan la regla existente.
Agrupar candidatos no permite encadenar dos instalaciones incompatibles con esas
restricciones, mover coordenadas o sustituirlas por un centroide. No se piden
matrices completas entre todos los cargadores ni se multiplica el cupo por grupo.

Un resultado limitado por preselección, discretización, datos, restricciones o
créditos se expresa como **«No se ha encontrado un itinerario con los candidatos
y límites evaluados»**, indicando el motivo. Nunca demuestra una imposibilidad
absoluta del viaje. La confirmación de tramos por carretera no confirma energía,
ocupación, precio personalizado ni tiempo de carga.

### Arquitectura y presentación

Se comparten orquestación, proveedor de rutas, cancelación, contabilidad,
validación geométrica, estados y presentación. Se conservan motores separados:
combustión mantiene su algoritmo; electricidad modela energía, curva y tarifas.
El dominio no depende de React, MapLibre, Node ni descargas.

Configuración sencilla: vehículo, origen/destino, capacidad útil, consumo,
conectores, límites de carga, nivel inicial y reserva. El modo avanzado contiene
10–80 %, τ, inclusión de AC y tarifas personalizadas. Los supuestos siempre son
visibles también con ese modo plegado. Los datos de combustión guardados se
migran sin reinterpretarlos como un vehículo eléctrico; las preferencias no
persisten coordenadas ni itinerarios nuevos por defecto.

Se respetan [DESIGN.md](../../DESIGN.md) y sus decisiones Hallmark: mapa protagonista,
columna/hoja existentes, tokens, SVG propio, teclado, objetivos de 44 px y movimiento
reducido. Se adapta el vocabulario a batería, kWh y recarga. Se separan «Ruta
confirmada» y «Carga estimada»; ninguna estimación usa una apariencia de certeza.

## Alternativas descartadas

- Reutilizar el algoritmo de litros con otras unidades: ignora el tiempo no lineal.
- Fusionar instalaciones cercanas o usar centroides: confunde acceso e identidades.
- Publicar 1.2.0 antes de adaptar consumidores o convertir respaldos antiguos:
  rompe validación, generaciones y recuperación.
- Duplicar todo el catálogo por versión: consume almacenamiento sin necesidad.
- Exigir REVE o tarifas para toda planificación: impediría rápida/equilibrada y
  cambiaría autorizaciones. No se ofrece economía sin información suficiente.
- Pedir más candidatas o ampliar créditos para ocultar cobertura limitada:
  vulnera el presupuesto aprobado y no demuestra viabilidad global.

## Consecuencias

La adaptación se entrega en PR acotadas con regresión de combustión y de la
automatización publicada. Aumenta la complejidad de compatibilidad y del cálculo,
pero se conserva el coste operativo de **0 €/mes** y la arquitectura estática.
El usuario puede planificar sin tarifas, con limitaciones explícitas; no obtiene
una predicción de disponibilidad ni una curva de fabricante certificada.

## Revisar si

- Cambian los contratos oficiales o las condiciones y límites aprobados del Worker.
- Las mediciones hacen inadecuados la curva, el rendimiento o la selección de
  candidatos. Se revisan con evidencia, sin convertir supuestos en datos oficiales.
- 1.2.0 no cabe en los presupuestos actuales o se plantea retirar lectura 1.1.0.
- Se propone activar REVE, otro proveedor, cobros o una modificación del Worker:
  requiere justificación, decisión y autorización específicas antes de ejecutarla.
