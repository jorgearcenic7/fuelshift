# Dominio eléctrico puro — PR 4–5, ADR 0011

Las reglas no consultan fuentes, navegador ni almacenamiento. El adaptador de
planificación usa el proveedor de rutas inyectado y la orquestación de PR 2.
El motor está disponible en dominio y PR 6 lo integra en el planificador único
de `/rutas/`. El cálculo eléctrico y la carga del catálogo se ejecutan en un
Web Worker del navegador: no es otro servicio ni cambia el Worker de rutas.
Las identidades de RIPREE permanecen separadas: no se fusionan emplazamientos,
EVSE o conectores.

## Entradas, unidades y validación

`ElectricVehicle` amplía las entradas eléctricas de PR 2. Capacidad **útil** en
kWh, consumo desde batería en kWh/100 km, SOC y reserva como fracciones 0–1,
potencias en kW y tiempo DC 10–80 % en segundos efectivos. No se convierten litros,
porcentajes 0–100, MJ ni potencias de otro lado de referencia implícitamente.
`createElectricVehicle` solo da un valor por defecto a τ (0,25); no inventa
capacidad, consumo o potencia. `null` representa una potencia o tiempo ausente.
Un tiempo aportado exige conservar su procedencia textual del usuario.

Las funciones rechazan magnitudes inválidas o no finitas con `RangeError`.
Un perfil sin potencia puede servir para calcular consumo/autonomía, pero su
conector queda sin potencia utilizable para recargar. `powerReferenceSide` solo
admite entrada al vehículo o desconocido; el segundo caso conserva una advertencia.
`assertElectricConditions` comprueba también que el SOC inicial respete la reserva.

`energyForDistanceKwh` calcula consumo sin aplicar rendimiento de carga.
`availableRangeKm` calcula autonomía hasta la reserva, no homologación.
`travelEnergy` devuelve un resultado factible con batería restante o la energía
que falta para respetar la reserva; no produce SOC negativos aceptados como viaje.

## Curvas y balance de la sesión

La referencia DC es `3600 × 0,7 × C / (0,9 × t_10_80)` si existe tiempo aportado.
Sin él se usa el máximo DC indicado y se devuelve literalmente el aviso de D2.
Se conserva el tiempo y su fuente, y se avisa si calibrarlo exige superar el
límite del vehículo. La potencia efectiva respeta siempre ese límite y el del
conector; una limitación activa aumenta el tiempo, no altera el dato aportado.

La curva DC tiene meseta hasta SOC 0,8 y descenso lineal hasta `τ × P_ref` en 1.
`dcChargeSeconds` integra analíticamente `1 / min(P_ref × f(s), P_vehículo, P_conector)`:
separa la meseta, el tramo limitado y la rampa en su cruce con el límite. τ = 1
usa el tramo constante, sin dividir por pendiente cero. `log1p` evita cancelación
cerca de τ = 1 y las diferencias de logaritmos evitan desbordar cocientes cerca
de τ = 0. La integración usa segundos y aplica el rendimiento **una** vez.

AC usa potencia constante `min(P_embarcada_AC, P_conector)`; ignora la curva DC,
su tiempo 10–80 % y τ. No deduce fases ni potencia a partir de tensión/intensidad.

`estimateChargingSession` separa energía almacenada, suministrada y pérdidas:
`E_suministrada = E_almacenada / 0,9`. Devuelve tiempo efectivo, 180 s operativos
solo si se compra energía y su suma. No agrega desvíos, colas ni paradas ficticias.
Siempre devuelve una **estimación**, incluso con potencia `consistent`.
Los avisos conservan las hipótesis de curva y eficiencia, el lado desconocido,
la potencia sin verificar, el tiempo ausente o la calibración limitada.

## Compatibilidad y coherencia

`ElectricConnector` es una vista de dominio con identidad completa, corriente,
estándar, potencia declarada, versión y procedencia. No carga ni sustituye el
contrato publicado. `assessConnector` evalúa todos esos datos sobre la misma
opción: no toma estándar de un conector y potencia de otro.

1.1.0 adapta `true → inconsistent` y `false → unverified`; nunca deduce
`consistent`. 1.2.0 exige estado y booleano concordantes. Los incoherentes quedan
fuera del cálculo automático. Los sin verificar solo producen estimaciones
explícitas con potencia positiva y compatible; la ausencia no se convierte en
carga lenta. AC está desactivado salvo activación expresa o vehículo declarado
solo AC; que no conste potencia DC no basta para activarlo.

## Tarifas personalizadas

Estructuras locales con etiqueta **Tarifa personalizada**, origen usuario y
fuente aportada. Precedencia: identidad completa de conector, operador, general.
Contradicciones dentro del mismo ámbito son ambiguas; reglas de igual precio
se conservan por sus IDs, con selección determinista. Una regla específica
incompleta no se sustituye por una regla general más barata.

Primera entrega: EUR/kWh final, impuestos incluidos y cargo fijo por sesión.
Para certificar suficiencia se exige declarar ambos importes (0 explícito es
válido), ausencia de otros cargos y ausencia de restricciones sin modelar.
`null`, impuestos desconocidos/excluidos, otra moneda/unidad, otros cargos o
restricciones no soportadas dejan la tarifa sin evaluar. No se aplana OCPI.

