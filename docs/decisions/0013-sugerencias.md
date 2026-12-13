# 0013. Sugerencias con un Worker independiente, D1 y Turnstile

Estado: **Aceptada parcialmente** (10 de diciembre de 2026). El propietario aprueba
la arquitectura técnica (Worker independiente, D1 y Turnstile, en planes gratuitos),
la fase 1 del formulario y los plazos de conservación de D4. Quedan pendientes de
su decisión los puntos legales de la sección «Privacidad» y toda la activación:
crear la base de datos, el widget y los secretos, desplegar, ampliar la CSP y
publicar el texto en `/privacidad`. Hasta entonces la web no muestra ningún acceso
a las sugerencias y el Worker responde 503. No modifica el Worker de rutas ni sus
cuotas (ADR 0007).

Preparación V2 (12-12-2026): recepción privada y comprobación de conservación listas
en [operación de sugerencias](../sugerencias-operacion.md), con consultas SQL de
solo lectura probadas. Se conserva el estado **aceptada parcialmente**: completar
la preparación técnica no resuelve los puntos legales ni autoriza recursos,
secretos, cambios de CSP, publicación o activación.

La [ADR 0015](0015-capacidad-sugerencias.md), aprobada después, añade el techo
atómico de 5000 sugerencias conservadas. No modifica los plazos ni autoriza la
activación pendiente de esta decisión.

Recursos creados por el propietario (diciembre de 2026): D1 `fuelshift-sugerencias`
con jurisdicción UE y migración 0001; widget Turnstile gestionado sin
pre-clearance; secretos `TURNSTILE_SECRET_KEY` y `VISITOR_SALT`; Worker desplegado
con `FEEDBACK_ENABLED=false` (OPTIONS 204 y POST 503 comprobados) y cron de purga
registrado. El formulario sigue apagado: faltan los puntos de privacidad pendientes
de la revisión del 13-12-2026 y la autorización expresa de activación.

