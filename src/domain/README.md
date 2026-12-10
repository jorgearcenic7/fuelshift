# Dominio frontend

Tipos y reglas de negocio sin React, Next.js, MapLibre, Node ni acceso a datos.
Las fronteras se comprueban en [ESLint](../../eslint.config.mjs).

- `stations.ts`, `brands.ts`, `fuel-units.ts`: estaciones, filtros, ordenación y unidades.
- `charging.ts`: resumen de cargadores, grupos del mismo conector, filtros y potencia declarada.
- `price-heatmap.ts`, `fuel-statistics.ts`, `price-history.ts`, `monthly-history.ts`:
  cálculos de calor, estadísticas e históricos.
- `energy-comparison.ts` y `comparator-link.ts`: gasto energético y transferencia
  explícita de un precio al comparador.
- `map/`: reglas geográficas de navegación y territorios.
- `electric-trip-plan/`: dominio eléctrico puro de batería, consumo, curvas AC/DC,
  coherencia por conector y tarifas personales; selección, optimización acotada y
  validación energética de rutas (ADR 0011); la interfaz visual vive en `components/`.

El [mapa de calor](price-heatmap.ts) representa una media ponderada con núcleo
gaussiano de σ = 8 km. La escala nacional usa los percentiles 5 y 95 y se conserva
al filtrar, para que un mismo precio mantenga su color. Es un cálculo de FuelShift,
no una medición oficial continua del territorio.

`refuel/` contiene el motor de repostaje por carretera: contrato común de proveedores de
rutas, preselección de candidatas, coste y ahorro neto frente a una referencia, y
orquestación de «cerca de mí» (ida y vuelta) y «durante un viaje» (desvío incremental).

`trip-plan/` contiene el planificador de varias paradas. La parte común a cualquier energía
(ADR 0011) está en `orchestration.ts` (ruta base, matrices del corredor, ajuste al
presupuesto de créditos, confirmación de itinerarios y su estado geométrico) y
`coordinator.ts` (deduplicación, cancelación, respuestas tardías y cola de validaciones);
`engines.ts` define la entrada discriminada por vehículo. El motor de combustión
(`planner.ts`) conserva su API: modelo del vehículo, grafo de planificación, programación
dinámica con frontera de Pareto (coste y tiempo), modelo de corredor para estimar tramos
entre estaciones, estrategias (más rápida, equilibrada, más económica) y su contraste con
legs reales. `energy-planner.ts` elige uno de los motores por petición; el eléctrico
usa `electric-trip-plan/` y la misma orquestación, sin otro presupuesto.

`routes/` contiene modelos de presentación del viaje, conversión del vehículo,
lugares y geometría de disposición de paneles; no sustituye al optimizador de
`trip-plan/` ni al motor de una parada de `refuel/`.

Mantener los tests `*.test.ts` junto a las reglas. Las fixtures y helpers de prueba
no son datos publicables. Para elegir referencias y comprobaciones, consultar
solo la fila pertinente de [la guía compartida](../../CODEX-NAVIGATION-GUIDE.md).
