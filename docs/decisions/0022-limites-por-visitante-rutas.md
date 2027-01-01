# 0022. Límites por visitante de Rutas: 5 por minuto y 15 al día

Estado: **Aceptada**. Propuesta el 26-12-2026 a petición del propietario y aceptada con la fusión de su PR. Sustituye solo
los límites por visitante de las ADR [0007](0007-intermediario-de-rutas.md) y [0008](0008-motor-de-varias-paradas.md).

## Contexto

Una planificación usa dos operaciones (ruta directa y tramos) y cada confirmación, una más. Con 3 por
minuto y 10 al día cabían 3 planificaciones confirmadas al día, y confirmar una segunda opción obligaba a
esperar.

## Decisión

- Por visitante: **5 operaciones por minuto** (antes 3) y **15 cada 24 horas** (antes 10). Permite unas
  7 planificaciones sin confirmar o 5 con una confirmación, y las dos confirmaciones sin esperar.
- Sin cambios: presupuesto de 2400 créditos cada 24 h y su reparto, límites globales, límites de
  autocompletado y las 2 confirmaciones por planificación.

## Consecuencias

El coste sigue en 0 €: el presupuesto común corta antes que la cuota gratuita. Una sola persona puede
consumir hasta un 50 % más de ese presupuesto, así que con muchos usuarios se agotaría antes y Rutas
quedaría sin cálculos hasta recuperar cupo.

## Revisar si

El presupuesto diario se agota de forma habitual. Para volver atrás, restaurar 3 y 10 en
`workers/routing/src/limits.ts` y desplegar el Worker con el comando de la ADR 0007.
