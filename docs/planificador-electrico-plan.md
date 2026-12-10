# Plan de implementación del planificador eléctrico unificado

Plan histórico del 5 de diciembre de 2026 para las decisiones aprobadas en la
[ADR 0011](decisions/0011-planificador-electrico-unificado.md). Se conserva la división
en entregas para interpretar contratos, pruebas y dependencias de la migración.
Los futuros y referencias a PR describen el plan original, no trabajo pendiente actual.
El [CHANGELOG](../CHANGELOG.md) y el [dominio eléctrico](../src/domain/electric-trip-plan/README.md)
documentan la implementación incorporada, incluida la integración visual. Este plan
no acredita su despliegue ni autoriza nuevas operaciones Git o de publicación.

## Orden y dependencias

| PR           | Entrega coherente                                                 | Depende de | Condición de salida                                                                     |
| ------------ | ----------------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------- |
| 0, esta fase | ADR 0011, plan y referencias al estado RIPREE confirmado          | D1–D7      | Solo documentación, enlaces y formato válidos                                           |
| 1            | Lectura compatible 1.1.0/1.2.0 en toda la cadena                  | 0          | Productor y publicación siguen en 1.1.0; ambos formatos pasan validación y recuperación |
| 2            | Arquitectura compartida con adaptador de combustión               | 1          | Misma conducta de combustión; motores intercambiables sin duplicar presupuestos o UI    |
| 3            | Productor 1.2.0 y promoción controlada del contrato               | 1 y 2      | Consumidores compatibles ya publicados por el propietario; datos dentro de presupuesto  |
| 4            | Dominio eléctrico puro: vehículo, curvas, compatibilidad y costes | 2 y 3      | Balances, unidades y tarifas probados sin rutas ni interfaz                             |
| 5            | Optimizador eléctrico y orquestación sobre rutas existentes       | 4          | Hasta cuatro paradas, resultados acotados y contabilidad dentro de los límites actuales |
| 6            | Integración visual en el único planificador                       | 5          | Selector de vehículo, modo sencillo/avanzado y E2E con Worker simulado                  |

Se sustituyen las posibles divisiones «primero optimizador y luego corregir el
contrato» o «una segunda interfaz eléctrica» por este orden. Las PR históricas
del planificador de combustión de `rutas-research.md` son antecedentes, no pasos
pendientes de este plan. No se combinan las seis entregas en una PR grande.

## PR 1. Compatibilidad de contratos antes de cambiar la producción

**Título propuesto:** `feat(contratos): admitir recarga 1.1 y 1.2 sin alterar la producción`.

Responsabilidad: esquemas y adaptadores de datos de recarga; no modifica el
optimizador, la UI visible ni el Worker. Puntos de entrada:

- `contracts/schemas/charging-{manifest,index,province}.schema.json`: conservar
  1.1.0; añadir archivos hermanos `charging-*.v1.2.schema.json` con identificadores
  propios. Mantener fixtures 1.1.0 intactas y añadir ejemplos 1.2.0 sintéticos.
- `scripts/charging-dataset.mjs`, `static-dataset.mjs`, `publication-receipt.mjs`,
  `prepare-charging-data.mjs`, `energy-delivery.mjs` y `monitor-production.mjs`:
  seleccionar validador exacto por versión donde corresponda, manteniendo las
  comprobaciones entre archivos y el rechazo de versiones desconocidas.
- `src/data/charging.ts` y `src/domain/charging.ts`: lectura por versión y vista
  normalizada de coherencia. No confundir la propiedad booleana antigua con el
  nuevo estado positivo. Conservar los comportamientos existentes del mapa y sus
  avisos; el motor eléctrico no dependerá de un filtro legado que llame coherente
  a toda potencia no marcada como incoherente.
- Validación de contratos en `pipeline/`: reconocer las fixtures de ambas
  versiones sin empezar a producir ni descargar 1.2.0.

Contrato 1.2.0 previsto: campo provincial `power_consistency` obligatorio con
`consistent | inconsistent | unverified`; `power_inconsistent` conservado y
coherente con él. Grupo del índice de seis elementos:
`[estándar, corriente, kW, cantidad, marca_incoherente, estado]`, con los cuatro
primeros significados y la marca 0/1 anteriores intactos. Se sigue filtrando por
las propiedades de un **mismo conector**, sin combinar estándares y potencias de
conectores distintos. El índice y el detalle se contrastan con la forma de su
versión, no con un esquema permisivo común.

