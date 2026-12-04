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

`refuel/` contiene el motor de repostaje por carretera: contrato común de proveedores de
rutas, preselección de candidatas, coste y ahorro neto frente a una referencia, y
orquestación de «cerca de mí» (ida y vuelta) y «durante un viaje» (desvío incremental).

`trip-plan/` contiene el optimizador de varias paradas para vehículos de combustión: modelo del
vehículo, grafo de planificación, programación dinámica con frontera de Pareto (coste y
tiempo), modelo de corredor para estimar tramos entre estaciones, estrategias (más rápida,
equilibrada, más económica), presupuesto de créditos por plan y validación con legs reales.
Los vehículos eléctricos necesitarán otro algoritmo (curva de carga no lineal); solo se
reutilizarán el contrato de rutas, el grafo y la ficha del itinerario.

`routes/` contiene modelos de presentación del viaje, conversión del vehículo,
lugares y geometría de disposición de paneles; no sustituye al optimizador de
`trip-plan/` ni al motor de una parada de `refuel/`.

Mantener los tests `*.test.ts` junto a las reglas. Las fixtures y helpers de prueba
no son datos publicables. Para elegir referencias y comprobaciones, consultar
solo la fila pertinente de [la guía compartida](../../CODEX-NAVIGATION-GUIDE.md).
