# Dominio eléctrico puro — PR 4, ADR 0011

No consulta fuentes, rutas, navegador ni almacenamiento. No es un optimizador ni
activa el motor eléctrico de `trip-plan/engines.ts`. Las identidades de RIPREE
permanecen separadas: no se fusionan emplazamientos, EVSE o conectores.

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
Los cuatro stops máximos, estrategias y límites de exploración se aplicarán en
la orquestación de PR 5: este módulo no genera viajes ni consume créditos.