La adaptación 1.1.0 se limita a memoria: `true → inconsistent`,
`false → unverified`. No reescribe manifiestos, índice, provincias, generaciones,
recibos ni snapshots para añadir estados. Las claves de identidad y las fechas
originales no cambian. REVE y sus tarifas siguen ausentes de los datos oficiales
publicados. No se modifica la versión de los contratos de carburantes o históricos.

**Matriz de regresión obligatoria**, con fixtures y servicios simulados:

| Caso                                                             | Resultado requerido                                                  |
| ---------------------------------------------------------------- | -------------------------------------------------------------------- |
| Conjunto y snapshot íntegros 1.1.0                               | Aceptados con sus bytes, generación y fecha originales               |
| Conjunto y snapshot íntegros 1.2.0                               | Aceptados; tres estados, booleano e índice coherentes                |
| Versión desconocida o mezcla de versiones/generaciones           | Rechazo completo, sin sustituir el último válido                     |
| Hash, tamaño, recuento o procedencia contradictorios             | Rechazo; no basta con reconocer `schema_version`                     |
| 1.1.0 con booleano falso en AC o DC                              | Normalizado a sin verificar, nunca a coherente por omisión           |
| Snapshot antiguo o `recarga:null` con evidencia posterior        | Conservación y bloqueo seguro según las reglas vigentes, incluido N1 |
| Pages caído con snapshot completo de cualquiera de las versiones | Recuperación íntegra sin rejuvenecer fechas                          |
| Fallo de una fuente y otra válida                                | Publicación independiente y alerta posterior conservadas             |
| RIPREE desactivado o corrupto                                    | Desactivación distinta de fallo; integridad siempre comprobada       |

Pruebas iniciales: `pipeline/tests/test_contract.py`,
`pipeline/tests/test_charging_publication.py`, `scripts/energy-delivery.test.mjs`,
`scripts/prepare-charging-data.test.mjs`, `scripts/monitor-production.test.mjs` y
`src/data/charging.test.ts`. Ampliar el test vecino al cambiar otro lector.
Medir la cobertura de scripts además de la habitual; no debilitar umbrales.

## PR 2. Arquitectura compartida antes del dominio eléctrico

**Título propuesto:** `refactor(rutas): compartir la orquestación sin alterar combustión`.

Reutilizar `src/domain/trip-plan/{credits,corridor,path}.ts`, el puerto de rutas
existente y `src/domain/routes/` donde sus reglas sean independientes de energía.
La extracción se limita a las fronteras necesarias; no convierte el optimizador
de litros en una máquina genérica con banderas eléctricas.

- Entrada discriminada por vehículo: combustión o eléctrico; magnitudes de cada
  rama tipadas. Litros, kg, kWh, porcentajes y segundos no se intercambian.
- Motor de combustión mediante un adaptador que conserva su API pública,
  sesiones, resultados y estrategias. El puerto eléctrico puede definirse sin
  activarlo en la UI ni devolver itinerarios ficticios.
- Orquestación común de ruta base, selección, ledger, cancelación, respuesta
  obsoleta, validación de itinerario y paso a presentación. Resultado común con
  estado de geometría, estimación energética, procedencia, cobertura y motivos
  de limitación separados. Los modelos y cálculos de cada energía siguen aislados.
- `src/data/road-routing/` continúa siendo el acceso al proveedor; hooks y estado
  React permanecen en `src/components/routes/`. El dominio no descarga datos ni
  depende de componentes, MapLibre o Node.
- Los datos guardados bajo `fuelshift:vehiculo` sin discriminante se interpretan
  como combustión al ser válidos. La lectura de preferencias eléctricas tendrá
  versión y validación propias; no convierte litros en capacidad de batería ni
  borra el perfil anterior para solventar un error de migración.

No se calculan ambos motores al cambiar el selector. Una cancelación no borra
créditos consumidos ni habilita reintentos ilimitados. Reutilizar una ruta en
memoria exige las mismas coordenadas/opciones; reutilizar el plan exige además
vehículo, tarifas, supuestos, generación del catálogo y política de selección.

Salida: regresión de `src/domain/trip-plan/` y `src/domain/routes/`, adaptadores y
hooks afectados, incluyendo abortos y contabilidad. No hay cambios en
`workers/routing/`, su contrato HTTP ni sus cuotas. El Worker sigue siendo la
autoridad del presupuesto; la abstracción común no crea un segundo cupo cliente.

## PR 3. Productor 1.2.0 y transición operativa

**Título propuesto:** `feat(recarga): producir coherencia de potencia en el contrato 1.2`.

