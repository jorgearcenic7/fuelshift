# Acceso a datos frontend

Carga, valida y adapta fuentes a los modelos de dominio, sin componentes ni hooks
React. Los formatos y versiones por fuente se describen en
[contracts/README.md](../../contracts/README.md); no todos evolucionan a la vez.

| Entrada                                        | Responsabilidad                                                                                                                 |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `miteco.ts`                                    | Manifiesto y carga provincial de carburantes preparados por `npm run data:prepare`                                              |
| `charging.ts`                                  | Índice nacional, detalle provincial, generación, deduplicación y caché de recarga preparada por `npm run data:prepare-charging` |
| `published-dataset.ts`                         | Lectura del conjunto publicado durante la generación estática                                                                   |
| `statistics-page.ts`, `statistics-snapshot.ts` | Adaptación de estadísticas para página y artefacto estático                                                                     |
| `price-history.ts`, `monthly-history.ts`       | Lectores de históricos diario y mensual                                                                                         |
| `road-routing/`                                | Adaptadores de rutas y caché; el navegador usa el cliente del Worker                                                            |

La ausencia de un conjunto publicado debe representarse sin bloquear otras fuentes.
No añadir precios, disponibilidad ni asociaciones entre instalaciones por inferencia.

`road-routing/` traduce Geoapify al contrato de rutas de
`src/domain/refuel/road-routing.ts` (metros, segundos, null sin ruta). No incluye claves:
solo el Worker de rutas (`workers/routing/`, ADR 0007) llama a Geoapify. El navegador usa
`worker-client.ts`, que solo se activa si se compila con `NEXT_PUBLIC_ROUTING_URL`.

Mantener los tests `*.test.ts` vecinos y las respuestas externas simuladas.
`__fixtures__/` y los ejemplos de contratos son datos de prueba, no una alternativa
para producción. Elegir pruebas y ADR en [la guía compartida](../../CODEX-NAVIGATION-GUIDE.md).
