# Dominio frontend

Tipos y reglas de negocio consumidos por la interfaz: estaciones, combustibles, búsqueda,
filtros, ordenación, superficie de precios del mapa de calor y cálculo del gasto energético
del comparador (incluido el enlace que transfiere un precio desde el mapa). No depende de React
ni del acceso a datos.

`refuel/` contiene el motor de repostaje por carretera: contrato común de proveedores de
rutas, preselección de candidatas, coste y ahorro neto frente a una referencia, y
orquestación de «cerca de mí» (ida y vuelta) y «durante un viaje» (desvío incremental).

`trip-plan/` contiene el optimizador de varias paradas para vehículos de combustión: modelo del
vehículo, grafo de planificación, programación dinámica con frontera de Pareto (coste y
tiempo), modelo de corredor para estimar tramos entre estaciones, estrategias (más rápida,
equilibrada, más económica), presupuesto de créditos por plan y validación con legs reales.
Los vehículos eléctricos necesitarán otro algoritmo (curva de carga no lineal); solo se
reutilizarán el contrato de rutas, el grafo y la ficha del itinerario.