Responsabilidad: `pipeline/src/fuelshift_data/charging/{models,publication,cli}.py`
y pruebas de ingesta/contrato; solo ajustar la selección de formato del workflow
existente que lo necesite. No se reinicia la automatización RIPREE ya operativa.

1. Implementar los tres estados sin cambiar el valor oficial de potencia.
   Conservar exportación 1.1.0 durante la preparación de la promoción.
2. Verificar productor → esquemas → preparador → publicación → vigilancia →
   recuperación, tanto para fixtures 1.1.0 como 1.2.0. Contrastar también la
   serialización Python y los lexemas numéricos usados por el digest de generación.
3. Medir bytes y archivos del nuevo conjunto y del snapshot completo, incluidos
   históricos. Mantener los límites de 32/64 MiB, presupuesto de 300 MB, avisos,
   máximo de entregas diario y retenciones existentes. No duplicar el catálogo.
4. **El propietario**, tras verificar que PR 1 está publicada en todos los
   consumidores, revisa y realiza la promoción a escritura 1.2.0. No se activa
   REVE ni se autoriza otra fuente o almacenamiento.
5. El propietario comprueba el recibo real y la vigilancia con el procedimiento
   ya autorizado. Las pruebas de desarrollo no consumen producción para hacerlo.

La lectura 1.1.0 permanece para respaldos y publicaciones anteriores. Un rollback
de código tras la promoción conserva como mínimo los lectores duales de PR 1.
Para volver a producir 1.1.0 se genera una descarga nueva válida con su fecha real,
o se usa la recuperación manual aprobada de una publicación completa; no se
reetiqueta un snapshot 1.2.0, se rejuvenece un antiguo ni se desactivan los guard.

