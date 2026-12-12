# 0014. Analítica privada con Web Analytics y Analytics Engine

Estado: **Propuesta para revisión** (12-12-2026). El propietario autoriza preparar
el código desactivado; no autoriza crear recursos, registrar datos, configurar
credenciales ni activar o desplegar servicios. No amplía la excepción D1 de la ADR
0013 y no cambia el contrato ni el presupuesto del Worker de rutas (ADR 0007).

## Decisión propuesta

- **Cloudflare Web Analytics (CWA)** para páginas, visitas y rendimiento real.
  Integración manual en el build, sin inyección automática de Pages, para que
  activación, privacidad y CSP permanezcan bajo el mismo control.
- **Worker independiente + Analytics Engine Free** para acciones del producto.
  CWA no admite eventos propios. Sin D1, Durable Objects, KV, cookies, IDs de
  sesión ni panel público de consulta. No se cuenta a personas únicas.
- Ambos están apagados por defecto. El Worker exige `ANALYTICS_ENABLED=true` y
  binding válido; la web exige `NEXT_PUBLIC_ANALYTICS_ENABLED=true` y un origen
  HTTPS exacto. CWA exige flag propio y token público válido.
- El catálogo de `src/domain/analytics.ts` es el contrato compartido: solo tres
  etiquetas (`event`, `page`, `detail`) con combinaciones enumeradas. Rechazar
  campos adicionales en navegador y Worker. Las fechas las añade Analytics Engine.
- Nunca registrar búsquedas, direcciones, coordenadas, precios o perfiles de
  vehículo, estación seleccionada, mensajes, correos, URLs completas, errores
  legibles, IP, agente de usuario, identificador o huella del visitante. El Worker
  no activa logs de peticiones. El transporte de Cloudflare recibe una IP, que
  no se incorpora al evento ni a los logs de aplicación.
- Respetar Do Not Track y Global Privacy Control. En el cliente, máximo 60 eventos
  por carga y dos segundos entre eventos iguales; sin persistencia ni reintentos.
  La pérdida o bloqueo de analítica nunca bloquea una función de FuelShift.

## Qué significan los datos

| Medición                                  | Alcance real                                                           |
| ----------------------------------------- | ---------------------------------------------------------------------- |
| Visitas y páginas (CWA)                   | Tráfico observado. Una visita no equivale a una persona única          |
| Uso de mapa/rutas/comparador/estadísticas | Vistas de sección y acciones enumeradas; nunca trayectorias            |
| Filtros                                   | Categoría usada, sin el valor elegido; repetición limitada             |
| Búsqueda sin resultados                   | Solo tipo de búsqueda; mapa espera 800 ms tras escribir                |
| Planificación                             | Resultado correcto del cálculo, no viaje realizado; sin datos de ruta  |
| Estrategia                                | Selección explícita de rápida, equilibrada o económica                 |
| Errores funcionales                       | Categoría del fallo, sin mensaje ni stack trace                        |
| Rendimiento                               | CWA: carga y Core Web Vitals; no toda visita genera todas las métricas |
| Sugerencias                               | Apertura, envío aceptado o fallo; no contenido ni correo               |

Bloqueadores, preferencias, límites del cliente, fallos de red y muestreo impiden
presentar estas cifras como contadores exhaustivos. Consultar Analytics Engine
con `SUM(_sample_interval)`, etiquetando los resultados como **eventos estimados**.
No mezclar periodos ni rellenar huecos con datos inventados.

## Coste, conservación y límites

Fuentes oficiales comprobadas el 12-12-2026:

- [CWA](https://developers.cloudflare.com/web-analytics/about/): gratuito.
  [FAQ](https://developers.cloudflare.com/web-analytics/faq/): sin eventos propios,
  sin guardar query strings, seis meses consultables; puede ser bloqueado.
  [Límites](https://developers.cloudflare.com/web-analytics/limits/): diez sitios
  no proxificados; sin límite de sitios proxificados; Free no admite reglas.
- [RUM](https://developers.cloudflare.com/web-analytics/get-started/rum-beacon/):
  no accede a cookies ni almacenamiento del navegador. La IP recibida por RUM se
  descarta en el centro de datos; no se guarda en sus bases o logs. Puede procesar
  datos fuera de la región de origen. Esto describe RUM, no todos los servicios
  y registros técnicos de Cloudflare.
- [Analytics Engine](https://developers.cloudflare.com/analytics/analytics-engine/pricing/):
  Free incluye 100.000 puntos y 10.000 consultas al día. La página indica que aún
  no factura su uso y anuncia condiciones futuras: revisarlas antes de activar.
  No cambiar a Paid ni añadir métodos de pago para sortear límites.
- [Retención](https://developers.cloudflare.com/analytics/analytics-engine/limits/):
  **tres meses**, no un plazo garantizado de 90 días. CWA permite consultar los
  seis meses anteriores. La analítica no crea históricos propios.
- [Worker Free](https://developers.cloudflare.com/workers/platform/limits/):
  100.000 peticiones/día de cuenta y 10 ms CPU por invocación. Comparte cuota con
  rutas y sugerencias: separar código no reserva ni aísla cuota.

El límite de cliente no protege contra clientes hostiles. CORS tampoco autentica
peticiones. Sin estado compartido no hay un techo global de eventos implementado.
El volumen del colector puede perjudicar a rutas y sugerencias; vigilar cuenta y
desactivar analítica antes de acercarse al límite. Los rechazos también cuentan
como peticiones Worker. No se promete protección completa frente a abuso.

## Consulta y activación pendientes

Los datos solo se consultan en la cuenta privada de Cloudflare o mediante su API
con permiso `Account Analytics Read`. Ninguna credencial se incluye en el
navegador. Consultas de ejemplo: `workers/analytics/queries.sql`.

Antes de activar, el propietario debe aprobar esta ADR, comprobar Free y sus
cuotas, verificar tratamiento/transferencias y la base jurídica de la información
de privacidad preparada, decidir el riesgo de cuota compartida y revisar el diff.
La implementación de CSP y privacidad es condicional: sin flags sigue describiendo
el funcionamiento actual. La activación y su comprobación real se autorizan aparte.
Véase [configuración y desactivación](../analitica.md).

## Alternativas

CWA solo no mide las acciones solicitadas. D1 está reservado a sugerencias.
No se añaden otra base de datos, Google Analytics, proveedor de eventos ni panel
administrativo: la propuesta aprovecha Cloudflare y conserva exportación estática.
