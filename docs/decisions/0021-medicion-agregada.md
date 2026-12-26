# 0021. Medición agregada por defecto, sin aviso

Estado: propuesta el 26-12-2026 a petición del propietario; se acepta con la fusión de su PR.
Sustituye la parte de la ADR 0014 que exigía consentimiento previo para el colector propio.

## Contexto

El propietario quiere medir el uso sin depender de que cada visitante acepte. La
[guía de la AEPD](https://www.aepd.es/guias/guia-cookies-analiticas-externas.pdf) permite prescindir
del consentimiento si la medición sirve solo al editor, produce estadísticas anónimas, no se cruza
ni se reutiliza, se informa de ella y, con proveedor, hay un contrato del art. 28 RGPD.

## Decisión

- **Colector propio (Analytics Engine): activo por defecto.** Envía acción, sección y categoría de un
  catálogo cerrado, con su recuento. Sin cookies, almacenamiento, identificadores, IP ni textos. Base:
  interés legítimo (art. 6.1.f RGPD), amparado en la exención de la AEPD.
- **Cloudflare Web Analytics: solo tras aceptar.** La ADR 0014 no pudo acreditar que Cloudflare trate
  esos datos únicamente por cuenta de FuelShift.
- **Rechazo siempre disponible** en Privacidad. Detiene ambos. Los rechazos guardados, DNT y GPC
  siguen prevaleciendo: nunca se convierten en aceptación.

## Consecuencias

Se cuentan páginas y acciones de casi todas las visitas, pero no personas únicas, países,
procedencia ni dispositivos: eso solo lo da Web Analytics. Aumentan las peticiones al Worker, que
comparte 100.000 al día con rutas y sugerencias; si se acercan al límite, desactivar el colector.

## Riesgo y pendiente

La exención es una interpretación razonada, no una confirmación de la AEPD ni asesoría jurídica. El
propietario debe comprobar que el contrato de tratamiento de datos (DPA) de Cloudflare se aplica a su
cuenta gratuita y conservar constancia. Si no se aplica, volver al consentimiento previo.

## Revisar si

Cambian el catálogo, el proveedor, sus condiciones o la normativa. Añadir identificadores, datos de
ubicación o cruces invalida esta decisión.