El propietario aprobó el 7 de diciembre de 2026 la
[excepción semántica de D3](decisions/0011-planificador-electrico-unificado.md#d3-contrato-120-y-compatibilidad-operativa):
el cálculo exacto de `power_inconsistent` puede cambiar resultados, agrupaciones
y hashes de nuevas publicaciones 1.1.0 frente al redondeo intermedio anterior,
incluso con 28 cifras significativas o menos. Se conservan esquemas, normalización
y serialización heredadas y controles de validación; no se exige equivalencia
semántica absoluta ni identidad universal byte a byte. No autoriza promoción ni
conversión de publicaciones o respaldos existentes.

No se garantiza que un JavaScript antiguo que exige 1.1.0 pueda abrir 1.2.0:
se comprueba el aviso de recarga de página y la protección frente a generaciones
mezcladas. Retirar lectura antigua exigiría otra decisión, no una limpieza incidental.

## PR 4. Dominio eléctrico puro

**Título propuesto:** `feat(recarga): modelar batería curvas y tarifas personalizadas`.

Nuevo módulo propuesto `src/domain/electric-trip-plan/`, con tipos y funciones
pequeñas para vehículo, consumo, curva, compatibilidad, parada y tarifas. El nombre
indica la separación del algoritmo de combustión; aún no añade otro planificador
visual ni cambia el estado de producción.

- Aplicar las fórmulas y unidades de D2. `E_red` es la energía suministrada y
  facturable en el punto de carga bajo el supuesto del modelo; no añadir además
  otras pérdidas de red/cargador al mismo balance. El dato de potencia del
  vehículo debe identificar su lado de referencia; una definición desconocida
  se conserva como limitación, no como una medición acreditada.
- Integrar la curva DC por tramos, incluyendo los cruces con los límites de
  potencia y el caso τ = 1. No dividir por cero al integrar una pendiente nula.
  AC no toma la curva ni el tiempo 10–80 % de DC.
- Validar capacidad útil, consumo, niveles, reserva, potencias, tiempo y τ;
  rechazar valores no finitos y unidades incompatibles. Mantener `ΔE_batería`,
  `ΔE_red`, tiempo activo y 180 s operativos en campos distintos.
- Resolver compatibilidad de corriente y conector sobre el mismo conector real.
  Conservar estado de coherencia y procedencia por opción. Incoherentes no
  entran al cálculo automático; potencia inexistente no equivale a carga lenta.
- Tarifas personalizadas en una estructura local separada del contrato RIPREE.
  Primera entrega: €/kWh final y, si el usuario los declara, cargo fijo por
  sesión. La declaración debe especificar si hay otros cargos; desconocidos o
  restricciones no soportadas impiden certificar suficiencia. No se simplifica
  una tarifa OCPI compleja a un precio por kWh incompleto.
- Reglas exactas por ámbito: conector, operador, general; empate contradictorio
  implica tarifa ambigua. El ámbito usa identificadores conservados, no proximidad.
  Precio cero es válido solo si está indicado expresamente. No se escribe ninguna
  tarifa personal en los datos públicos, snapshots o recibos.

Pruebas de salida: continuidad en 80 %, `P(1) = τ × P_ref`, límites, SOC 0/1,
monotonía del tiempo, calibración inversa 10–80 %, caso 60 kWh/1800 s, ausencia de
doble pérdida o doble tiempo fijo, carga AC independiente, entradas inválidas,
tarifas ausentes/ambiguas y coherencia 1.1/1.2. Fixtures sintéticas, sin red.

## PR 5. Optimizador eléctrico y validación

**Título propuesto:** `feat(rutas): optimizar recargas con límites y cobertura explícitos`.

Reutilizar el corredor y la infraestructura de ruta cuando sean neutrales.
Conectar el nuevo motor al puerto común de PR 2; no copiar la orquestación entera.

1. Seleccionar por compatibilidad y progreso en el corredor, con cobertura
   espacial y desempates estables. Agrupar candidatos próximos solo para repartir
   el cupo y elegir representantes. Conservar miembros/IDs y el motivo de no
   evaluarlos; no mezclar tarifas, EVSE o conectores de instalaciones diferentes.
2. Pedir como máximo 15 candidatas a `legs` dentro del presupuesto actual. No
   trasladar las mediciones de un representante a los otros miembros como si
   compartieran acceso. Cambiar de miembro exige su propia evaluación o mantener
   el acceso como estimado, sin generar créditos adicionales automáticamente.
3. Construir un grafo de progreso acotado y explorar etiquetas de batería,
   tiempo, compras y número de paradas. Empezar con una discretización explícita
   de SOC de un punto porcentual, incorporando reserva, objetivos y cambios de
   tramo de la curva. Es una aproximación: la comprobación continua de cada
   secuencia y parada debe impedir aceptar energía ficticia por redondeo.
4. No reutilizar la demostración del algoritmo de litros para certificar este
   motor. Contrastar casos pequeños con un oráculo independiente de secuencias
   y cantidades, y comprobar sensibilidad a una malla más fina. Si hay poda o
   límites de estados/tiempo, guardar ese motivo en la cobertura del resultado.
5. Producir rápida y equilibrada con la regla de +900 s; evaluar económica solo
   cuando las tarifas sean suficientes. Informar compras, energía inicial usada
   y nivel final, evitando atribuir ahorro a inventarios no comparables.
6. Confirmar con `routeThrough` las coordenadas del emplazamiento elegido.
   Validar en cliente el cuerpo HTTP existente: en varias paradas, separación
   de al menos 100 m entre **todos** los puntos, máximo cuatro paradas y límites
   de recorrido. No enviar centroides, coordenadas desplazadas ni combinaciones
   que el Worker rechace. El caso de una sola parada mantiene su contrato previo.
7. Recalcular consumos, reserva, cargas, precios y estrategias con los legs
   reales. Una nueva geometría que deje la batería bajo reserva invalida el
   resultado energético anterior. No conservar «confirmado» tras cambiar
   vehículo, curva, tarifa, generación o una parada.

No se crea una matriz completa entre todos los cargadores. Se reservan créditos
para validación como ahora: **70 por plan, dos validaciones**, con rechazo seguro
del proveedor y límites del visitante intactos. No se presupone que todas las
estrategias podrán confirmarse dentro de ese cupo. Los restantes resultados
siguen estimados o no evaluados; no se amplían cupos ni se evaden con más grupos.

Pruebas: trayecto sin recarga; de una a cuatro paradas; necesidades que exceden el
modelo; AC exclusivo y AC optativo; conectores incompatibles; potencia desconocida
o incoherente; tarifas parciales; reservas ajustadas; instalaciones distintas en
el mismo punto o a menos de 100 m; estaciones junto al origen/destino; territorio
sin conexión; legs inconsistentes; llegada fuera de horario conocido; horarios u
ocupación desconocidos; cancelación y presupuesto agotado. Solo evaluar horarios
con salida y zona horaria conocidas; en caso contrario siguen sin verificar.
Se declara toda
incompatibilidad con el modelo, los datos o el Worker, sin afirmar imposibilidad
absoluta de un viaje que no se ha explorado de forma exhaustiva.

Medir de forma simulada créditos, tamaño de frontera, tiempo y memoria con un
catálogo sintético de escala equivalente a los 12.178 emplazamientos comunicados.
La cifra no se fija como expectativa de una descarga oficial futura. No instalar
servicios ni llamar a la clave o cuota real para medirlo.

## PR 6. Integración visual única

Estado en esta rama: integración implementada; pendiente de revisión independiente y
publicación por el propietario. El cálculo y la lectura del catálogo se ejecutan en un
Web Worker del navegador, sin añadir servicios ni cambiar el Worker de rutas. La sesión
completa permanece en ese hilo; la interfaz recibe las alternativas, cobertura y
procedencia necesarias para presentar el resultado. No se persisten rutas ni coordenadas.

**Título propuesto:** `feat(rutas): integrar el vehículo eléctrico en el planificador único`.

Puntos de entrada: `src/components/routes/{route-planner-app,vehicle-dialog,
trip-plan-panel,energy-level-chart,use-trip-plan,use-route-vehicle}` y vocabulario
de `src/domain/routes/energy.ts`. Son entradas existentes; se añaden adaptadores
de presentación necesarios, no una segunda página de planificación. `use-route-vehicle`
queda sustituido por `use-planner-preferences`, que conserva ambos perfiles.

- Selector de vehículo dentro del flujo actual. La configuración sencilla pide
  los datos imprescindibles; avanzada recoge 10–80 %, τ, inclusión de AC y
  tarifas. Los valores estimados y sus límites se ven aunque avanzada esté cerrada.
- AC inicialmente apagado, salvo vehículo expresamente AC exclusivo. Cambiar de
  vehículo o de modo de carga invalida la estimación anterior; no borra perfiles.
- Económica deshabilitada con explicación cuando falten tarifas suficientes.
  Cada tarifa personalizada identifica su origen y ámbito; precios o costes
  desconocidos no se dibujan como cero. Compra cero en un viaje sin recarga no
  significa que la energía inicial consumida fuese gratuita.
- «Ruta confirmada» se refiere a geometría y legs del proveedor. Batería, tiempos
  y costes personalizados siguen estimados. Mostrar razones de cobertura y
  preselección; no reutilizar «viaje imposible» para búsquedas limitadas.
- Misma columna, hoja de tres posiciones, mapa libre, SVG y tokens de DESIGN.md.
  Estados con texto, lectura de unidades, foco, teclado, objetivos de 44 px y
  movimiento reducido. Hallmark se usa como referencia de las decisiones ya
  documentadas, sin instalar dependencias, hooks o una nueva plantilla visual.

Validación: tests de componentes/modelo de vista y regresión de combustión.
`npm run build:e2e` antes de Playwright, siempre con Worker simulado. Incluir
escritorio y móvil, cambio de vehículo, avanzada, mensajes de supuestos, estados
sin precio, invalidación tras cambiar datos y selección entre instalaciones
próximas. Los problemas locales del entorno se documentan y se contrastan en CI;
no se amplían timeouts ni se modifica Playwright para hacerlos desaparecer.

## Cierre y control de cada entrega

- Mantener los límites por visitante, presupuesto global y protecciones de
  servidor de las ADR 0007/0008. Ninguna PR del plan autoriza modificar el Worker.
  Si se demuestra imprescindible, se detiene ese alcance y se pide una decisión
  específica con evidencia; no se cambia como efecto colateral de la UI.
- Aplicar los comandos vigentes de la [guía compartida](../CODEX-NAVIGATION-GUIDE.md)
  y la [selección de comprobaciones](../.agents/skills/fuelshift-quality-gate/references/comprobaciones.md).
  CI conserva lint, tipos, formato y cobertura obligatoria; los cambios de
  productor incluyen Pytest y Ruff. Cobertura general y de scripts se ejecutan
  secuencialmente. No excluir `monthly-history` ni corregir su fallo conocido
  con `vmForks` dentro de estas PR sin otro alcance autorizado.
- Cada PR informa archivos, contrato, riesgos, pruebas reales, cobertura y
  limitaciones. El revisor independiente no corrige. Máximo dos ciclos de
  corrección; nuevas dudas o cambios de presupuesto vuelven al propietario.
- Modelo/esfuerzo recomendado: habitual para cada entrega; alto solo en el
  diseño/verificación de calibración y optimización si la complejidad lo justifica.
  Se recomienda al propietario; no se afirma una selección automática de modelos.
- Git, creación de PR, merge, promoción de datos y despliegues corresponden al
  propietario. Este documento no ejecuta ni autoriza por sí solo esas operaciones.