`quoteChargingSession` factura la energía **suministrada**, sin otra aplicación
de η, y el cargo fijo una sola vez si hubo compra. Conserva una instantánea del
precio resuelto. `canCompareChargingCosts` exige precio para todas las opciones
suministradas; no descarta opciones sin tarifa para anunciar una más barata.
La valoración es exclusivamente de recargas compradas: no acredita coste total
o ahorro del viaje, batería inicial o remanente. No ordena ni optimiza planes.

## Límites deliberados y pruebas

Se utilizan números IEEE-754, sin redondeo prematuro a minutos, SOC discretizado
o céntimos; los resultados no finitos o tiempos positivos subdesbordados se
rechazan. La autonomía se reduce conservadoramente unos ULP solo si convertirla
de nuevo a energía excedería la reserva por aritmética de coma flotante; no se
añade batería ni se relaja la reserva. No se garantiza precisión decimal arbitraria. Las pruebas comparan
con tolerancias numéricas y una cuadratura independiente de la integral.

Las fixtures son sintéticas. Se cubren continuidad, extremos, límites de potencia,
τ = 1 y próximo a 0/1, calibración inversa, balance 60 kWh/1800 s, monotonía,
reserva, AC independiente, coherencia, prioridades, ambigüedad y datos ausentes.

## Optimización y validación de PR 5

`selectElectricCandidates` reparte hasta quince instalaciones compatibles por
ventanas del corredor; las celdas espaciales solo distribuyen el cupo. Conserva
miembros e identidades, omisiones y motivos. Nunca utiliza accesos de una
instalación para confirmar otra. Las matrices miden origen–sitio y sitio–destino;
los enlaces entre sitios usan el corredor neutral y son estimaciones explícitas.

`optimizeElectric` explora etiquetas de energía continua, tiempo, compras y hasta
cuatro paradas. Discretiza **objetivos** de carga cada 0,01 SOC e incluye reserva,
80 %, cruces de potencia y necesidades de los tramos; nunca redondea una llegada
hacia arriba. `evaluateElectricPath` reproduce cada compra y consumo continuamente.
El resultado declara preselección, discretización, poda y límites de exploración:
no demuestra optimalidad global ni imposibilidad absoluta del viaje.
Por defecto retiene hasta 32 etiquetas por nodo y 1000 en total, con hasta
20.000 transiciones repartidas entre los nodos para conservar progreso. El
contador de etiquetas generadas puede superar el de retenidas. La poda preserva
diversidad de batería y paradas y se identifica como `frontier-limit`; no es una
demostración de que los estados descartados no mejorarían el resultado.
Las rutas completas, en cambio, no se recortan por criterio: se conservan todas
las que ninguna otra supera a la vez en tiempo, compras y paradas, de modo que
cualquier ganadora de las estrategias, incluida la económica con margen, llega
a la selección.

Rápida minimiza tiempo; equilibrada minimiza paradas dentro de rápida +900 s con
desempates por tiempo e identidad. Económica exige tarifas suficientes para todas
las opciones compatibles evaluadas y, según la
[ADR 0012](../../../docs/decisions/0012-tolerancia-economica-electrica.md), elige
la más rápida (después, la de menos recargas) entre las que no superan el
mínimo estricto de compras en `ECONOMIC_TOLERANCE_EUROS` (0,50 €). El mínimo
estricto se conserva en `cheapest` y se informa cuando es otra alternativa. Los importes son compras, no coste completo
del viaje; se informan inventario inicial consumido y SOC final. No se calcula ahorro.

`createElectricTripPlanner` reutiliza `createPlanCoordinator` y los pasos de
`orchestration.ts`; `createEnergyPlanner` permite elegir motor sin ejecutar ambos.
Comparte peticiones pendientes idénticas, cancela cálculos sustituidos y encola
validaciones sobre el último libro del plan. No persiste coordenadas ni itinerarios.
Cada recálculo aceptado cambia la revisión de entradas. Una validación que termina
con otra revisión devuelve `not-evaluated / inputs-changed`: conserva el plan
vigente y añade únicamente el gasto de esa operación, sin recuperar datos o
confirmaciones anteriores. La revisión también separa las promesas pendientes;
las validaciones siguen ejecutándose de una en una sobre el presupuesto vigente.

La validación es bajo demanda, una petición por acción, hasta dos y dentro del
presupuesto preventivo de 70 créditos. No es una cota estricta de consumo real
ante recargos del proveedor. Una parada conserva `via`; varias usan `routeThrough`.
El cliente aplica el mismo `parseRouteBody` del Worker: separación de al menos
100 m entre todos los puntos y límites de recorrido, sin mover coordenadas.
Recalcula energía, compras, reservas y estrategias con los legs reales. Rechaza
confirmación sin legs; una geometría que invalida las cantidades anteriores se
informa como invalidada aunque se encuentre una nueva cantidad factible.

Solo rutas con legs propios coincidentes conservan geometría confirmada. La
comparación equilibrada usa el mismo estado de validación que rápida; un cambio
de tarifa o salida borra las confirmaciones. Cambiar generación, vehículo o
condiciones exige una planificación nueva y su selección propia.
Carga, ocupación y tarifas personales siguen estimadas. Los horarios requieren
intervalos absolutos acreditados y salida/zona conocidas; sin ellos quedan sin verificar.

Las fórmulas compartidas estiman créditos antes de consultar y registran el coste
devuelto o el mínimo si falla. Los recargos reales por distancia no tienen cota
contractual previa: pueden superar la estimación en una respuesta. Si agotan el
presupuesto no se envían nuevas consultas; el libro conserva el gasto real. Esto
no amplía cuotas ni sustituye los controles y la garantía gratuita del Worker.
