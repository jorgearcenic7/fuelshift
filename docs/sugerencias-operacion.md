# Operación de sugerencias

El fichero versionado declara `FEEDBACK_ENABLED=true`. El formulario público se
incluye cuando el build recibe las variables correspondientes. El estado operativo
de recepción y purga se verifica en la cuenta. El [panel privado](admin.md) se
prepara para la consulta y el seguimiento por el propietario; su activación
requiere Access y la migración 0002. La respuesta preparada es un borrador interno.

**Comprobación histórica (13-12-2026).** El propietario había creado los recursos y desplegado el
Worker apagado:

| Recurso                    | Estado                                                                                                                  |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| D1 `fuelshift-sugerencias` | Jurisdicción UE, `database_id = da5234b7-c9e2-45d6-ac0c-d207308216f1`, migración 0001 aplicada                          |
| Turnstile                  | Widget gestionado, sin pre-clearance; `localhost` retirado tras la prueba real                                          |
| Secretos del Worker        | `TURNSTILE_SECRET_KEY` y `VISITOR_SALT` configurados (no se leen ni se guardan aquí)                                    |
| Worker                     | `https://fuelshift-sugerencias.jorgearcenic7.workers.dev`, `FEEDBACK_ENABLED=false`; OPTIONS 204 y POST 503 comprobados |
| Cron de purga              | Registrado (`17 * * * *`)                                                                                               |
| `siteverify`               | Implementado y probado con simulaciones; pendiente de verificar con un envío real (paso 4)                              |