Cierre de privacidad (13-12-2026): la prueba del widget real ya está hecha y
`localhost` se ha retirado del widget (véase [evidencias reales](#evidencias-reales-del-widget-y-del-worker-13-12-2026)).
El propietario ha tomado las [decisiones de privacidad](#decisiones-del-propietario-13-12-2026):
DPA por el contrato Self-Serve, D1 en la UE, aceptación informada antes de cargar
Turnstile con el correo como alternativa y casilla propia para el correo. Están
implementadas y el texto de `/privacidad` solo aparece en un build con el servicio
configurado. La comprobación del registro del Marco de Privacidad está completada:
Cloudflare, Inc. figura activa (véase [comprobación del DPF](#comprobación-del-data-privacy-framework-revisor-independiente-13-12-2026)).
Quedan la verificación de `siteverify` con el primer envío real y la autorización
expresa de activación. Nada de esto certifica el cumplimiento legal.

## Contexto

La web es estática ([ADR 0001](0001-exportacion-estatica.md)) y no tiene base de
datos ([ADR 0002](0002-sin-base-de-datos.md)). Recoger ideas y avisos de precios
incorrectos exige un punto de recepción con validación, antispam, límite de envíos
y una recepción privada, con coste de 0 €/mes y el mínimo de datos personales.

## Decisión

### D1. Worker propio

`workers/feedback` (`fuelshift-sugerencias`) recibe `POST /sugerencias`. No comparte
presupuesto ni almacenamiento con el Worker de rutas, pero sí las cuotas diarias de
la cuenta de Cloudflare (D3). Solo reutiliza, sin modificarla, la seudonimización
de red de `workers/routing/src/visitor.ts`, con un `VISITOR_SALT` propio.

El orden de comprobación es:

1. Interruptor y configuración completa.
2. Origen permitido (CORS).
3. Cuerpo JSON de 16 KiB como máximo.
4. Campo trampa.
5. Contrato compartido (`src/domain/feedback.ts`).
6. Turnstile.
7. Reserva atómica del límite de envíos.
8. Guardado.

Nada anterior a la reserva lee ni escribe en D1: un intento rechazado por origen,
tamaño, trampa, contrato o Turnstile no gasta la cuota de la base. Turnstile va
antes que D1 porque es gratuito; a cambio, un token válido se consume aunque el
límite responda 429. Si el guardado falla, la reserva se libera: un envío no
guardado no consume el límite.

**Límites compartidos con el formulario.** La web envía siempre lo que devuelve
`prepareFeedback` (`src/domain/feedback.ts`), el mismo texto que valida el Worker:

- El mensaje se normaliza a NFC, sin controles ni mitades sueltas de pares
  sustitutos, y se cuenta en puntos de código (2000 como máximo).
- El contexto se recorta antes de enseñarlo: hasta 8 filtros de 80 caracteres; si
  hay más, el último resume los que faltan («+3 filtros más»). Una vista o
  instalación fuera de formato se omite en lugar de bloquear el envío.
- El token debe ser ASCII imprimible.
- 16 KiB cubren el peor envío válido (unos 15 KB: 2000 emojis de 4 bytes, correo y
  filtros con caracteres de 3 bytes y un token de comillas escapadas). Las pruebas
  del Worker lo envían y comprueban que se guarda.

### D2. D1 como excepción acotada a la ADR 0002

Las sugerencias se guardan en D1 (`migrations/0001_sugerencias.sql`). Es la única
base de datos del proyecto y solo contiene sugerencias. Los datos públicos siguen
siendo JSON estáticos y la ADR 0002 no se reescribe. `AGENTS.md` lo recoge como
excepción.

| Tabla            | Contenido                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------------- |
| `suggestions`    | Identificador aleatorio, fecha, tipo, mensaje, correo opcional, contexto, estado                      |
| `submission_log` | Identificador aleatorio de la reserva, hash seudónimo de la red y fecha; sin enlace con la sugerencia |

El contexto solo admite la vista, filtros por nombre y el identificador de una
instalación. La web nunca envía coordenadas, la ubicación del usuario ni el texto
buscado. El Worker rechaza un contexto con otra forma; la web nunca lo produce,
porque lo recorta a los mismos límites (D1).

Se recomienda crear la base con `--jurisdiction=eu`. La documentación indica que
entonces la base «only run and store data within a region». Es una opción que
solo puede elegirse al crearla ([ubicación de datos](https://developers.cloudflare.com/d1/configuration/data-location/)).
Ni esa página ni la de [precios](https://developers.cloudflare.com/d1/platform/pricing/)
dicen expresamente si está disponible en Workers Free ni si tiene coste. Hay que
confirmarlo antes de crearla; si no fuera gratuita o no estuviera disponible,
detenerse para que el propietario decida. No se crea automáticamente una base en
otra ubicación. La jurisdicción no limita dónde se ejecuta el Worker: solo la base.

### D3. Antispam y límites

- **Turnstile** (gratuito), verificado en el servidor con `siteverify`:
  - Se exige `success`, la acción `sugerencia` y un dominio de `ALLOWED_ORIGINS`,
    como recomienda la [validación en el servidor](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
    («Validate the action and hostname when specified»).
  - No se envía la IP del visitante: `remoteip` es opcional.
  - La llamada tiene un tiempo máximo de 10 s.
- **Campo trampa** `website`: si llega relleno, se responde 201 sin guardar ni
  verificar.
- **Límite de envíos en D1:** 3 cada 10 minutos y 10 al día por visitante
  seudónimo, y 300 al día en total.
  - Es atómico. Una única sentencia `INSERT … SELECT … WHERE` inserta la reserva
    solo si, contándola, no se supera ningún límite. El Worker comprueba después
    `meta.changes`.
  - D1 procesa las consultas de cada base de una en una («Each individual D1
    database is inherently single-threaded, and processes queries one at a time»,
    [límites de D1](https://developers.cloudflare.com/d1/platform/limits/)). Dos
    envíos simultáneos no pueden ver el mismo recuento.
  - Las pruebas lanzan 6 envíos simultáneos de un visitante y 3 de redes
    distintas con el total casi agotado. Con el código anterior (recuento y
    guardado separados) las dos pruebas fallaban; con la reserva atómica pasan.
- **Capacidad conservada (ADR 0015):** hasta 5000 sugerencias de cualquier estado.
  Un guard atómico en el INSERT definitivo evita superar el techo con envíos
  simultáneos. Al llenarse se libera la reserva y se responde 503 `disabled`, sin
  modificar ni borrar registros existentes para admitir otro.
- **Reutilización del token.** Cloudflare avisa de que dos validaciones casi
  simultáneas del mismo token pueden tener éxito antes de que se propague su uso.
  La reserva atómica, posterior a Turnstile, acota ese caso al límite por
  visitante: 3 envíos cada 10 minutos.
- **Recuperación en el formulario.** Turnstile reintenta solo ante errores
  pasajeros y renueva el token caducado (`retry` y `refresh-expired` en `auto`,
  sus valores por defecto; [configuración del widget](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/widget-configurations/)).
  Si el script no carga en 10 s o el widget informa de un error
  (`error-callback`), el formulario lo explica y ofrece «Reintentar la
  verificación», que vuelve a montar el widget sin perder lo escrito.
- **Binding de Rate Limiting** descartado: su documentación no indica
  disponibilidad en Workers Free y sus contadores son locales a cada ubicación.
- **Cuotas compartidas de la cuenta** (documentación consultada el 10-12-2026):
  - Workers: «Accounts on the Workers Free plan have a daily request limit of
    100,000 requests, resetting at midnight UTC» y, al superarlo, «Cloudflare
    returns Error 1027» ([límites](https://developers.cloudflare.com/workers/platform/limits/)).
    El límite se define por cuenta; la página no dice literalmente que lo
    compartan todos los Workers, así que se trata como compartido con el Worker de
    rutas.
  - D1: «When your account hits the daily read and/or write limits, you will not
    be able to run queries against D1»; «Write operations include `INSERT`,
    `UPDATE`, and `DELETE`», y los índices reducen las filas leídas y añaden una
    escrita por índice ([precios de D1](https://developers.cloudflare.com/d1/platform/pricing/)).
    Esta es la única base de la cuenta: agotarla solo afecta a las sugerencias.
  - Cron Triggers: 5 por cuenta. La página de precios cuenta como peticiones las
    ejecuciones de un Worker con Cron Trigger (ejemplo de 720 al mes para una
    ejecución por hora), sin decirlo de forma expresa. La purga horaria (D4) suma
    24 al día.
- **Protección de esas cuotas:**
  - Un intento rechazado no hace ninguna consulta a D1. Las pruebas cuentan las
    sentencias: 0 para origen, JSON, tamaño, trampa, contrato, token rechazado,
    de otra acción o sin respuesta de Turnstile; 2 para un envío aceptado.
  - Un intento con token válido pero sin hueco (429) hace una sentencia que lee
    los recuentos por índice (hasta unas 320 filas) y no inserta nada. Agotar los
    5 millones de lecturas diarias exigiría más de 15 000 desafíos de Turnstile
    resueltos en un día.
  - Los envíos guardados siguen limitados como antes: 3 cada 10 minutos y 10 al
    día por visitante, y 300 al día en total.
- **Riesgo residual (aceptado, sin coste):** cada petición al Worker cuenta para
  las 100 000 diarias, también las que se rechazan antes de leer el cuerpo. Una
  avalancha podría agotar ese día la cuota del Worker de rutas (error 1027), sin
  cargos. `FEEDBACK_ENABLED = "false"` no lo evita, porque el Worker sigue
  respondiendo. Para cortarlo habría que dejar de publicar el Worker
  (`workers_dev = false` y desplegar) o eliminarlo; la documentación no dice si las
  peticiones a un Worker sin ruta cuentan. Workers Free no ofrece una regla de
  limitación previa al Worker en `workers.dev`.

### D4. Conservación (plazos aprobados)

`workers/feedback/src/policy.ts` fija los plazos. Una purga **cada hora** (Cron
Trigger `17 * * * *`, 1 de los 5 por cuenta de Free) los aplica. Antes era diaria y
un registro de 24 h podía durar casi 48 h. Ahora cada dato se borra, como mucho, una
hora después de cumplir su plazo. Una prueba comprueba que `crons` y
`FEEDBACK_POLICY.purgeEveryHours` coinciden.

| Dato                         | Plazo                       | Borrado efectivo, como máximo | Después, en Time Travel | Cómo se elimina                                     |
| ---------------------------- | --------------------------- | ----------------------------- | ----------------------- | --------------------------------------------------- |
| Sugerencia (mensaje y tipo)  | 365 días                    | 365 días y 1 hora             | 7 días más              | `DELETE` de la fila                                 |
| Correo electrónico           | 180 días                    | 180 días y 1 hora             | 7 días más              | `UPDATE … SET email = NULL`; el mensaje se conserva |
| Correo, a petición           | Al atender la petición (D5) | Inmediato                     | 7 días más              | `UPDATE` o `DELETE` manual                          |
| Registro seudónimo de envíos | 24 horas                    | 25 horas                      | 7 días más              | `DELETE` de las reservas                            |

Time Travel: «You do not need to enable Time Travel. It is always on.» En Workers
Free permite restaurar la base a cualquier minuto de los últimos 7 días. Restaurar
«overwrites the database in place»: es la base entera, no hay restauración por
filas ([Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)).
Por tanto, lo borrado sigue siendo recuperable 7 días mediante una restauración
completa. La documentación no indica cómo desactivarlo ni purgarlo. El plazo
máximo real de cualquier dato es su plazo, más una hora, más 7 días de historial.
El texto de privacidad lo dice así.

### D5. Recepción privada: consulta y eliminación sin panel propio

No se crea ningún panel ni notificación. El propietario consulta D1 de dos formas:

- **Panel de Cloudflare:** página **D1 SQL database**, base
  `fuelshift-sugerencias`, pestaña **Console**. Se pega la consulta y se pulsa
  **Execute** ([primeros pasos con D1](https://developers.cloudflare.com/d1/get-started/)).
- **Wrangler** desde su equipo, con su sesión
  ([comandos D1](https://developers.cloudflare.com/workers/wrangler/commands/d1/)).

No hay datos en el repositorio ni en GitHub. Desde la raíz del repositorio:

```powershell
$db = "fuelshift-sugerencias"
$cfg = "workers/feedback/wrangler.toml"

# Bandeja acotada con el estado, sin correo ni contexto por defecto
npx wrangler d1 execute $db --remote --config $cfg --file workers/feedback/queries/recientes.sql
# Agregados y posibles incumplimientos de conservación, sin datos personales
npx wrangler d1 execute $db --remote --config $cfg --file workers/feedback/queries/estado.sql
npx wrangler d1 execute $db --remote --config $cfg --file workers/feedback/queries/purga-pendiente.sql
```

Los comandos para consultar correo/contexto cuando sea necesario, marcar revisada
y borrar un registro por UUID están en la guía de operación. El UUID se valida
antes de interpolarlo en SQL; no se interpolan correos libres. No se añaden
endpoints, tablas ni registros de aplicación para estas consultas privadas.

Al gestionar estas peticiones:

- Sin correo, una sugerencia solo puede localizarse si la persona aporta el texto
  y la fecha aproximada. El registro seudónimo no permite asociar envíos a nadie y
  se purga a las 24 h (como máximo 25 h).
- Tras un borrado, el dato desaparece del historial de D1 a los 7 días (D4).
- No usar `wrangler d1 export` salvo necesidad: crea una copia local que también
  habría que borrar.

### D6. Operación sin panel ni datos nuevos

La guía de operación prepara la activación del sistema existente y tres consultas
privadas: bandeja de 50 mensajes, recuentos por estado y registros que superan la
conservación más la hora del cron. No añade endpoints, tablas ni telemetría
persistida; D1 sigue dedicado exclusivamente a las sugerencias.

El propietario consulta **Cron Events** del Worker (últimas 100 invocaciones) para
comprobar la purga, las métricas de Workers para peticiones/CPU/excepciones, y D1
para filas y capacidad. No se activan Workers Logs. Cero registros vencidos no
acredita que la purga haya corrido: se contrasta con Cron Events. Los errores
controlados de D1/Turnstile devuelven 502 sin excepción y no tienen un contador
persistido propio. El preflight público preparado para la vigilancia solo prueba
CORS/disponibilidad: no verifica D1, Turnstile ni la purga. Automatizar alertas
internas requeriría autorizar acceso privado a las métricas pertinentes.

Se prepara, sin activarlo, `workers/feedback/scripts/audit.mjs`: consulta únicamente
los recuentos de conservación y el tamaño de D1 con un token **D1 Read** autorizado
por el propietario. La API actual de consultas admite ese permiso; no se exige
D1 Write/Edit. No obtiene contenido de sugerencias ni expone respuestas API en
los avisos. Devuelve comprobaciones agregadas para la vigilancia existente y
avisa por datos fuera de plazo o capacidad desde el 70 % (85 % crítico). No
acredita la última purga ni sustituye Cron Events. El token permite leer D1 más
allá de este script; habilitarlo sigue siendo una decisión expresa de seguridad.

## Seguridad: comprobaciones realizadas (10-12-2026)

| Aspecto              | Resultado                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Límites concurrentes | Reserva atómica en una sentencia; pruebas de concurrencia por visitante y global, que fallaban con la versión anterior.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Abuso                | Origen, tamaño (también sin `Content-Length`), trampa, contrato, Turnstile y límites, en ese orden. El CORS no protege frente a clientes que no son navegadores; esa barrera es Turnstile. Nada de lo rechazado antes de la reserva consulta D1 (D3).                                                                                                                                                                                                                                                                                                                                                                                                       |
| Cuotas compartidas   | Las peticiones de Workers son una cuota diaria por cuenta, compartida con el Worker de rutas; las filas de D1, otra por cuenta. Los intentos rechazados no consultan D1; el riesgo residual sobre las peticiones está descrito en D3.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Turnstile            | Verificación en el servidor con secreto, acción y dominio; tiempo máximo de 10 s; un fallo o una respuesta no JSON nunca guardan. El token es de un solo uso y válido 300 s.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Dominio (`hostname`) | Se compara con los dominios de `ALLOWED_ORIGINS`. Un origen mal escrito se ignora en lugar de romper la petición. Con `workers_dev` y `preview_urls = false`, solo se publica la URL principal del Worker.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Secretos             | `TURNSTILE_SECRET_KEY` y `VISITOR_SALT` solo como secretos de Wrangler; no hay ninguno en el repositorio. La clave pública del widget es pública por diseño. `.dev.vars*` se añade a `.gitignore` para que los secretos de desarrollo local no puedan subirse por error.                                                                                                                                                                                                                                                                                                                                                                                    |
| Registros            | Sin Workers Logs (`observability.enabled = false`) y sin `console` en el Worker. `wrangler tail` mostraría las peticiones en directo; no usarlo con el servicio activo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| CSP actual           | No cambia con el servicio desactivado: sin URL ni clave en el build, la web no carga Turnstile ni llama al Worker. La pantalla de carga solo añade un `<style>` en línea (permitido por `style-src 'unsafe-inline'`).                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| CSP al activar       | Según la [guía de CSP de Turnstile](https://developers.cloudflare.com/turnstile/reference/content-security-policy/): `https://challenges.cloudflare.com` en `script-src` y en una nueva directiva `frame-src`. Además, el origen exacto del Worker en `connect-src`. Probado en local (Chromium, build E2E, widget simulado que inserta un iframe de `challenges.cloudflare.com`), añadiendo una directiva cada vez: con la CSP actual se bloquea `api.js` (`script-src`); con solo `script-src`, el iframe (`frame-src`) y el envío (`connect-src`); con la CSP completa, ninguna violación y el envío llega. No sustituye a la prueba con el widget real. |

## Verificación de coste (documentación oficial, revisada 12-12-2026)

| Servicio           | Límite Free                                                                                     | Al superarlo                                                         | Fuente                                                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Workers            | 100 000 peticiones/día por cuenta (se reinicia a medianoche UTC); 10 ms de CPU; 5 Cron Triggers | Error 1027 (peticiones) o 1102 (CPU); no se describe ningún cargo    | [Límites](https://developers.cloudflare.com/workers/platform/limits/)                                                               |
| D1                 | 5 M filas leídas y 100 000 escritas al día; 500 MB por base, 5 GB por cuenta; 10 bases          | «you will not be able to run queries against D1»; Free no se factura | [Precios](https://developers.cloudflare.com/d1/platform/pricing/), [límites](https://developers.cloudflare.com/d1/platform/limits/) |
| D1 Time Travel     | 7 días; siempre activo                                                                          | «no additional costs»                                                | [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)                                                          |
| Turnstile          | Gratuito; 20 widgets; 10 dominios por widget; desafíos ilimitados; analítica de 7 días          | —                                                                    | [Planes](https://developers.cloudflare.com/turnstile/plans/)                                                                        |
| Token de Turnstile | Válido 300 s y de un solo uso (detección de reutilización eventualmente consistente)            | —                                                                    | [Validación](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)                                       |

Ninguna página indica si hace falta un medio de pago en el plan Free. Antes de
activar, el propietario debe comprobar en el panel que la cuenta sigue en Workers
Free y que no se ha añadido ningún plan de pago.

Uso de D1 por petición:

- **Envío aceptado:** 2 sentencias, la reserva y la sugerencia. Escriben 2 filas
  más las de sus índices.
- **Rechazado antes de la reserva** (origen, tamaño, trampa, contrato o Turnstile):
  ninguna consulta.
- **Limitado (429):** una sentencia que lee los recuentos y no inserta nada.
- **Purga horaria:** 3 sentencias por índice; solo escriben las filas que borran o
  modifican.

El total de 300 envíos al día acota las escrituras normales. La ADR 0015 añade un
techo atómico de 5000 sugerencias conservadas, antes de poder acumular las 109.500
que permitía solo la retención anual. El techo reduce el crecimiento, pero no
garantiza matemáticamente un tamaño SQLite menor que 500 MB: hay que vigilar el
tamaño real, índices, fragmentación y cuotas compartidas. El recuento en cada
INSERT y las consultas privadas consumen también filas leídas. No se recortan
plazos ni se amplía presupuesto automáticamente. El Worker empaquetado ocupó
unos 13 KiB en la comprobación anterior
(`wrangler deploy --dry-run`, sin publicar); no se ha repetido.

## Privacidad

### Fuentes oficiales consultadas (10-12-2026)

Lo que sigue es lo que dicen los documentos, no una conclusión jurídica.

- **Acuerdo de tratamiento** ([Customer DPA](https://www.cloudflare.com/cloudflare-customer-dpa/),
  versión 6.4, en vigor desde el 3 de abril de 2026):
  - Cloudflare «is a Processor (or sub-Processor, as applicable)» (§2.3).
  - Forma parte del «Self-Serve Subscription Agreement». Ese contrato
    ([términos](https://www.cloudflare.com/terms/), actualizado el 12 de septiembre
    de 2025, §6.1) lo incorpora «by reference» cuando el contenido del cliente
    incluye datos personales de interesados europeos.
  - Ninguno de los dos menciona expresamente el plan Free.
- **Transferencias:**
  - El DPA aplica las cláusulas contractuales tipo de la UE (§6.2.a; módulo 2 si el
    cliente es responsable), el anexo británico y la adaptación suiza.
  - Además, reconoce el Marco de Privacidad de Datos (§6.4).
  - La [política de privacidad](https://www.cloudflare.com/privacypolicy/) (en vigor
    desde el 4 de noviembre de 2025, §7) se ampara en las certificaciones del Marco
    UE-EE. UU., la extensión británica y el marco suizo. En su defecto, en las
    cláusulas tipo.
- **Turnstile** ([anexo de privacidad](https://www.cloudflare.com/turnstile-privacy-policy/),
  actualizado el 18 de junio de 2025):
  - Trata «client IP address, TLS Fingerprint, User-Agent Header and Sitekey and
    associated origin» (§3).
  - Es encargado para detectar robots y «data controller of Signals that we process
    to improve Turnstile's bot detection capabilities» (§4), con base en su interés
    legítimo (§5).
  - No fija plazo de conservación ni menciona un mecanismo de transferencia. Se
    declara complementario de la política general, que sigue aplicándose.
  - Sobre cookies dice que las señales son «strictly necessary» y remite a la
    política de cookies de Cloudflare.
- **Subencargados:** hay una [lista publicada](https://www.cloudflare.com/gdpr/subprocessors/).
  El DPA (§4.4) prevé avisar con 30 días de antelación y 10 días para oponerse.
- **Copias:** el DPA menciona copias de seguridad para restauración sin fijar plazo.
  En D1 consta el historial de 7 días (D4).

### Requiere decisión del propietario o asesoría legal (no verificado)

1. **Contrato con Cloudflare:** si el DPA queda aceptado para una cuenta Free con la
   mera incorporación por referencia, o si conviene aceptarlo expresamente en el
   panel.
2. **Roles:** Cloudflare es encargado para el Worker, D1 y la detección de
   Turnstile, y responsable independiente para mejorar Turnstile. Hay que decidir
   si esa segunda finalidad exige informar de algo más o recabar otra base. Y si
   basta el interés legítimo del responsable de FuelShift para usar Turnstile.
3. **Transferencias de Turnstile:** el anexo no indica mecanismo propio. Que aplique
   el de la política general (Marco de Privacidad y, en su defecto, cláusulas tipo)
   es una interpretación pendiente de confirmar.
4. **Cookies y acceso al dispositivo:** la página actual dice que FuelShift «no usa
   cookies». Las páginas leídas no aclaran si el widget estándar guarda algo en el
   navegador. Antes de activar hay que comprobarlo en el navegador con el widget
   real y valorar la exención de «estrictamente necesario» (art. 22.2 LSSI).
5. **Bases jurídicas del formulario:** interés legítimo para el mensaje y el
   contexto; consentimiento para el correo. Hay que confirmarlas.
6. **Jurisdicción UE de D1:** si está disponible y es gratuita (D2), cambia la
   frase sobre la ubicación.

### Revisión del 13-12-2026 con fuentes oficiales

Solo se da por resuelto lo que acredita un hecho o un texto oficial leído ese día.

| Punto                          | Estado                                      | Evidencia                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------ | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. DPA en cuenta Free          | **Pendiente** (propietario)                 | DPA v6.4 (3-4-2026) «forms part of the Main Agreement», que puede ser el «Self-Serve Subscription Agreement»; no menciona el plan Free. Recomendación: aceptarlo o descargarlo expresamente en el panel si se ofrece                                                                                                                                                                                                                                                                                                                                                                               |
| 2. Roles e interés legítimo    | **Pendiente** (decisión jurídica)           | Anexo de Turnstile (18-6-2025): encargado para detectar robots y «data controller» para mejorarlo, con interés legítimo propio; el cliente determina la base del primer tratamiento                                                                                                                                                                                                                                                                                                                                                                                                                |
| 3. Transferencias de Turnstile | **Evidencia parcial**                       | El anexo se declara complementario de la política general. La [política](https://www.cloudflare.com/privacypolicy/) (4-11-2025, §7) se ampara en el Marco de Privacidad UE-EE. UU. y, si decae, en cláusulas tipo; el DPA (§6.4) declara cumplir el Marco. El listado oficial del Marco no se pudo leer sin navegador (resuelto después: véase la comprobación del DPF del 13-12-2026)                                                                                                                                                                                                             |
| 4. Cookies y almacenamiento    | **Hecho técnico resuelto** (ver evidencias) | La documentación de [pre-clearance de Turnstile](https://developers.cloudflare.com/turnstile/concepts/pre-clearance-support/) (redirige a «Clearance») (23-10-2026) indica que el widget emite por defecto un token de un solo uso y solo con pre-clearance añade `cf_clearance`. El widget se creó sin pre-clearance. La prueba real observó `cf.turnstile.u` en Local Storage (normal e incógnito), ninguna cookie de ese dominio en incógnito y cuatro cookies de Cloudflare de origen no determinado en la sesión normal ([evidencias](#evidencias-reales-del-widget-y-del-worker-13-12-2026)) |
| 5. Bases jurídicas             | **Pendiente** (decisión jurídica)           | Art. 22.2 LSSI (versión de 11-5-2014) exime el acceso «estrictamente necesario» para un servicio «expresamente solicitado». Guía de cookies de la AEPD: no se pudo extraer en esa primera lectura; se analiza en el [análisis jurídico preliminar](#análisis-jurídico-preliminar-13-12-2026-no-es-asesoría-ni-declara-cumplimiento)                                                                                                                                                                                                                                                                |
| 6. Jurisdicción UE de D1       | **Resuelto**                                | Base creada con `--jurisdiction=eu`. El texto propuesto deja de llevar corchetes en ese punto                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

Ninguna de estas fuentes sustituye una conclusión jurídica. Activar el formulario
exige que el propietario decida expresamente los puntos 1, 2, 3 y 5 y que la prueba
del punto 4 no contradiga el texto publicado. El punto 4 se cierra en el apartado
siguiente como hecho técnico, y los puntos 1 a 5 en las
[decisiones del propietario](#decisiones-del-propietario-13-12-2026).

### Evidencias reales del widget y del Worker (13-12-2026)

Observaciones del propietario con el widget real (modo gestionado, pre-clearance
desactivado), inspeccionando DevTools a mano. Son hechos técnicos limitados a
Chrome, a su versión de ese día y a la configuración probada.

| Comprobación                                 | Resultado                                                         | Alcance y límites                                                                                                                 |
| -------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Desafío gestionado                           | Superado en Chrome normal y en incógnito                          | Firefox y Safari no probados                                                                                                      |
| Pre-clearance                                | Desactivado en el widget                                          | Según [Clearance](https://developers.cloudflare.com/cloudflare-challenges/concepts/clearance/), sin él no se emite `cf_clearance` |
| Local Storage de `challenges.cloudflare.com` | Clave `cf.turnstile.u` en la sesión normal y en incógnito         | Cloudflare no documenta su contenido, finalidad ni duración (ver abajo)                                                           |
| Cookies en incógnito                         | Ninguna de `challenges.cloudflare.com`                            | —                                                                                                                                 |
| Cookies en la sesión normal                  | Cuatro cookies de Cloudflare                                      | Origen no determinado: no se pudo atribuir al widget ni descartar que vinieran de otros servicios o visitas de Cloudflare         |
| Session Storage                              | Vacío en la prueba normal                                         | —                                                                                                                                 |
| Prueba automatizada                          | `scripts/probe-turnstile-storage.mjs` no completó el desafío real | Las conclusiones proceden solo de la inspección manual                                                                            |
| Hostnames del widget                         | `localhost` añadido para la prueba y retirado                     | Al activar, confirmar que solo queda el dominio de producción                                                                     |
| Worker apagado                               | OPTIONS 204 y POST 503                                            | No ejercita D1 ni Turnstile                                                                                                       |
| `siteverify` en el Worker                    | Implementado y cubierto con pruebas simuladas                     | **Pendiente** de verificar con un envío real (paso 4 de la activación definitiva)                                                 |

Documentación oficial leída el 13-12-2026 sobre ese almacenamiento:

- La [lista de cookies de Cloudflare](https://developers.cloudflare.com/fundamentals/reference/policies-compliances/cloudflare-cookies/)
  (modificada el 10-11-2026) no nombra Turnstile, `challenges.cloudflare.com`,
  `cf.turnstile.u` ni el almacenamiento local.
- La documentación completa de Turnstile no menciona `localStorage` ni
  `cf.turnstile.u`. Su introducción dice que Turnstile «does not access, store, or
  transmit user communications, form entries, or other page inputs». Solo las
  guías para WebView de aplicaciones nativas piden habilitar «cookies and local
  storage».
- El [anexo de privacidad](https://www.cloudflare.com/turnstile-privacy-policy/)
  (18-6-2025, §6) califica las señales de «strictly necessary for the purpose of
  detecting and blocking bots», sin nombrar ninguna cookie ni almacenamiento.

**Carga solo tras aceptar la verificación.** El script se inserta únicamente desde
`TurnstileWidget`, que el formulario solo monta después de que la persona pulse
«Aceptar y verificar», y nunca sin configuración del servicio. La prueba E2E
«Turnstile solo se descarga tras aceptar la verificación» comprueba que ni la
página, ni abrir el formulario, ni escribir e intentar enviar piden nada a
`challenges.cloudflare.com`, y que al aceptar se pide `api.js` una vez.

**Conclusiones técnicas.**

- FuelShift no crea cookies. Tras aceptar la verificación, el código de Cloudflare
  escribe al menos `cf.turnstile.u` en el almacenamiento local de su propio origen
  y su script recoge y envía señales del navegador (IP, huella TLS, agente de
  usuario, según el anexo). Las cuatro cookies de la sesión normal no pueden
  atribuirse ni descartarse; la página informa de ellas sin atribuirlas.
- Sin aceptar la verificación no se descarga nada de Turnstile.
- «No usa cookies» es literalmente cierto, pero incompleto con el servicio activo:
  la página lo sustituye por una descripción del almacenamiento observado.

### Análisis jurídico preliminar (13-12-2026; no es asesoría ni declara cumplimiento)

Fuentes oficiales leídas ese día:

- **LSSI, art. 22.2** ([BOE, texto consolidado](https://www.boe.es/buscar/act.php?id=BOE-A-2002-13758);
  el artículo se modificó por última vez con efectos de 11-5-2014): exige
  consentimiento informado para «utilizar dispositivos de almacenamiento y
  recuperación de datos en equipos terminales», salvo el acceso técnico para
  transmitir una comunicación o «en la medida que resulte estrictamente necesario,
  para la prestación de un servicio de la sociedad de la información expresamente
  solicitado por el destinatario».
- **AEPD, [Guía sobre el uso de las cookies](https://www.aepd.es/guias/guia-cookies.pdf)**
  (el PDF vigente indica «Guía actualizada en mayo 2024»):
  - Se aplica a «cookies y tecnologías similares» y también al fingerprinting (§1).
  - Exceptúa las cookies para «Estrictamente prestar un servicio expresamente
    solicitado por el usuario». Recoge del Dictamen 4/2012 del GT29 las «Cookies de
    seguridad del usuario», con el ejemplo de «detectar intentos erróneos y
    reiterados de conexión» (nota 13).
  - Una cookie con varias finalidades solo queda exceptuada para las exentas (§1).
  - Recomienda informar, al menos genéricamente, también de las exceptuadas.
- **GT29, [Dictamen 4/2012](https://ec.europa.eu/justice/article-29/documentation/opinion-recommendation/files/2012/wp194_en.pdf)**
  (WP194, §3.3): la exención se extiende a cookies «set for the specific task of
  increasing the security of the service that has been explicitly requested by the
  user», pero no a la seguridad de «third party services that have not been
  explicitly requested». En publicidad de terceros, finalidades como «product
  improvement» no se consideran exentas (§4.2).
- **CEPD, [Directrices 2/2023](https://www.edpb.europa.eu/system/files/2024-10/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_v2_en_0.pdf)**
  (versión 2.0, 7-10-2024): el código JavaScript que ordena al navegador enviar
  información «clearly falls within the scope of Article 5(3)» (§33), igual que
  recoger el agente de usuario para fingerprinting (§43). No analizan las
  exenciones: remiten a cada caso y a las autoridades nacionales (§4 y §40).

**Valoración del art. 22.2 LSSI para Turnstile.**

1. _Aplicabilidad (lectura técnica bien fundada)._ La escritura de
   `cf.turnstile.u` y la recogida de señales por JavaScript son almacenamiento y
   acceso en el terminal según la AEPD (tecnologías similares y fingerprinting) y
   el CEPD (§33 y §43). No basta con decir que no hay cookies.
2. _A favor de la exención (interpretación)._ Se carga solo cuando la persona abre
   el formulario, es decir, cuando solicita el servicio de envío; su finalidad es
   proteger ese mismo servicio frente a abusos, análoga a las «cookies de seguridad
   del usuario» y al «controlar el fraude vinculado a la seguridad del servicio»
   que la guía de la AEPD incluye entre las cookies técnicas; hay un canal
   alternativo (el correo del responsable).
3. _En contra o sin resolver._ El almacenamiento es de un tercero, que además
   actúa como responsable independiente para mejorar Turnstile: si esa segunda
   finalidad usa el mismo dato, la exención no la cubriría (cookie polivalente).
   El contenido y la finalidad de `cf.turnstile.u` no están documentados, así que
   no puede verificarse que sirva solo a la detección. El ejemplo del GT29 es la
   seguridad del inicio de sesión; aplicarlo a un formulario antispam es una
   extensión. La calificación «strictly necessary» del proveedor no vincula.
4. _Opciones del propietario:_ (a) aplicar la exención con la transparencia ya
   preparada en `/privacidad`, asumiendo el riesgo descrito; (b) reducirlo
   exigiendo una acción expresa e informada antes de cargar el widget (requiere un
   cambio de interfaz y una revisión nueva); (c) pedir asesoría. Recomendación
   técnica: (a) es defendible pero no segura; decidirla expresamente.
5. _Decisión del propietario (13-12-2026):_ opción (b), implementada (véase el
   apartado siguiente).

### Decisiones del propietario (13-12-2026)

Decisiones de cierre del bloque 1. Son decisiones del responsable con la
justificación indicada, no una certificación de cumplimiento.

| Punto                         | Decisión                                                                                            | Fundamento y alcance                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. DPA en cuenta Free         | Se aplica por incorporación al contrato Self-Serve                                                  | [Self-Serve Subscription Agreement](https://www.cloudflare.com/terms/) («Last Updated September 12, 2025»): §2.6 regula los «Free Services» dentro del propio contrato; §6.1 dice que Cloudflare tratará los datos personales según el DPA, «which is hereby incorporated by reference into this Agreement». El §2.6 no menciona el DPA: la aplicación a Free se deduce de ambos apartados |
| 2. Roles                      | Cloudflare, encargado para Worker, D1 y detección; responsable independiente para mejorar Turnstile | Anexo de Turnstile (§4 y §5). Se informa en `/privacidad`; con la aceptación previa la persona conoce ese segundo tratamiento antes de cargar el widget                                                                                                                                                                                                                                    |
| 3. Transferencias             | Marco de Privacidad y, en su defecto, cláusulas tipo                                                | Política de privacidad (§7) y DPA (§6.2 y §6.4). Registro oficial: Cloudflare, Inc. activa a 13-12-2026 (véase el apartado siguiente)                                                                                                                                                                                                                                                      |
| 4. Turnstile (art. 22.2 LSSI) | Aceptación informada específica antes de cargarlo; correo del responsable como alternativa          | Guía de cookies de la AEPD: consentimiento obtenido «antes del momento en que se vaya a descargar un servicio» incluido en la página. Evita depender de la exención discutida arriba                                                                                                                                                                                                       |
| 5a. Mensaje, tipo y contexto  | Interés legítimo (art. 6.1.f RGPD)                                                                  | Recibir avisos de datos erróneos e ideas para un servicio público y gratuito; solo los campos del formulario, contexto visible y opcional, sin ubicación; 365 días, sin perfiles, oposición y supresión a petición                                                                                                                                                                         |
| 5b. Correo opcional           | Consentimiento específico (art. 6.1.a RGPD) con casilla propia, sin marcar                          | Sin casilla no se envía el correo; el resto de la sugerencia puede enviarse sin él. El Worker rechaza un correo sin `emailConsent: true` (contrato compartido). Retirada: escribir al responsable                                                                                                                                                                                          |
| 5c. Turnstile                 | Consentimiento (art. 22.2 LSSI y art. 6.1.a RGPD) mediante la aceptación anterior                   | Retirada: no volver a aceptar y borrar los datos del sitio `challenges.cloudflare.com`; cada token es de un solo uso                                                                                                                                                                                                                                                                       |
| 5d. Seudónimo de red          | Interés legítimo (art. 6.1.f RGPD)                                                                  | Se calcula en el Worker a partir de la IP de la petición, sin acceder al terminal. Considerando 49 del RGPD (seguridad de la red); hash con secreto, 24 h, sin enlace con la sugerencia                                                                                                                                                                                                    |
| 6. Jurisdicción UE de D1      | Se mantiene                                                                                         | Limitada a la base: el Worker puede ejecutarse en cualquier centro de datos y la documentación no detalla la ubicación del historial de recuperación                                                                                                                                                                                                                                       |

**Implementación.**

- `FeedbackForm` no monta `TurnstileWidget` hasta pulsar «Aceptar y verificar». El
  bloque informa de que Cloudflare trata la IP y datos técnicos y guarda un dato en
  el almacenamiento local de `challenges.cloudflare.com`, enlaza a `/privacidad` y
  ofrece el correo del responsable (`src/domain/privacy-controller.ts`). Enviar sin
  aceptar muestra un aviso y lleva el foco al botón. La aceptación vale para ese
  formulario: no se guarda en el navegador.
- La casilla del correo es independiente y no está marcada. `prepareFeedback` solo
  envía `emailConsent: true` si hay correo; `validateFeedback` (web y Worker)
  rechaza un correo sin él. No se guarda en D1: no requiere migración, pero el
  Worker debe desplegarse con este contrato antes de activar la web.

### Comprobación del Data Privacy Framework (revisor independiente, 13-12-2026)

Es una **comprobación de hecho en un registro oficial**, distinta de las demás
comprobaciones jurídicas de esta ADR:

| Comprobación                                                                                         | Quién                                      | Naturaleza                                                                           |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------ |
| Listado de Cloudflare, Inc. en [dataprivacyframework.gov](https://www.dataprivacyframework.gov/list) | Revisor independiente, en navegador        | Hecho verificable: estado de la certificación en la fecha de la consulta             |
| Contrato Self-Serve, DPA, política de privacidad y anexo de Turnstile                                | Agente, en las fuentes oficiales citadas   | Lectura literal de los textos; la aplicación al plan Free es una deducción           |
| Art. 22.2 LSSI, bases del art. 6 RGPD, exenciones y consentimiento                                   | Agente (análisis preliminar) y propietario | Interpretación jurídica no verificada por un profesional; decisiones del responsable |

**Estado: completada.** Resultado de la comprobación independiente, confirmado
por el propietario:

| Campo                          | Resultado                                                                                          |
| ------------------------------ | -------------------------------------------------------------------------------------------------- |
| Entidad                        | Cloudflare, Inc.                                                                                   |
| EU-U.S. Data Privacy Framework | Active                                                                                             |
| Próxima recertificación        | 15-09-2027                                                                                         |
| Cobertura                      | HR Data y Non-HR Data                                                                              |
| Fecha de la comprobación       | 13-12-2026                                                                                         |
| Fuente oficial                 | [dataprivacyframework.gov/participant/5666](https://www.dataprivacyframework.gov/participant/5666) |

- **Origen:** la hizo el revisor independiente del bloque de consentimiento; el
  agente no la ha repetido (la consulta del 10-12-2026 no pudo leer el listado sin
  navegador).
- **Alcance:** acredita solo que Cloudflare, Inc. figuraba activa en el Marco, con
  cobertura de datos no laborales (los de las sugerencias y Turnstile), en esa
  fecha. Es un requisito de las transferencias del punto 3, no una certificación
  del cumplimiento jurídico de FuelShift, y no resuelve las interpretaciones de la
  tabla anterior.
- **Vigencia:** repetirla si la activación se produce después del 15-09-2027 o si
  el registro deja de mostrarla activa. Si decae el Marco, la política de
  Cloudflare prevé cláusulas tipo (punto 3).

### Texto de `/privacidad`

El texto está en `src/app/privacidad/page.tsx` y solo se renderiza en un build con
`NEXT_PUBLIC_FEEDBACK_URL` y `NEXT_PUBLIC_TURNSTILE_SITE_KEY` válidas. Sin esas
variables, la página sigue diciendo «No usa cookies» y no menciona las sugerencias
(lo comprueban sus pruebas). Describe la aceptación previa de Turnstile y su
alternativa, el almacenamiento observado con sus límites (incluidas las cuatro
cookies de origen no determinado), la casilla del correo, la jurisdicción UE de D1
y el DPA incorporado al contrato Self-Serve.

## Activación (solo con autorización expresa)

Decisión del propietario (10-12-2026): este cambio no modifica `public/_headers`
ni `/privacidad`. La ampliación de la CSP (paso 6), el texto de privacidad y la
comprobación de cookies de Turnstile (punto 4 de «Requiere decisión») van juntos
en el mismo cambio que active las sugerencias.

Actualización (13-12-2026): los pasos 2 a 4 están hechos, la CSP la amplía el
`postbuild` solo cuando el build lleva las variables del servicio, y el texto de
privacidad es condicional. El procedimiento vigente, con comprobaciones y rollback,
es la [activación definitiva](../sugerencias-operacion.md#activación-definitiva-la-ejecuta-el-propietario).
La lista siguiente se conserva como registro de la decisión original.

1. Resolver los puntos de «Requiere decisión» y aprobar el texto de privacidad.
2. Seguir la [guía operativa](../sugerencias-operacion.md), que reúne consultas,
   configuración, comprobaciones y rollback. Crear D1 con jurisdicción `eu` solo
   si D2 queda confirmado sin coste. Copiar el identificador en `wrangler.toml` y
   aplicar `migrations` en remoto.
3. Crear un widget Turnstile (modo gestionado) solo para el dominio de la web.
4. Crear los dos secretos con `wrangler secret put TURNSTILE_SECRET_KEY` y
   `wrangler secret put VISITOR_SALT`. La sal es aleatoria y nueva, distinta de la
   del Worker de rutas.
5. Desplegar con `FEEDBACK_ENABLED` a `"true"`.
6. En ese mismo cambio, ampliar la CSP de `public/_headers`:
   - `script-src`: añadir `https://challenges.cloudflare.com`;
   - nueva `frame-src https://challenges.cloudflare.com`;
   - `connect-src`: añadir el origen exacto del Worker.
7. Compilar la web con `NEXT_PUBLIC_FEEDBACK_URL` y
   `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, y publicar `/privacidad`, con lo que resulte de
   la comprobación de cookies, en el mismo cambio. Sin ambas variables no se
   muestra ningún acceso.
   El publicador en GitHub solo incorpora esas variables públicas si la variable
   de repositorio `FEEDBACK_ENABLED` vale `true`; no modifica el interruptor del
   Worker. Valores del panel de Pages no se transfieren al build Direct Upload.
8. Tras desplegar, un envío real de prueba. Comprobar en la consola de D1 que se
   guarda y borrarlo con D5.
9. Tras la comprobación, habilitar el preflight de vigilancia con
   `FEEDBACK_MONITOR_ENABLED` y `FEEDBACK_URL`; mantener el control privado de
   purga, excepciones y cuotas de D6.

## Alternativas descartadas

- **Issues de GitHub:** el repositorio es público y los correos quedarían expuestos.
  Un repositorio privado exigiría un token con permisos de escritura en el Worker.
- **Ampliar el Worker de rutas:** mezclaría cuotas y presupuesto de la ADR 0007.
- **Binding de Rate Limiting:** disponibilidad en Free no documentada y contadores
  por ubicación (D3).
- **Reservar antes de verificar Turnstile:** cada intento rechazado escribía y
  borraba una fila en D1, a cargo de la cuota de la cuenta (D1).
- **Purga diaria:** alargaba el registro seudónimo de 24 h hasta casi 48 h (D4).
- **Recuento y guardado en pasos separados:** permitía superar el límite con
  envíos simultáneos (D3).
- **Correo saliente:** introduciría otro proveedor y datos personales en tránsito.

## Consecuencias

- `AGENTS.md` admite D1 exclusivamente para las sugerencias.
- Una página `/sugerencias` (fase 2) puede reutilizar `FeedbackForm` sin cambiar el
  Worker.
