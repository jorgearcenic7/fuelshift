# 0014. Analítica privada con Web Analytics y Analytics Engine

Estado: **Aceptada parcialmente** (13-12-2026), estado confirmado expresamente por
el propietario tras la revisión independiente. Propuesta el 12-12-2026. El
propietario ha configurado Cloudflare Web Analytics con instalación manual, como
prevé esta ADR, y ha pedido reforzar el colector frente al abuso. La activación del
colector y de las variables del build sigue requiriendo autorización expresa; el
Worker continúa con `ANALYTICS_ENABLED=false`. No amplía la excepción D1 de la ADR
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
- **Envío agrupado (13-12-2026):** el navegador cuenta en memoria las combinaciones
  repetidas y envía un lote `{ events: [{ event, page, detail, count }] }` al
  ocultar la página, a los 15 s o al reunir 30 combinaciones. Va como `text/plain`,
  que no exige preflight CORS: un lote cuesta una petición Worker en vez de dos
  por evento. El colector escribe un punto por combinación con `double1 = count`.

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
con `SUM(_sample_interval * double1)`, etiquetando los resultados como **eventos estimados**.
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

### Protección frente al abuso (13-12-2026)

Fuentes leídas ese día: [límites de Workers](https://developers.cloudflare.com/workers/platform/limits/)
(25-11-2026): 100.000 peticiones al día por cuenta Free, reinicio a medianoche UTC
y error 1027 al superarlas. [Analytics Engine](https://developers.cloudflare.com/analytics/analytics-engine/limits/)
(23-4-2026): 250 puntos por invocación, 100.000 puntos y 10.000 consultas al día en
Free, «you will not be billed» por ahora. [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)
(6-11-2026): `workers_dev = false` y redesplegar desactiva esa ruta.

| Medida                                                                | Qué protege                                     | Qué no protege                                  |
| --------------------------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------- |
| Lotes `text/plain` sin preflight                                      | Divide el consumo legítimo de peticiones        | Nada frente a un atacante                       |
| Rechazos baratos antes del cuerpo (interruptor, origen, tipo, tamaño) | CPU y escrituras                                | La petición ya cuenta en la cuota diaria        |
| Tope de 120 lotes por minuto e isolate, en memoria                    | Escrituras en Analytics Engine y CPU            | Es aproximado; cada isolate cuenta por separado |
| Lote cerrado de 30 combinaciones y 60 eventos, 4 kB                   | Volumen por petición y datos fuera del catálogo | Repetición de lotes válidos                     |
| Vigilancia y desactivación de la ruta                                 | Corta la exposición ante una avalancha          | Requiere actuar a mano                          |

**Descartado: binding de Rate Limiting.** Su [documentación](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
(12-11-2026) no indica disponibilidad ni coste en Free, sus contadores son
aproximados por ubicación y desaconseja usar la IP como clave, la única disponible
aquí. Tampoco evitaría que la petición cuente en la cuota. Se puede reconsiderar si
Cloudflare confirma que es gratuito, con una ADR nueva.

Riesgo residual aceptado: ningún código del Worker impide que una avalancha
contra `workers.dev` consuma la cuota diaria compartida con rutas y sugerencias.
Las páginas leídas no aclaran si una ruta desactivada sigue sumando peticiones.
Respuesta prevista: desactivar `workers_dev` del colector, retirar las variables del
build y revisar el panel de uso de la cuenta. Nunca activar un plan de pago.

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

## Revisión de privacidad del 13-12-2026

| Punto                                        | Estado                            | Evidencia                                                                                                                                                                                                                                                                                             |
| -------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Almacenamiento en el navegador (CWA)         | **Evidencia documental**          | La [página de producto](https://www.cloudflare.com/web-analytics/) dice que no usa «any client-side state, such as cookies or localStorage» ni «fingerprint» para la analítica. La página RUM no se pudo leer ese día; su afirmación sobre el descarte de la IP procede de la revisión del 12-12-2026 |
| Almacenamiento (colector propio)             | **Resuelto por diseño**           | Contadores en memoria, sin cookies, IDs ni `localStorage`; lo verifican pruebas unitarias y E2E                                                                                                                                                                                                       |
| Rol de Cloudflare en CWA                     | **Pendiente** (propietario)       | La [política de privacidad](https://www.cloudflare.com/privacypolicy/) (4-11-2025, §6) no nombra Web Analytics entre los casos en que actúa como encargado. El DPA v6.4 (§2.3) la declara encargado cuando trata datos por cuenta del cliente                                                         |
| Transferencias                               | **Evidencia parcial**             | Igual que en la ADR 0013, punto 3: Marco de Privacidad y cláusulas tipo según la política y el DPA; listado del Marco no verificado                                                                                                                                                                   |
| Necesidad de consentimiento (art. 22.2 LSSI) | **Pendiente** (decisión jurídica) | Ni CWA ni el colector guardan nada en el dispositivo según lo anterior. Queda por valorar si el script de medición supone «acceso» en el sentido de las Directrices 2/2023 del CEPD (versión final, 16-10-2024), cuyo PDF no se pudo leer en esta revisión                                            |
| Base jurídica                                | **Pendiente** (decisión jurídica) | El texto preparado usa interés legítimo (art. 6.1.f RGPD) con oposición mediante DNT/GPC o contacto                                                                                                                                                                                                   |

Activar las variables del build exige que el propietario decida expresamente los
puntos pendientes; el texto de `/privacidad` solo se publica con ellos resueltos.

## Alternativas

CWA solo no mide las acciones solicitadas. D1 está reservado a sugerencias.
No se añaden otra base de datos, Google Analytics, proveedor de eventos ni panel
administrativo: la propuesta aprovecha Cloudflare y conserva exportación estática.
