# 0015. Capacidad máxima de sugerencias conservadas

Estado: **Aceptada** (12 de diciembre de 2026). El propietario autoriza
expresamente un máximo de **5000 sugerencias conservadas** para el cierre del
Bloque 1. No autoriza activar el formulario, crear recursos ni desplegar. La
[ADR 0013](0013-sugerencias.md) conserva sus condiciones pendientes de activación.

## Motivo

D1 Free permite 500 MB por base. El límite de 300 envíos en una ventana de 24 horas
y la conservación de 365 días, por sí solos, permitían acumular hasta 109.500
mensajes. Esto no acotaba suficientemente el almacenamiento con mensajes largos,
correos, contexto e índices. El servicio sigue limitado a 0 €/mes; no se amplían
cuotas ni se introduce almacenamiento nuevo.

## Decisión

`FEEDBACK_POLICY.maxStoredSuggestions = 5000` limita **todas** las filas de
`suggestions`, tanto `nueva` como `revisada`. El guardado usa una única sentencia:

```sql
INSERT INTO suggestions (id, created_at, category, message, email, context)
SELECT ?, ?, ?, ?, ?, ?
WHERE (SELECT COUNT(*) FROM suggestions) < ?;
```

El último parámetro es el máximo aprobado. La comprobación ocurre en el propio
INSERT, después de Turnstile y de la reserva antispam: comprobarla únicamente al
reservar dejaría una carrera entre reserva y guardado. D1 serializa las consultas
de la base; solo un envío puede ocupar el último hueco. Se comprueba `meta.changes`
para distinguir un guardado real de un rechazo por capacidad.

Al llegar al techo, se libera la reserva y se devuelve HTTP **503** con el código
existente `disabled`. La web muestra el mensaje ya previsto: «El envío de
sugerencias no está disponible ahora mismo». No se acusa al usuario de exceder su
límite ni se devuelve un 201 ficticio. Si D1 falla durante la liberación, se
conserva el comportamiento vigente: la reserva caduca con la purga.

No se desalojan ni modifican mensajes existentes para aceptar otro. La purga
horaria ordinaria puede liberar huecos al vencer la conservación; los borrados
privados autorizados siguen disponibles. Revisar una sugerencia no cambia su
fecha ni deja de contar para el techo. Si una base previa supera 5000 filas, se
rechazan altas nuevas sin borrar el exceso automáticamente.

Se mantienen el límite de 300 envíos en 24 horas, los límites por visitante, el
esquema, los plazos, el historial Time Travel y la configuración OFF. No cambia
el contrato del formulario ni el presupuesto del Worker de rutas.

## Capacidad y vigilancia

5000 cuerpos de entrada de 16 KiB equivalen a unos 82 MB antes de considerar la
representación en SQLite, índices, páginas, fragmentación e historial técnico.
Es una cota conservadora del crecimiento por número de mensajes, **no una
garantía matemática de que la base siempre ocupe menos de 500 MB**. El tamaño real
sigue teniendo avisos al 70 % y al 85 % del límite de Free. Alcanzar el techo de
5000 activa también la comprobación privada existente «Capacidad D1».

El INSERT realiza un recuento adicional de hasta unas 5000 filas por intento que
llega al guardado. Los 300 envíos diarios normales pueden añadir alrededor de
1,5 millones de filas leídas al día; es una estimación conservadora, no una medida
facturada. Intentos válidos repetidos contra una base llena siguen consumiendo
lecturas y liberaciones de reserva. Vigilar el consumo real de D1 y las cuotas de
la cuenta; el techo no elimina el riesgo de agotamiento ni cambia el límite de
lecturas del plan. No se habilita un plan de pago como recuperación automática.

## Verificación

Pruebas con SQLite y Turnstile simulado comprueban el último hueco, rechazo exacto
y por encima del techo, envíos simultáneos de varias redes, conservación de filas
existentes, liberación de reservas y recuperación tras la purga ordinaria. La
auditoría conserva su contrato de dos comprobaciones agregadas y no expone
mensajes, correos ni respuestas API brutas.

Aviso previo (13-12-2026): la auditoría privada marca la capacidad como fallo desde
**4000 sugerencias conservadas** (80 % del techo, `warnStoredSuggestions`). Como el
informe de vigilancia es público, solo dice que se superó el umbral, nunca el
recuento exacto, que se consulta en privado con `estado.sql`. El aviso no cambia la
recepción ni los plazos.

Fuentes oficiales: [límites D1](https://developers.cloudflare.com/d1/platform/limits/),
[filas leídas y escritas](https://developers.cloudflare.com/d1/platform/pricing/).
Operación privada: [guía de sugerencias](../sugerencias-operacion.md).
