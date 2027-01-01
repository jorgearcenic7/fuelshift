# Documentación de FuelShift

Para conocer el producto y abrir la demo, empezar por el [README](../README.md).
Este índice organiza referencias por necesidad; no es una lista de lectura obligatoria.
El [CHANGELOG](../CHANGELOG.md) describe cambios del código, no acredita despliegues.

## Comprender el sistema

| Referencia                                                                   | Contenido                                                         |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| [Decisiones de arquitectura](decisions/README.md)                            | ADR, su estado y las alternativas consideradas                    |
| [Diseño vigente](../DESIGN.md)                                               | Mapa, Rutas, accesibilidad y decisiones visuales aprobadas        |
| [Rutas y optimización](rutas-research.md)                                    | Arquitectura, investigación, licencias y límites del planificador |
| [Dominio](../src/domain/README.md) y [acceso a datos](../src/data/README.md) | Responsabilidades y entradas locales de las capas                 |
| [Dominio eléctrico](../src/domain/electric-trip-plan/README.md)              | Unidades, curvas, tarifas, optimización y límites                 |

## Datos y contratos

| Referencia                                              | Contenido                                                            |
| ------------------------------------------------------- | -------------------------------------------------------------------- |
| [Contratos compartidos](../contracts/README.md)         | Esquemas, ejemplos sintéticos, versiones, productores y consumidores |
| [Fuente de carburantes](data-contract.md)               | Respuesta MITECO, normalización, unidades, calidad y reutilización   |
| [JSON estático de carburantes](static-data-contract.md) | Contrato de salida propio, distinto del formato de origen            |
| [Movilidad eléctrica](movilidad-electrica.md)           | RIPREE, calidad del catálogo y REVE desactivado                      |
| [Histórico diario](price-history.md)                    | Observaciones de FuelShift y conservación en una rama de datos       |
| [Histórico mensual](miteco-monthly-history.md)          | Fotografías oficiales MITECO, cobertura y recuperación               |

## Desarrollo y operación

| Referencia                                                     | Contenido                                                               |
| -------------------------------------------------------------- | ----------------------------------------------------------------------- |
| [Desarrollo local](desarrollo-local.md)                        | Instalación, datos opcionales y comprobaciones; E2E con Worker simulado |
| [Navegación de código y pruebas](../CODEX-NAVIGATION-GUIDE.md) | Entradas por tarea, sin recorrer artefactos generados                   |
| [Despliegue en Pages](deployment-cloudflare.md)                | Publicador estático, desencadenantes y protección de datos              |
| [Automatización RIPREE](ripree-automation.md)                  | Entrega al publicador único, presupuestos, respaldos y rollback         |
| [Monitorización](monitoring.md)                                | Vigilancia, diagnóstico y recuperación                                  |
| [Salida UE para MITECO](salida-ue.md)                          | Worker que descarga MITECO y RIPREE desde la UE                         |
| [Sugerencias privadas](sugerencias-operacion.md)               | Configuración pendiente, consulta, estados y auditoría privada          |
| [Analítica privada](analitica.md)                              | Web Analytics, eventos y condiciones de activación                      |
| [Panel privado](admin.md)                                      | Access, operación, verificación y rollback del panel                    |
| [Cuotas de servicios](cuotas-servicios.md)                     | Límites compartidos y riesgos de agotamiento                            |
| [Versiones](release.md)                                        | Preparación, publicación y vuelta atrás bajo control humano             |

El catálogo RIPREE consta como publicado en la [ADR 0011](decisions/0011-planificador-electrico-unificado.md).
El código incorpora el mapa energético y el planificador unificado; para confirmar
su despliegue hay que contrastar commit, manifiestos y recibo de publicación. La
existencia del workflow o del código no acredita una ejecución. REVE sigue desactivado.

## Seguridad, atribución e historial

- [Rendimiento](rendimiento.md): medidas, método y límites.
- [Cabeceras de seguridad](security-headers.md), [marcas](brand-logos.md) y
  [fuente de interfaz](../src/app/fonts/README.md): políticas y atribuciones vigentes.
- [Auditoría de seguridad](security-audit.md): informe histórico conservado con sus
  evidencias y límites; no certifica el estado actual.
- [Notas 1.0.0](release-notes-v1.0.0.md), [notas 1.1.0](release-notes-v1.1.0.md),
  [notas 1.2.0](release-notes-v1.2.0.md), [notas 1.3.0](release-notes-v1.3.0.md),
  [notas 1.4.0](release-notes-v1.4.0.md),
  [CHANGELOG](../CHANGELOG.md) y [plan eléctrico histórico](planificador-electrico-plan.md).
- [evidence/](evidence/) contiene comprobaciones fechadas de fuentes; [img/](img/)
  conserva las capturas del producto. No regenerar ni borrar evidencias de otra sesión.

## Desarrollo asistido

[AGENTS.md](../AGENTS.md) contiene las garantías permanentes y el control humano;
[CLAUDE.md](../CLAUDE.md) es su adaptador. La [metodología](desarrollo-ia.md) define
contratos de tarea, tres perfiles y dos skills compartidas. [ECC](codex-ecc.md) es
opcional, externo al repositorio y ajeno a producción; no autoriza instalaciones.

Actualizar las referencias afectadas al cambiar documentos. Las ADR conservan las
decisiones, los esquemas definen los formatos y los procedimientos explican la operación.
