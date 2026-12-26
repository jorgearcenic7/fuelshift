# 0021. Analítica voluntaria desde Privacidad

Estado: propuesta para revisión del propietario. Mantiene las garantías de la ADR 0014.

## Contexto

La [guía de la AEPD](https://www.aepd.es/guias/guia-cookies-analiticas-externas.pdf)
condiciona la exención a una finalidad limitada, estadísticas anónimas y garantías del
encargado, entre otros requisitos. El [beacon de Cloudflare](https://developers.cloudflare.com/web-analytics/get-started/rum-beacon/)
no usa cookies, pero esta característica por sí sola no acredita el conjunto de condiciones
para el tratamiento de visitas, rendimiento y acciones. La configuración de la cuenta
y los acuerdos con el proveedor requieren comprobación antes de cualquier cambio de base jurídica.

## Decisión

Conservar la base de consentimiento del [artículo 22.2 LSSI](https://www.boe.es/buscar/act.php?id=BOE-A-2002-13758#a22)
y [artículo 6.1.a RGPD](https://eur-lex.europa.eu/eli/reg/2016/679/oj?locale=es).
El usuario puede elegir en Privacidad, accesible desde Cookies y el pie de página.
La elección previa se conserva con la misma clave, versión y caducidad. Sin elección,
con rechazo, DNT o GPC, el cliente no carga el beacon ni envía eventos. Se conserva
la retirada entre pestañas. El colector sigue limitado al catálogo de la ADR 0014.

## Consecuencias

Se elimina el aviso flotante y se reserva el espacio para la aplicación. La muestra
puede disminuir y sigue siendo voluntaria. No se agregan identificadores, cuotas
ni proveedores. La estadística de visitas continúa dependiendo de Web Analytics.

## Revisar si

Cambian el proveedor, sus condiciones, las finalidades o la normativa. Verificar
en producción que Pages mantiene desactivada la inyección automática. Comprobar
la red sin elección, tras rechazar, aceptar y retirar, y con DNT o GPC.
