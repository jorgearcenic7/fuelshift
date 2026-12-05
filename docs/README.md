# Documentación de FuelShift

Elegir la referencia necesaria; este índice no es una lista de lectura obligatoria.
Para empezar: [README del producto](../README.md), [reglas de trabajo](../AGENTS.md)
y [guía compartida de código y pruebas](../CODEX-NAVIGATION-GUIDE.md).

## Arquitectura y contratos

| Referencia                                                                             | Cuándo consultarla                                                                            |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [Decisiones de arquitectura](decisions/README.md)                                      | Antes de cambiar una decisión; comprobar su estado, no asumir que una propuesta está aprobada |
| [Contratos publicados](../contracts/README.md)                                         | Esquemas, ejemplos y relación productor/consumidor                                            |
| [Fuente oficial de carburantes](data-contract.md)                                      | Respuesta de origen MITECO y reglas de normalización                                          |
| [JSON estático de carburantes](static-data-contract.md)                                | Salida propia de FuelShift; es distinto del contrato de origen                                |
| [Recarga eléctrica](movilidad-electrica.md)                                            | RIPREE, límites de los datos y REVE desactivado                                               |
| [Planificador eléctrico: ADR 0011](decisions/0011-planificador-electrico-unificado.md) | Decisiones aprobadas, curvas AC/DC, estados de potencia y límites                             |
| [Plan de PR eléctricas](planificador-electrico-plan.md)                                | Compatibilidad y arquitectura primero; dominio, optimización e integración después            |
| [Investigación de rutas](rutas-research.md)                                            | Proveedor, licencias, cuotas y fundamentos de rutas                                           |

## Desarrollo y diseño

| Referencia                                                                            | Cuándo consultarla                                             |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| [Metodología de desarrollo asistido](desarrollo-ia.md)                                | Contrato de tarea, coordinación, perfiles y revisión           |
| [ECC y adaptadores](codex-ecc.md)                                                     | Estado contrastado y configuración; no autoriza instalaciones  |
| [Diseño vigente](../DESIGN.md)                                                        | UX, accesibilidad, móvil y decisiones de la auditoría Hallmark |
| [Dominio frontend](../src/domain/README.md) / [Acceso a datos](../src/data/README.md) | Responsabilidad de cada capa y entradas de sus módulos         |
| [Logos de operadores](brand-logos.md)                                                 | Procedencia, licencias y representación de marcas              |

## Datos, operación y publicación

La [automatización RIPREE](ripree-automation.md) describe la entrega al publicador
único, recuperación por fuente y presupuestos. RIPREE ya opera en producción según
el estado confirmado por el propietario; REVE permanece desactivado.

| Referencia                                             | Cuándo consultarla                                                                     |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| [Histórico diario](price-history.md)                   | Registro y conservación de observaciones; ADR 0005                                     |
| [Histórico mensual oficial](miteco-monthly-history.md) | Cobertura, generaciones y entrega del histórico MITECO                                 |
| [Cloudflare Pages](deployment-cloudflare.md)           | Preparación y publicación existentes; las operaciones siguen sujetas al control humano |
| [Monitorización](monitoring.md)                        | Vigilancia, fallos y recuperación                                                      |
| [Cabeceras de seguridad](security-headers.md)          | Política aplicada a la exportación estática                                            |
| [Publicación de versiones](release.md)                 | Procedimiento de entrega                                                               |

## Evidencias e historial

- [Auditoría de seguridad](security-audit.md), [auditoría de rediseño](redesign-audit.md)
  y [refinamiento visual](visual-refinement.md): antecedentes con su fecha y alcance;
  no sustituyen al diseño vigente ni acreditan el estado actual por sí solos.
- [Notas 1.0.0](release-notes-v1.0.0.md), [notas 1.1.0](release-notes-v1.1.0.md)
  y [CHANGELOG](../CHANGELOG.md): versiones y cambios pendientes.
- [evidence/](evidence/) contiene comprobaciones de fuentes; [img/](img/) contiene
  capturas versionadas. Abrir únicamente la evidencia pertinente.

Actualizar este índice cuando se añada o cambie una referencia. Los comandos de
pruebas están en la guía compartida; los formatos exactos, en los esquemas;
las reglas permanentes, en `AGENTS.md`.