La [prueba del widget real](#prueba-del-widget-real-hecha) ya está hecha y las
decisiones de privacidad están tomadas e implementadas (ADR 0013, «Decisiones del
propietario»). Quedan el paso 0 restante y los pasos 1 a 5. El identificador de D1 no es secreto:
sin un token de la cuenta no da acceso.

## Activar las imágenes (ADR 0023, la ejecuta el propietario)

Tras fusionar la PR, desde la raíz del repositorio en `main` y en este orden:

```powershell
npx wrangler d1 migrations apply fuelshift-sugerencias --remote --config workers/feedback/wrangler.toml
npx wrangler deploy --config workers/feedback/wrangler.toml
npm run build:admin
npx wrangler deploy --config workers/admin/wrangler.toml --keep-vars
```

La migración 0003 solo añade una tabla: lo publicado sigue funcionando con ella. La web
pregunta al Worker si admite imágenes, así que «Añadir imagen» aparece solo al desplegarlo y
no importa si la web se publicó antes. Para retirarlas basta con volver a la versión anterior
del Worker (`npx wrangler rollback --config workers/feedback/wrangler.toml`).

## Activación definitiva (la ejecuta el propietario)

Desde la raíz del repositorio, con la sesión privada de Wrangler del propietario.
Ningún workflow de este repositorio despliega el Worker.

```powershell
$cfg = "workers/feedback/wrangler.toml"
$worker = "https://fuelshift-sugerencias.jorgearcenic7.workers.dev"
$web = "https://fuelshift.pages.dev"
```

### 0. Comprobaciones previas (bloqueantes)

1. Las decisiones de privacidad ya están tomadas (ADR 0013). Registro del Marco
   de Privacidad **comprobado** el 13-12-2026 por el revisor independiente:
   Cloudflare, Inc. activa, cobertura HR y Non-HR, próxima recertificación el
   15-09-2027 ([ficha oficial](https://www.dataprivacyframework.gov/participant/5666)).
   Solo hay que repetirlo si la activación es posterior a esa fecha o hay noticia
   de que el Marco ha decaído; si entonces no figura activa, detenerse. No
   certifica el cumplimiento jurídico de FuelShift.
2. Confirmar en el panel que la cuenta sigue en **Workers Free**, sin plan de pago,
   y que las [cuotas compartidas](cuotas-servicios.md) tienen margen.
3. Revisar el texto de `/privacidad` y la CSP que generará el build (sin
   desplegar). La clave de sitio es pública:

   ```powershell
   $env:NEXT_PUBLIC_FEEDBACK_URL = $worker
   $env:NEXT_PUBLIC_TURNSTILE_SITE_KEY = "<clave-de-sitio>"
   npm run build
   Select-String -Path out/_headers -Pattern "Content-Security-Policy"
   Remove-Item Env:NEXT_PUBLIC_FEEDBACK_URL, Env:NEXT_PUBLIC_TURNSTILE_SITE_KEY
   ```

   La CSP debe incluir `https://challenges.cloudflare.com` en `script-src` y
   `frame-src`, y `$worker` en `connect-src`. Abrir `out/privacidad/index.html` y
   leer la sección «Sugerencias» y la tabla de conservación.

### 1. Comprobación previa, con todo apagado

- Panel de Turnstile: modo gestionado, pre-clearance desactivado y, como
  hostname, solo `fuelshift.pages.dev`.
- `npx wrangler secret list --config $cfg` muestra los dos nombres (no sus valores).
- `ALLOWED_ORIGINS` en `wrangler.toml` es exactamente `$web`.

### 2. Encender el Worker

En una rama y PR propias, cambiar `FEEDBACK_ENABLED = "true"` en `wrangler.toml`.
Tras revisar el diff y fusionar:

```powershell
npx wrangler deploy --config $cfg
```

El despliegue publica también el contrato con `emailConsent`: la web que exige la
casilla del correo no debe publicarse contra un Worker anterior.

Comprobaciones que no usan D1 ni guardan nada:

```powershell
# Sin origen permitido: 403 forbidden. Un 503 significaría apagado o configuración incompleta.
curl.exe -s -i -X POST "$worker/sugerencias" -H "Content-Type: application/json" -d "{}"
# Origen permitido y token falso: 403 verification-failed, rechazado por siteverify.
curl.exe -s -i -X POST "$worker/sugerencias" -H "Origin: $web" -H "Content-Type: application/json" `
  -d '{\"category\":\"idea\",\"message\":\"Prueba de verificacion antispam\",\"email\":null,\"context\":null,\"turnstileToken\":\"token-falso\"}'
```

Si la segunda devuelve 502, Turnstile no respondió o el secreto no es válido:
volver al paso de rollback.

### 3. Publicar la web

Variables de GitHub Actions (Settings > Secrets and variables > Actions >
Variables). Las de Pages no llegan al build Direct Upload:

- `NEXT_PUBLIC_FEEDBACK_URL` = `$worker` (solo el origen, sin ruta).
- `NEXT_PUBLIC_TURNSTILE_SITE_KEY` = clave de sitio pública.
- `FEEDBACK_ENABLED` = `true` (autoriza incorporar las dos anteriores al build; no
  cambia el interruptor del Worker).

Lanzar el despliegue de Pages y comprobar:

```powershell
curl.exe -s -I "$web/" | Select-String "Content-Security-Policy"
```

- La CSP servida coincide con la revisada en el paso 0.
- `/privacidad` muestra «Sugerencias», el dato técnico de Turnstile en la tabla y
  la fecha de actualización vigente. Si el texto cambia por las decisiones del
  paso 0, actualizar `UPDATED_AT` en la misma PR.

### 4. Envío real de comprobación

1. En Chrome, con DevTools > Network filtrado por `challenges.cloudflare.com`,
   cargar la portada y abrir «Sugerencias»: **ninguna** petición.
2. Escribir una sugerencia de tipo «Otro» sin correo ni datos personales, por
   ejemplo «Prueba de activación», y pulsar «Enviar»: aparece `api.js`, el
   botón muestra «Verificando…» y, con el token, envía (ADR 0017). Debe
   confirmar el envío (201). Esto verifica
   `siteverify` con un token real. Opcional: escribir un correo sin marcar la
   casilla debe impedir el envío en el propio formulario.
3. Comprobarla y retirarla (véase [Consulta privada](#consulta-privada)):

   ```powershell
   npx wrangler d1 execute fuelshift-sugerencias --remote --config $cfg --file workers/feedback/queries/recientes.sql
   ```

   Marcarla revisada y borrarla por su UUID. Recordar que sigue 7 días en Time
   Travel.

4. Si el formulario muestra un error, no reintentar en bucle: revisar el código
   devuelto en Network y aplicar el rollback si no se entiende.

### 5. Vigilancia

Variables de GitHub: `FEEDBACK_MONITOR_ENABLED=true` y
`FEEDBACK_URL=$worker/sugerencias`. El preflight comprueba disponibilidad/CORS;
**no verifica D1, Turnstile ni purga**. Durante la primera semana, revisar a
diario Cron Events, las métricas del Worker y las peticiones de la cuenta. La
auditoría privada opcional requiere una autorización distinta para su credencial.

## Prueba del widget real (hecha)

El propietario la hizo en diciembre de 2026 con el widget real y `localhost`
añadido temporalmente; después lo retiró. Resultados, límites y análisis en la
[ADR 0013](decisions/0013-sugerencias.md#evidencias-reales-del-widget-y-del-worker-13-12-2026):

- Desafío gestionado superado en Chrome normal y en incógnito.
- Local Storage de `challenges.cloudflare.com`: clave `cf.turnstile.u` en ambos.
- Incógnito: ninguna cookie de `challenges.cloudflare.com`. Sesión normal: cuatro
  cookies de Cloudflare de origen no determinado. Session Storage vacío.
- `scripts/probe-turnstile-storage.mjs` (Playwright) no completó el desafío real;
  la conclusión procede de la inspección manual.

Repetirla solo si Cloudflare cambia el widget o se activa pre-clearance, con el
mismo procedimiento: añadir `localhost` temporalmente, ejecutar
`node scripts/probe-turnstile-storage.mjs <clave-de-sitio> <carpeta-de-evidencias>\turnstile.json`
o inspeccionar a mano Chrome y Firefox, guardar evidencias y retirar `localhost`.
La conclusión se limita a ese navegador, versión y fecha.

## Consulta privada

Usar la consola D1 del panel o Wrangler con la sesión del propietario. Las
consultas no se ejecutan desde Actions ni generan archivos. Las de estado y
purga devuelven únicamente agregados; la bandeja devuelve hasta 50 mensajes,
incluido su estado, con correo y contexto reservados para la consulta por UUID.
Con la migración 0002, `revisada` pasa a `en_revision`; las consultas de agregados
siguen siendo compatibles con ambas versiones.

```powershell
$cfg = "workers/feedback/wrangler.toml"
$db = "fuelshift-sugerencias"
npx wrangler d1 execute $db --remote --config $cfg --file workers/feedback/queries/estado.sql
npx wrangler d1 execute $db --remote --config $cfg --file workers/feedback/queries/purga-pendiente.sql
npx wrangler d1 execute $db --remote --config $cfg --file workers/feedback/queries/recientes.sql
```

Para revisar o suprimir un mensaje, copiar su UUID de la bandeja. La conversión a
GUID evita interpolar entrada libre en SQL. Ejecutar solo la operación necesaria:

```powershell
$suggestionId = [guid]::ParseExact("SUSTITUIR_UUID", "D").ToString("D")
# Leer correo/contexto únicamente si son necesarios para atender la sugerencia.
npx wrangler d1 execute $db --remote --config $cfg --command "SELECT email, context FROM suggestions WHERE id = '$suggestionId'"
# Retirar solo el correo, o borrar la sugerencia completa, a petición.
npx wrangler d1 execute $db --remote --config $cfg --command "UPDATE suggestions SET email = NULL WHERE id = '$suggestionId'"
npx wrangler d1 execute $db --remote --config $cfg --command "DELETE FROM suggestions WHERE id = '$suggestionId'"
```

No interpolar correos libres ni exportar D1 salvo necesidad justificada. Los
mensajes también pueden contener datos personales: no copiarlos a issues,
commits, capturas públicas ni registros de CI. Sin correo, localizar la sugerencia
por texto/fecha aportados; el registro seudónimo no permite enlazarla a nadie.

Para cambiar de estado, gestionar notas o preparar una respuesta usa el panel,
que aplica las validaciones y detecta ediciones concurrentes. El plazo siempre
parte de la fecha de recepción. Mantén el correo en su campo específico y evita
copiarlo al motivo, las notas o el borrador.

## Purga, errores y cuotas

- Revisar **Cron Events** del Worker: debe aparecer la purga `17 * * * *` correcta
  cada hora. Cloudflare conserva los últimos 100 eventos y puede tardar hasta
  30 minutos en mostrar los iniciales. No activar Workers Logs.
- En `purga-pendiente.sql`, cualquiera de los tres contadores `*_fuera_de_plazo`
  mayor que cero indica datos que han superado el plazo **más la hora de margen**;
  revisar el cron y D1. El total `sugerencias_conservadas` mide capacidad. Tres
  ceros no prueban una ejecución reciente si no había datos vencidos.
- En el panel Workers revisar excepciones, tiempo CPU y peticiones del conjunto
  de la cuenta. En D1 revisar **Metrics > Row Metrics** y tamaño real de la base;
  Turnstile Free conserva siete días de analítica de verificaciones.
  Los fallos controlados de Turnstile/D1 devuelven 502, pero no son excepciones:
  no interpretar la ausencia de excepciones como ausencia de errores funcionales.
- D1 Free permite **500 MB por base**, no 5 GB: este último límite es de cuenta.
  La [ADR 0015](decisions/0015-capacidad-sugerencias.md) aprueba un techo de 5000
  sugerencias de cualquier estado, comprobado atómicamente al guardar. Al
  alcanzarlo, la recepción responde 503 sin guardar ni desalojar mensajes; se
  libera la reserva del intento. La purga ordinaria y los borrados privados
  autorizados pueden liberar huecos. El techo reduce el crecimiento, pero no
  garantiza por sí solo el tamaño SQLite, sus índices y fragmentación. Aplicar
  los avisos privados de capacidad de
  [cuotas de servicios](cuotas-servicios.md), sin cambiar conservación ni borrar
  mensajes anticipadamente para ganar espacio.
- Las consultas privadas también consumen filas leídas. No ejecutarlas en bucle.
  El estado cuenta reservas móviles de 24 horas, no visitantes ni visitas.
- Si falla una purga, no posponerla apagando el formulario: el cron se conserva
  incluso con `FEEDBACK_ENABLED=false` mientras exista su binding D1. Reparar la
  causa y comprobar de nuevo los datos vencidos. Toda restauración de Time Travel
  puede recuperar datos ya borrados y exige reaplicar su eliminación.

## Auditoría privada opcional, preparada y apagada

`node workers/feedback/scripts/audit.mjs` devuelve un único JSON y no hace ninguna
petición mientras `FEEDBACK_AUDIT_ENABLED` sea distinto de `true`. Habilitada,
comprueba mediante Cloudflare API los tres recuentos de conservación y el tamaño
real de D1. No lee mensajes ni correos, no guarda resultados ni imprime respuestas
de la API. Sus avisos agregados se pueden incorporar a la vigilancia existente.

Antes de habilitarla, el propietario debe autorizar un token nuevo, restringido a
la cuenta pertinente, con **D1 Read**, sin D1 Write/Edit ni permisos de despliegue.
La [API de consultas](https://developers.cloudflare.com/api/d1/methods/query/)
acepta ese permiso; el script envía únicamente el SELECT fijo de
`purga-pendiente.sql`. D1 Read también permite leer el contenido de D1 fuera de
este script: el token es privado y requiere valorar qué otras bases hay en la
cuenta. No confundirlo con `D1 Metadata Read`, que no basta para los recuentos.

Configuración preparada, no creada:

- `FEEDBACK_AUDIT_ENABLED=true`: variable de entorno, solo tras autorizar.
- `CLOUDFLARE_ACCOUNT_ID` y `FEEDBACK_DATABASE_ID`: identificadores reales.
- `CLOUDFLARE_FEEDBACK_AUDIT_TOKEN`: secreto de lectura, expuesto únicamente al
  paso de auditoría o a la sesión privada del propietario; nunca al navegador.

La salida contiene `enabled`, `ok` y `checks` con `name`, `ok` y mensajes cerrados.
El proceso devuelve código 1 si una comprobación falla. Cualquier dato vencido,
4000 sugerencias conservadas (80 % del techo) o un tamaño desde el 70 % produce
aviso; 5000 sugerencias o desde el 85 % del tamaño requiere intervención. El informe
de vigilancia es público: solo indica que se superó un umbral, nunca el recuento
exacto, que se consulta con `estado.sql`. Los
umbrales son avisos operativos, no cambios de conservación ni de presupuesto.
Cada ejecución realiza una consulta agregada y una lectura de metadatos; no se
consulta la bandeja completa. Un fallo de API se comunica sin incluir su cuerpo.

La auditoría **no prueba la última ejecución correcta del cron ni contabiliza
todos los errores funcionales**. Esas comprobaciones siguen en Cron Events y en
la inspección privada descrita arriba. No se inventa una consulta GraphQL cuyo
contrato no se ha verificado con la cuenta real. El servicio y este auditor siguen
apagados; no se ha configurado ninguna credencial de auditoría.

## Desactivación y rollback

En orden, según la gravedad:

1. **Ocultar el formulario:** variable de GitHub `FEEDBACK_ENABLED=false` y
   relanzar el despliegue de Pages. El build sale sin las variables públicas, sin
   accesos al formulario, con la CSP base y con `/privacidad` sin la sección de
   sugerencias. Las páginas ya abiertas conservan el formulario hasta recargar.
2. **Apagar el Worker:** `FEEDBACK_ENABLED = "false"` en `wrangler.toml` y
   `npx wrangler deploy --config $cfg`. Comprobar que un POST devuelve 503. Mantener
   el cron de purga mientras existan datos.
3. **Detener la vigilancia:** `FEEDBACK_MONITOR_ENABLED=false`.
4. **Ante una avalancha:** un Worker desplegado sigue consumiendo peticiones aunque
   responda 503. Poner `workers_dev = false` en `wrangler.toml` y redesplegar;
   revisar el uso de la cuenta. Comprobar después en Cron Events que la purga
   sigue ejecutándose.

No borrar D1, no rotar secretos ni activar pago para recuperar disponibilidad sin
decisión expresa. Si se rota `VISITOR_SALT`, los recuentos del límite de envíos de
las 24 h anteriores dejan de coincidir (efecto aceptable, sin datos perdidos).

Fuentes oficiales comprobadas: [D1 Free](https://developers.cloudflare.com/d1/platform/pricing/),
[límites D1](https://developers.cloudflare.com/d1/platform/limits/),
[jurisdicción](https://developers.cloudflare.com/d1/configuration/data-location/),
[Turnstile Free](https://developers.cloudflare.com/turnstile/plans/),
[Cron Events](https://developers.cloudflare.com/workers/configuration/cron-triggers/),
[Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/).
