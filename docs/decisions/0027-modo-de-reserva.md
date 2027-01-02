# 0027. Modo de reserva de Rutas y 2800 créditos cada 24 horas

Estado: **Aceptada**. Propuesta el 2-1-2027 a petición del propietario y aceptada con la fusión de su PR. Sustituye el
presupuesto y el reparto de las ADR [0007](0007-intermediario-de-rutas.md) y
[0008](0008-motor-de-varias-paradas.md). No cambia los límites por visitante
([0022](0022-limites-por-visitante-rutas.md)).

## Contexto

Medir el acceso a 15 gasolineras cuesta unos 30 créditos por viaje, y más en viajes largos. Con 1650 para eso
caben como mucho 55 viajes cada 24 horas entre todos; después, Rutas daba error. Además, solo hay una operación
facturable a la vez y cualquier otra se rechazaba con «espera un minuto», algo habitual si entra gente a la vez.

## Decisión

- **Presupuesto**: 2800 créditos cada 24 h, 200 por debajo de los 3000 gratuitos. Matriz 1950, ruta 550 y
  autocompletado 300. El exceso posible es el recargo por distancia de una sola operación.
- **Modo de reserva**: si el servicio responde que no quedan créditos para los accesos, el navegador los
  aproxima. La ruta, los precios y los horarios siguen siendo los reales. Cada acceso suma 500 m más 1,8 veces
  la distancia en línea recta al trazado, a 35 km/h, en la ida y en la vuelta.
- Esos tramos constan como estimados, la ficha lo avisa y se pueden confirmar con la ruta real. Un límite por
  visitante u otro fallo sigue siendo un error.
- **Espera**: si otra operación está en curso, el Worker lo intenta hasta 8 veces, unos 4 segundos en total. No
  consulta a Geoapify mientras espera ni abre una segunda operación. Los límites por visitante se aplican antes
  y se rechazan sin esperar.

## Alternativas descartadas

- **Solo subir el presupuesto**: de 55 a 65 viajes; no basta para un día con mucha gente.
- **Aproximar siempre**: perdería precisión cuando sí hay créditos.
- **Repartir entre varias cuentas de Geoapify**: eludiría la cuota gratuita.

## Consecuencias

Con la matriz agotada, un viaje gasta 1 o 2 créditos, y confirmarlo entre 2 y 6 más. El desvío aproximado puede
fallar si la gasolinera está al otro lado de una autovía o de una ría. El modo de reserva no cubre el coche
eléctrico. Cada espera son peticiones internas de Cloudflare, dentro de su cuota gratuita.

Para volver atrás, restaurar los valores en `workers/routing/src/limits.ts` y desplegar el Worker.
