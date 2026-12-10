# Desarrollo asistido por IA

FuelShift utiliza asistencia de IA para tareas acotadas. [AGENTS.md](../AGENTS.md)
contiene las reglas permanentes, las restricciones de coste y el control humano;
esta guía define los contratos compartidos de trabajo. ECC es opcional y no se despliega.

## Una tarea revisable

1. Definir objetivo, alcance, exclusiones y aceptación antes de implementar.
2. Acordar contrato, dependencias y riesgos; un cambio arquitectónico requiere una
   nueva ADR y la aprobación que corresponda. Consultar el [índice de decisiones](decisions/README.md).
3. Implementar una entrega pequeña con archivos asignados y sin ampliar el alcance.
4. Ejecutar solo las comprobaciones pertinentes y registrar resultados reales.
5. Obtener revisión independiente del diff y la aceptación, sin correcciones del revisor.
6. Entregar al propietario para revisión, comprobaciones finales y operaciones Git y publicación.

Usar esta ficha en la conversación, sin crear un documento por defecto:

```text
Objetivo, alcance, exclusiones y aceptación:
Contrato: entradas, salidas, unidades, errores y procedencia:
Responsable, archivos asignados y dependencias:
Modelo/esfuerzo recomendado y motivo:
Comprobaciones ejecutadas, resultados y limitaciones:
Decisiones pendientes y ciclos de corrección:
```

Localizar código mediante la [guía compartida](../CODEX-NAVIGATION-GUIDE.md), leyendo
solo la fila pertinente. Los comandos de instalación y ejecución están en
[desarrollo local](desarrollo-local.md); la selección de controles, en
[comprobaciones](../.agents/skills/fuelshift-quality-gate/references/comprobaciones.md).

## Coordinación y perfiles

Un único agente por defecto. El coordinador solo reparte tareas independientes,
con archivos separados y sin análisis duplicado; registra la asignación y comprueba
el total activo entre Codex y Claude. Si no puede conocerlo, mantiene un agente.
Máximo tres simultáneos en total, incluido el coordinador; no hay delegación recursiva.
Todos los perfiles aplican AGENTS.md sin releer instrucciones ya cargadas.

### Rutas y backend

`fuelshift-routing-backend` evalúa APIs, geometría, selección de estaciones y ahorro
neto. Declara unidades, precisión, supuestos, cuotas, privacidad y fallos. Carga
`fuelshift-routing` cuando corresponda, separa cálculo puro de servicios y trabaja
solo en sus archivos asignados. No da por aprobado proveedor, infraestructura ni cuota.

### Frontend

`fuelshift-frontend` mantiene React/TypeScript, MapLibre, diseño aprobado, móvil,
teclado, foco y accesibilidad. Respeta las capas, acuerda contratos antes de integrar
y representa carga, ausencias y errores sin datos simulados como reales. Solo modifica
sus archivos asignados y justifica las comprobaciones de interfaz.

### QA, seguridad y revisión independiente

`fuelshift-qa-review` examina diff, aceptación, regresiones, privacidad, rendimiento,
coste y evidencias; carga `fuelshift-quality-gate`. No edita, implementa, corrige,
ejecuta comandos ni delega. Si implementó el cambio, otra sesión o el propietario
realiza la revisión independiente. Entrega hallazgos con severidad, archivo, evidencia
y efecto; ausencia de hallazgos no demuestra corrección.

El coordinador o implementador ejecuta comprobaciones y proporciona diff original,
archivos nuevos y resultados. Una revisión cruzada recibe solo contrato y evidencias
pertinentes y debe resolver una incertidumbre distinta.

Claude limita el revisor a `Read`, `Glob` y `Grep`. Codex deshabilita shell, apps,
plugins, memoria y solicitud de permisos; sus instrucciones prohíben editar.
El perfil Codex hereda permisos y **no crea un sandbox de solo lectura**. Para bloquear
escrituras técnicamente, el propietario inicia la revisión con sandbox de solo lectura.

## ECC y adaptadores

Los tres perfiles por cliente remiten a estos contratos: `.codex/agents/*.toml` y
`.claude/agents/*.md`. Las dos skills propias son `fuelshift-routing` y
`fuelshift-quality-gate`, con referencias en `.agents/skills/` y adaptadores en
`.claude/skills/`. No duplicar contratos ni copiar catálogos de ECC.

Cargar una skill instalada solo si aporta valor a la tarea. No lanzar orquestadores
que amplíen alcance ni copiar agentes genéricos; un equivalente descubierto puede
sustituir un perfil aplicando su contrato, sin duplicar trabajo. La existencia de
archivos o un formato válido no demuestra descubrimiento, ejecución ni aislamiento.
Consultar el [estado y procedimiento de ECC](codex-ecc.md) antes de configurarlo.

## Modelos y ahorro de tokens

Los perfiles heredan el modelo de la sesión. Recomendar al propietario un modelo
ligero y esfuerzo bajo para tareas sencillas, medio para desarrollo habitual, alto
solo con complejidad justificada y máximo exclusivamente para problemas críticos.
Comprobar disponibilidad y compatibilidad; no prometer selección automática ni
inferir el modelo real de una configuración por defecto.

Usar `rg`, lecturas dirigidas y referencias breves. Usar RTK explícitamente donde
sea compatible; ante errores, consultar salida original. En revisiones críticas,
leer `git diff` original y archivos nuevos completos. No instalar herramientas,
modificar configuración global ni activar hooks, `rtk init` o facturación sin permiso.

Tras dos ciclos automáticos de corrección, detener reintentos y entregar causa,
intentos y evidencia para intervención humana. Cambiar herramienta o modelo no
reinicia el contador.

## Entrega y revisión humana

Informar archivos, motivos, decisiones, comprobaciones reales, limitaciones, riesgos
y agentes/modelo realmente usados. El propietario revisa el diff completo, contratos,
coste y privacidad y ejecuta comprobaciones finales. Todas las escrituras Git,
creación de PR y publicaciones corresponden al propietario; la IA solo propone
comandos y mensajes Conventional Commits en español. Las automatizaciones de
producción previamente autorizadas siguen vigentes.

## Compatibilidad y fuentes

Los formatos se contrastaron el 25/11/2026 con ayuda instalada y documentación de
[agentes Codex](https://learn.chatgpt.com/docs/agent-configuration/subagents),
[skills Codex](https://learn.chatgpt.com/docs/build-skills),
[agentes Claude](https://code.claude.com/docs/en/sub-agents),
[skills Claude](https://code.claude.com/docs/en/skills) e
[importación de instrucciones Claude](https://code.claude.com/docs/en/memory).
Ese registro es histórico; no acredita compatibilidad futura ni permite ampliar permisos.
