# Instrucciones del pipeline

Complementan [las reglas raíz](../AGENTS.md). El paquete es `fuelshift_data`,
en `src/`; configuración y entorno se definen en [pyproject.toml](../pyproject.toml).

- Separar descarga, normalización, modelos, validación y publicación.
  `charging/` contiene la ingesta eléctrica; no mezclar sus fallos con carburantes.
- Los formatos entre productor y consumidores se definen en
  [contracts/](../contracts/README.md). Un cambio exige revisar esquemas,
  ejemplos, lectores y pruebas pertinentes, sin asumir una versión común a todas las fuentes.
- Conservar publicación determinista y transaccional: validar el conjunto completo
  antes de sustituirlo; preservar el último válido ante un fallo. Probar hashes,
  generaciones, provincias, recuentos y rutas cuando cambie la publicación.
- Usar fixtures y respuestas simuladas; no ejecutar las CLI de ingesta para probar
  un refactor ni consultar fuentes reales por defecto. REVE sigue sujeto a las reglas raíz.
- Seleccionar Pytest de `tests/` y Ruff desde la raíz con el entorno existente.
  Añadir pruebas de lectores/preparadores si cambia el contrato. Las entradas y
  referencias por fuente están en [la guía compartida](../CODEX-NAVIGATION-GUIDE.md).
