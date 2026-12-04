# Instrucciones del intermediario de rutas

Complementan [las reglas raíz](../../AGENTS.md).
Antes de cambiar comportamiento, consultar [ADR 0007](../../docs/decisions/0007-intermediario-de-rutas.md)
y, para varias paradas, [ADR 0008](../../docs/decisions/0008-motor-de-varias-paradas.md).

- Mantener `src/index.ts` como entrada; presupuesto, límites, costes y privacidad
  se separan en los módulos existentes. El contrato compartido está en
  `src/domain/refuel/routing-api.ts`, desde la raíz del repositorio.
- Conservar validación antes del proveedor, reserva atómica, liquidación,
  tratamiento de duplicados y límites de reintentos. Un fallo no debe habilitar llamadas sin presupuesto.
- No eludir el presupuesto ni registrar claves, coordenadas precisas o direcciones
  para depurar. Respetar el tratamiento de visitantes de `src/visitor.ts`.
- Probar con `npm test -- workers/routing/test` desde la raíz y adaptadores
  simulados; incluir compatibilidad de rutas y costes si cambian contratos.
  No usar claves ni cuotas reales. La guía raíz describe los E2E simulados.
- Leer `wrangler.toml` solo cuando afecte a la tarea. No ejecutar despliegues,
  migraciones remotas ni comandos de Wrangler con efectos externos.
