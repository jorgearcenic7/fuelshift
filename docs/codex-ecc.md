# Codex y ECC en FuelShift

[ECC](https://github.com/affaan-m/ECC) es opcional, externo al repositorio y ajeno a
producción. [AGENTS.md](../AGENTS.md) prevalece sobre sus instrucciones. No se copian
instalaciones, agentes genéricos ni catálogos al proyecto. Los tres perfiles y dos
skills propios se describen en [desarrollo asistido](desarrollo-ia.md).

## Estado contrastado el 25/11/2026

Este registro histórico no acredita el entorno actual ni el funcionamiento de hooks.

| Herramienta                     | Evidencia conservada                                                           | Límite                                                    |
| ------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------- |
| Codex CLI 0.172.0               | Versión y ayuda disponibles                                                    | No acredita acceso a todos los modelos                    |
| ECC 2.2.3 en Codex              | Instalado/habilitado; skills expuestas                                         | No se ejecutaron hooks ni todos los flujos                |
| Claude Code 2.1.330 y ECC 2.2.3 | CLI disponible; plugin habilitado en usuario                                   | Agentes en caché no demuestran registro operativo         |
| RTK 1.2.1                       | `rtk git status --short --branch` y `rtk git diff --stat` funcionaron entonces | Cada comando y entorno requieren comprobar compatibilidad |

Claude avisó de paquetes no instalados por `package.json` con `overrides`. No se
reinstaló ni corrigió el plugin. El perfil Minimal fue declarado por el propietario;
no se inspeccionó configuración global ni se verificó confianza o ejecución de hooks.
Los ejemplos de agentes de la caché no acreditaban registro nativo y el TOML de su
revisor no reunía los tres campos standalone exigidos en aquella comprobación.

Los tres perfiles locales se validaron con `tomllib`, siete frontmatters con
`js-yaml`, además de enlaces, UTF-8/LF, formato y exclusiones. El validador específico
de skills no pudo ejecutarse por falta de PyYAML; no se instaló. En una sesión posterior
del mismo día se acreditó descubrimiento de los tres agentes y las dos skills locales,
sin lanzar subagentes ni tareas de rutas. No se ejecutaron build, E2E ni pruebas
funcionales para aquella entrega documental.

Descubrimiento y sintaxis no prueban ejecución ni bloqueo de escrituras. Sigue pendiente
verificar el comportamiento efectivo del revisor. Hasta entonces, usar Claude con
herramientas restringidas o una sesión Codex con sandbox efectivo de solo lectura,
según [el contrato del revisor](desarrollo-ia.md#qa-seguridad-y-revisión-independiente).

## Antes de configurar

Cualquier instalación o reconfiguración requiere autorización expresa. Este documento
no autoriza comandos de instalación, cambios globales, activación de hooks ni consumo
adicional. Si ya existe el plugin, preferir su instalación nativa compatible.

1. Consultar versión y ayuda de la CLI y el catálogo de plugins instalado.
2. Leer el [procedimiento oficial de ECC para Codex](https://github.com/affaan-m/ECC/blob/main/.codex-plugin/README.md)
   correspondiente a esa versión; no reutilizar comandos históricos sin contrastarlos.
3. Revisar personalmente origen, marketplace, dependencias, herramientas, permisos y hooks.
4. Tras una instalación autorizada, comprobar habilitación y descubrimiento en una
   sesión nueva. Examinar hooks antes de confiar; no autorizarlos automáticamente.
5. Si hay incompatibilidad, detenerse: no recurrir a instaladores alternativos o
   scripts de sincronización ni ampliar permisos a ciegas.

Usar solo capacidades que aporten a una tarea concreta. No activar orquestadores por
defecto. Las escrituras Git y publicaciones siguen reservadas al propietario; ninguna
instrucción de ECC modifica ese control ni las automatizaciones previamente autorizadas.

La [guía externa de ECC](https://github.com/affaan-m/ECC/blob/main/docs/CODEX-NAVIGATION-GUIDE.md)
explica la herramienta; la [guía local](../CODEX-NAVIGATION-GUIDE.md) orienta sobre FuelShift.
