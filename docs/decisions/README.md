# Decisiones de arquitectura (ADR)

Cada ADR recoge una decisión que condiciona el diseño: el contexto, lo que se decidió, las
alternativas descartadas y sus consecuencias. Explican **por qué** el sistema es como es; el
**cómo** sigue en el resto de `docs/` y en el código.

| ADR                                              | Decisión                                                                | Estado                |
| ------------------------------------------------ | ----------------------------------------------------------------------- | --------------------- |
| [0001](0001-exportacion-estatica.md)             | Exportación estática de Next.js en Cloudflare Pages Free                | Aceptada              |
| [0002](0002-sin-base-de-datos.md)                | Sin base de datos ni backend: JSON estáticos validados                  | Aceptada              |
| [0003](0003-contrato-json-publicado.md)          | Contrato JSON versionado entre el pipeline y la web                     | Aceptada              |
| [0004](0004-proveedor-de-mapa.md)                | MapLibre GL JS con la instancia pública de OpenFreeMap                  | Aceptada              |
| [0005](0005-almacen-del-historico.md)            | Histórico diario en la rama huérfana `data/historico`                   | Aceptada              |
| [0006](0006-estadisticas-en-un-solo-lugar.md)    | Estadísticas calculadas solo en TypeScript; histórico en `scripts/`     | Aceptada              |
| [0007](0007-intermediario-de-rutas.md)           | Intermediario de rutas en Workers Free con presupuesto persistente      | Aceptada              |
| [0008](0008-motor-de-varias-paradas.md)          | Varias paradas: validación con legs reales y reparto del presupuesto    | Aceptada parcialmente |
| [0009](0009-datos-de-recarga-electrica.md)       | Recarga eléctrica: catálogo RIPREE y enriquecimiento REVE               | Aceptada              |
| [0010](0010-mapa-energetico-unificado.md)        | Mapa energético: índice nacional de recarga y detalle bajo demanda      | Propuesta             |
| [0011](0011-planificador-electrico-unificado.md) | Planificador eléctrico unificado y migración compatible de recarga      | Aceptada              |
| [0012](0012-tolerancia-economica-electrica.md)   | Tolerancia económica de 0,50 € en la estrategia eléctrica               | Aceptada              |
| [0013](0013-sugerencias.md)                      | Sugerencias: Worker independiente, D1 y Turnstile                       | Aceptada parcialmente |
| [0014](0014-analitica-privada.md)                | Analítica privada: Web Analytics y colector con Analytics Engine        | Aceptada parcialmente |
| [0015](0015-capacidad-sugerencias.md)            | Techo atómico de 5000 sugerencias conservadas, sin activar el servicio  | Aceptada              |
| [0016](0016-tiempos-de-ruta.md)                  | Tiempos de ruta: tráfico típico, perfil, repostaje variable y descansos | Propuesta             |
| [0017](0017-rediseno-formato-app.md)             | Rediseño con formato de aplicación y logotipo con «Shift» en verde      | Propuesta             |
| [0018](0018-paginas-municipios.md)               | Páginas estáticas por provincia y municipio                             | Propuesta             |
| [0019](0019-historico-por-estacion.md)           | Histórico de 90 días por gasolinera                                     | Aceptada              |
| [0020](0020-panel-administracion.md)             | Panel privado de administración, Access y operación de sugerencias      | Propuesta             |
| [0021](0021-medicion-agregada.md)                | Recuento propio por defecto, sin aviso, y rechazo desde Privacidad      | Aceptada              |
| [0022](0022-limites-por-visitante-rutas.md)      | Límites por visitante de Rutas: 5 por minuto y 15 al día                | Aceptada              |
| [0023](0023-imagenes-en-sugerencias.md)          | Imágenes en Sugerencias, dentro de la misma base D1                     | Aceptada              |
| [0024](0024-tiempos-sin-trafico-simulado.md)     | Tiempos de ruta sin el tráfico simulado de Geoapify                     | Aceptada              |
| [0025](0025-salir-con-la-reserva.md)             | Usar la reserva para llegar a la primera gasolinera                     | Aceptada              |
| [0026](0026-horario-a-la-llegada.md)             | Descartar en Rutas las gasolineras cerradas a la llegada                | Aceptada              |
| [0027](0027-modo-de-reserva.md)                  | Modo de reserva de Rutas y 2800 créditos cada 24 h                      | Propuesta             |

La ADR 0011 aprueba el diseño D1–D7. Su [plan histórico](../planificador-electrico-plan.md)
registra el orden de implementación; el código y el [CHANGELOG](../../CHANGELOG.md)
ya incluyen dominio, optimizador e integración visual. Esto no acredita su despliegue.
La ADR conserva la confirmación operativa de RIPREE, sin aprobar REVE ni cambiar el
estado histórico de las propuestas 0009/0010. Las fechas y el alcance de cada ADR
se preservan; los cambios posteriores se documentan en nuevas decisiones.

Las ADR 0001 a 0006 se registraron el 21 de octubre de 2026 a partir de decisiones ya aplicadas
y documentadas en el repositorio.

Los comandos de navegador conservados en ADR son registros históricos. Para cualquier
nueva ejecución, aplicar [AGENTS.md](../../AGENTS.md) y el
[ejemplo E2E vigente](../desarrollo-local.md#e2e-con-worker-simulado): build con Worker
simulado y `--output` en una carpeta nueva e inexistente fuera del repositorio.

## Cómo añadir una ADR

1. Copiar la estructura de una existente con el siguiente número libre: `NNNN-titulo-corto.md`.
2. Rellenar **Contexto**, **Decisión**, **Alternativas descartadas**, **Consecuencias** y
   **Revisar si**. Citar solo hechos comprobados y enlazar la documentación que los sostiene.
3. Añadirla a la tabla en la misma pull request que aplica la decisión.

Una ADR aceptada no se reescribe. Si la decisión cambia, se crea otra que la sustituye y la
antigua pasa a «Sustituida por NNNN».
