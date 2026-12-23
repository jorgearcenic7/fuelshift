# Cuotas compartidas y vigilancia de servicios

Comprobado el 12 de diciembre de 2026 con las fuentes oficiales enlazadas. Esta
referencia prepara la operación: no activa servicios ni aumenta límites aprobados.

El [panel privado](admin.md) añade una única identidad a Cloudflare One Free y
reutiliza Workers Free, la misma D1 y las API de lectura. Cada petición de sus
activos también invoca el Worker por el orden de autenticación. Aforo del
formulario y plazos de D1 se conservan. Tras el despliegue, comprueba el uso real
frente a las cuotas compartidas.

| Recurso Free                                                           | Cuota relevante                                                        | Alcance y efecto al agotarse                                                                                                           |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| [Workers](https://developers.cloudflare.com/workers/platform/pricing/) | 100 000 peticiones/día; 10 ms CPU por invocación                       | Peticiones compartidas por cuenta: rutas, sugerencias y cualquier Worker nuevo compiten. Free rechaza excesos; no activar Paid.        |
| [D1](https://developers.cloudflare.com/d1/platform/pricing/)           | 5 millones de filas leídas/día; 100 000 escritas/día; 5 GB almacenados | Cuenta completa, incluidas consultas privadas y purgas. Índices también producen escrituras. Al agotar la cuota Free fallan consultas. |
| [D1 por base](https://developers.cloudflare.com/d1/platform/limits/)   | 500 MB; 7 días de Time Travel; 10 bases Free por cuenta                | D1 se reserva exclusivamente a sugerencias; separar bases no amplía la cuota de cuenta.                                                |
| [Turnstile](https://developers.cloudflare.com/turnstile/plans/)        | 20 widgets; 10 hostnames/widget; verificaciones ilimitadas             | Historial de analítica de 7 días. Un widget y solo dominios aprobados para sugerencias; sin pre-clearance.                             |
| [Pages](https://developers.cloudflare.com/pages/platform/limits/)      | 500 builds/mes; 20 000 archivos; 25 MiB/archivo                        | La exportación sigue validando archivos y tamaños; no añadir Functions ni builds remotos adicionales.                                  |

[Analytics Engine Free](https://developers.cloudflare.com/analytics/analytics-engine/pricing/)
incluye 100 000 puntos escritos/día y 10 000 consultas/día. La página indica que
todavía no factura y publica precios futuros: revisar antes de activar. Desde el
13-12-2026 el navegador agrupa los eventos: cada lote es **una** petición Worker
(`text/plain`, sin preflight) y escribe un punto por combinación, con el recuento
en `double1`. El colector admite como mucho 120 lotes por minuto e isolate, sin
contador global propio. Los datos se
[conservan tres meses](https://developers.cloudflare.com/analytics/analytics-engine/limits/).
Las consultas privadas usan `SUM(_sample_interval * double1)` porque puede haber
muestreo.
Sin identificadores no es posible contar visitantes únicos con estos eventos.
No se almacenan eventos en D1 ni se amplía el Durable Object de rutas. Los filtros
y límites del navegador no protegen contra clientes hostiles que falsifiquen el
origen: podrían agotar la cuota compartida de Workers. Ninguna medida del código
lo impide, porque cada invocación cuenta aunque se rechace; véase la protección
frente al abuso en la [ADR 0014](decisions/0014-analitica-privada.md).

El límite de 300 sugerencias guardadas cada 24 h no limita todas las peticiones
HTTP. Para evitar el crecimiento anual a 109 500 mensajes, el propietario aprobó
la [ADR 0015](decisions/0015-capacidad-sugerencias.md): máximo **5000 sugerencias
conservadas**, comprobado atómicamente en el INSERT. Lleno, se rechazan nuevas
altas sin borrar datos ni detener la purga. Revisar una sugerencia no deja de
contarla. El tamaño máximo admitido de 16 KiB por cuerpo da unos 82 MB para 5000
entradas antes de páginas, índices e historial; **no garantiza bytes físicos**.
Se mantienen los avisos de tamaño real y cuotas de D1 y el servicio sigue OFF.
Los intentos válidos repetidos contra una base llena consumen recursos aunque
no aumenten el buzón: no confundir este techo con protección completa contra abuso.

## Comprobaciones privadas al activar sugerencias

- En **Workers & Pages > métricas del Worker**, revisar peticiones, errores de
  ejecución y CPU de rutas y sugerencias, junto con el total de la cuenta.
- En **D1 > base > Metrics**, revisar filas leídas/escritas y tamaño; cuentan
  también el SQL de inspección y las tareas de purga. El número de filas no
  permite deducir bytes ocupados ni toda la cuota restante de la cuenta.
- En **Turnstile > widget > Analytics**, revisar verificaciones y rechazos; no
  son visitantes únicos ni sugerencias recibidas.
- Ejecutar la comprobación privada de retención de la guía de sugerencias. Debe
  detectar datos fuera del plazo más la hora de gracia de la purga.

Umbrales operativos propuestos: revisar el crecimiento al **70 %** de cada cuota;
al **85 %**, investigar antes de nuevos envíos y decidir el apagado del servicio.
Son umbrales de aviso, no cambios de política ni cortes automáticos. Mantener el
cron de purga incluso con los nuevos envíos desactivados. Si faltan métricas, no
presentarlas como cuota libre ni estimar que el servicio está sano.

La vigilancia prepara una auditoría privada opcional de retención y tamaño D1,
desactivada por defecto, con token de solo lectura y salida de agregados. Su
configuración está en [monitorización](monitoring.md#servicios-opcionales).
No comprueba automáticamente todos los consumos diarios de la cuenta ni acredita
la última ejecución de la purga: no tener filas caducadas solo acredita que no
hay retraso observable. CPU, errores y resto de cuotas siguen en el panel.
