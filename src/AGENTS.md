# Instrucciones de frontend

Complementan [las reglas raíz](../AGENTS.md). Consultar solo la tarea pertinente
de [la guía de navegación](../CODEX-NAVIGATION-GUIDE.md).

- Respetar las fronteras de `eslint.config.mjs`: `app → components → data → domain`,
  con saltos hacia capas inferiores; `lib` solo contiene utilidades genéricas.
- `app/` conserva rutas y composición de Next.js con exportación estática.
  Mantener los límites cliente/servidor; no introducir dependencias de navegador
  en módulos usados durante el build.
- `domain/` contiene reglas sin React, Next.js, MapLibre, Node ni acceso a datos.
  `data/` carga, valida y adapta fuentes; los hooks React viven en `components/`.
- Mantener selección y cámara separadas de la reconstrucción de datos del mapa.
  Conservar navegación libre, clustering y estados independientes de cada fuente.
- Aplicar [DESIGN.md](../DESIGN.md): teclado, foco, móvil, movimiento reducido,
  unidades y estados desconocidos explícitos. No sustituir el diseño por una plantilla.
- Elegir Vitest vecino, lint y tipos; para interacción, E2E con build simulado.
  Consultar comandos y excepciones en la guía compartida, sin duplicar la suite.
