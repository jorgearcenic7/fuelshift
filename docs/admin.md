# FuelShift Admin

Panel privado del propietario en el Worker `fuelshift-admin`. El cliente React y la API comparten origen. La [ADR 0020](decisions/0020-panel-administracion.md) recoge el modelo de amenazas, las fronteras y la decisión de despliegue. El panel lee la D1 de sugerencias, Cloudflare Analytics y fuentes operativas. La exportación pública de Pages mantiene su arquitectura.

## Entrada desde FuelShift

La cabecera pública incluye el enlace **Acceso privado** con un candado y nombre accesible. La navegación a `https://fuelshift-admin.jorgearcenic7.workers.dev/acceso` se inicia al elegirlo. Pages sigue sirviendo la exportación estática sin consultar la sesión. La navegación privada muestra **Administración** en el origen protegido, con enlaces a las cuatro secciones públicas. El panel existente sigue en `/` y ofrece **Volver a FuelShift** y **Cerrar sesión**.

Pages y el Worker son sitios diferentes. Access asocia `CF_Authorization` al dominio protegido. Una petición desde Pages necesitaría abrir la CSP y admitir credenciales por CORS. La configuración de privacidad puede bloquear esa cookie y los preflights carecen de ella. La política de aislamiento de ventanas de Pages limita la comunicación con una ventana emergente. La navegación de primer nivel permite a Access autenticar al propietario en su propio sitio. [Cookies de Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/) · [CORS](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/cors/)

El guard valida la aserción en cada documento, recurso y operación. `GET /acceso` sirve el mismo cliente del panel. Una petición `HEAD /acceso` del mismo origen confirma la sesión con HTTP 204 y los segundos restantes de validez. El enlace solo aparece tras esa confirmación. Se oculta al vencer el plazo, ante fallos de red o al ocultar la pestaña. Al volver a ella se verifica de nuevo. La revocación en otra pestaña se detecta en la siguiente petición. La confirmación es local al documento y nunca sustituye a la autorización del servidor. El cierre usa `/cdn-cgi/access/logout`.

El flujo añade un documento y una comprobación al abrir la entrada, además de los recursos del cliente. Cada retorno a la pestaña puede generar otra comprobación. La navegación pública habitual añade cero peticiones al Worker. El consumo comparte las 100 000 solicitudes diarias de Workers Free. [Precios de Workers](https://developers.cloudflare.com/workers/platform/pricing/)

### Publicación y recuperación

1. El propietario revisa el cambio y verifica el hostname, la política Access para todo el Worker, las variables y los secretos existentes. Mantén ambas opciones de compatibilidad y las cabeceras públicas vigentes.
2. Con autorización, compila y publica primero el Worker con `--keep-vars`. Prueba la entrada directa, el acceso denegado sin sesión y con otra identidad, el inicio de sesión del propietario y el retorno a la web. Comprueba el funcionamiento con cookies de terceros bloqueadas, la recarga, el cierre y el historial del navegador.
3. Publica el enlace mediante el procedimiento habitual de Pages. Comprueba en una ventana anónima que la página sigue disponible y que no hay peticiones al Worker antes de elegir el candado. Contrasta los cuatro módulos con la sesión del propietario.
4. Para retirar la integración, recupera primero la versión pública anterior y después la versión del Worker anterior al cambio. Conserva Access y comprueba la entrada directa al panel. La recuperación de Pages debe respetar la vigencia de los datos publicados.

## Desarrollo y comprobación

```powershell
npm ci
npm run build:admin
npm test -- workers/admin/test workers/feedback/test
$adminOutput = Join-Path ([System.IO.Path]::GetTempPath()) ("fuelshift-admin-" + [guid]::NewGuid())
npm run test:e2e:admin -- --output $adminOutput
npx wrangler deploy --dry-run --config workers/admin/wrangler.toml --outdir .wrangler/admin-bundle
```

Playwright usa el artefacto real de la UI, el mismo enrutador del Worker, SQLite en memoria, aserciones firmadas con claves efímeras y proveedores simulados. Chromium se ejecuta en escritorio y con viewport móvil. Para capturar las vistas sintéticas, establece `ADMIN_CAPTURE=1` solo en ese proceso. Usa siempre un destino nuevo fuera del repositorio. La simulación y las claves de prueba quedan fuera de `dist` y del bundle del Worker.

Para comprobar el router de activos sin sesión, ejecuta `npx wrangler dev --local --ip 127.0.0.1 --port 4219 --config workers/admin/wrangler.toml`, sin credenciales locales. `GET /`, `GET /index.html`, `GET /assets/app.js` y `GET /api/inbox` deben responder 403 con `Cache-Control: private, no-store, max-age=0`. La prueba SQL aplica ambas migraciones a SQLite, incluida una base con registros anteriores y reserva vigente. Para repetir la ejecución mediante D1 local, usa `wrangler d1 migrations apply fuelshift-sugerencias --local --config workers/feedback/wrangler.toml --persist-to .wrangler/admin-d1-verification`.

## Configuración de producción pendiente

Estas operaciones requieren la autorización expresa del propietario para producción. La rama y la PR no configuran recursos privados.

1. Confirma los planes **Workers Free** y **Cloudflare One Free**, el margen en las [cuotas compartidas](cuotas-servicios.md) y el dominio canónico de administración. La configuración de partida admite `workers.dev` sin comprar un dominio. Mantén `preview_urls = false` y usa un solo origen. Si se emplea un dominio propio ya disponible, configura su ruta y deshabilita `workers_dev`.
2. En Cloudflare One crea una aplicación Self-hosted para el hostname entero del panel. Usa una política **Allow** con el correo exacto del propietario y el proveedor de identidad ya aprobado. Configura una sesión corta, por ejemplo una hora. Excluye políticas Bypass, grupos amplios y tokens de servicio. Si la consola exige crear el Worker primero, despliega el bundle con las cuatro variables de Access ausentes, verifica que todo devuelve 403 y completa la política antes de habilitarlas. La política afecta exclusivamente al panel. [Access para Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/).
3. Revisa la migración y el estado de D1 en la consola. Registra el bookmark de Time Travel y conteos agregados previos, evitando exportaciones con contenido personal. La migración 0002 se aplica como unidad, copia todas las filas, mapea `revisada → en_revision` y mantiene las columnas utilizadas por la recepción y el cron. Una migración puede afectar brevemente al acceso a D1. Coordina la aplicación en una ventana de poco tráfico y verifica los agregados tras completar el cambio.

```powershell
# Solo con autorización para producción y desde una sesión privada.
npx wrangler d1 migrations list fuelshift-sugerencias --remote --config workers/feedback/wrangler.toml
npx wrangler d1 migrations apply fuelshift-sugerencias --remote --config workers/feedback/wrangler.toml
```

4. Ejecuta `npm run build:admin`. El propietario publica el Worker de forma manual desde la revisión aprobada con `npx wrangler deploy --config workers/admin/wrangler.toml`. Configura variables en Cloudflare y secretos con `wrangler secret put` o desde la consola. Si se administran variables en la consola, conserva sus valores en sucesivos despliegues con la opción Wrangler `--keep-vars`. Mantén Workers Logs y trazas deshabilitados. El fichero de configuración contiene el identificador público de la D1 existente; confirma que coincide con la base jurisdiccional UE de sugerencias.

| Ajuste               | Valor y alcance                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------ |
| `ADMIN_ORIGIN`       | HTTPS, hostname canónico exacto, sin barra final.                                                      |
| `ACCESS_TEAM_DOMAIN` | `https://<equipo>.cloudflareaccess.com`, sin barra final.                                              |
| `ACCESS_AUD`         | Audiencia de la aplicación del panel, 64 caracteres hexadecimales.                                     |
| `OWNER_EMAIL`        | Correo exacto permitido por la política, guardado como secreto.                                        |
| `CF_ACCOUNT_ID`      | Identificador de la cuenta que contiene FuelShift, 32 hexadecimales.                                   |
| `RUM_SITE_TAG`       | Identificador del sitio RUM de FuelShift, 32 hexadecimales. No se usa un token de cuenta en el beacon. |
| `RUM_READ_TOKEN`     | Secreto con permiso **Account Analytics Read**, restringido a la cuenta.                               |
| `EVENTS_READ_TOKEN`  | Secreto independiente con permiso **Account Analytics Read**, restringido a la cuenta.                 |

Los cuatro ajustes de Access son obligatorios. Los de analítica son independientes y su ausencia produce mensajes de fuente sin configurar. No habilites integración automática en Pages ni cambies el colector. Comprueba en el GraphQL Explorer que la cuenta permite leer `rumPageloadEventsAdaptiveGroups` y `rumWebVitalsEventsAdaptiveGroups` filtrados por `siteTag` y `requestHost=fuelshift.pages.dev`. Valida 24 h, 7 d y 30 d por separado. [Tokens de Analytics](https://developers.cloudflare.com/analytics/graphql-api/getting-started/authentication/api-token/) · [SQL API de Analytics Engine](https://developers.cloudflare.com/analytics/analytics-engine/sql-api/).

## Monitorización de Sistema

El panel consulta la última ejecución terminada en `main` de cada workflow. Sin `GITHUB_ACTIONS_READ_TOKEN` la consulta es anónima. Con el secreto configurado, solo las tres lecturas de `api.github.com/repos/jorgearcenic7/fuelshift/actions/workflows/{archivo}/runs` llevan autorización. El Worker rechaza redirecciones y mantiene separadas las consultas a Pages, `raw.githubusercontent.com`, los servicios y la analítica. [Permisos del endpoint](https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow).

### Configuración y rotación

1. Con autorización del propietario, crea un **personal access token fine-grained** en GitHub con caducidad, propietario `jorgearcenic7`, acceso a **Only select repositories** y selección exclusiva de `fuelshift`. Concede **Actions · Read-only** y conserva **Metadata · Read-only** obligatorio. El panel exige el prefijo `github_pat_`. [Gestión de tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens).
2. Desde una terminal privada, introduce el valor en el aviso interactivo de Wrangler. La operación crea y despliega una nueva versión de `fuelshift-admin` y requiere autorización de producción. [Secretos de Workers](https://developers.cloudflare.com/workers/configuration/secrets/).

   ```powershell
   npx wrangler secret put GITHUB_ACTIONS_READ_TOKEN --config workers/admin/wrangler.toml
   ```

3. Contrasta las tres ejecuciones de Sistema con GitHub. Ante un rechazo de autenticación, revisa caducidad y revocación. En caso de denegación, revisa repositorio y permisos. Ante un límite, espera al siguiente ciclo. Evita copiar credenciales en argumentos, archivos, capturas o registros.
4. Antes de caducar, crea otro token con el mismo alcance, sustituye el secreto y comprueba la nueva versión antes de revocar el anterior. Si hay exposición, revoca el token afectado de inmediato. Retirar el secreto recupera el acceso anónimo. Un secreto presente con formato incorrecto bloquea las consultas a Actions.

### Indicadores y evidencia

| Indicador       | Alcance                                                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Operativo       | Manifiesto vigente y coherente con el recibo, o última ejecución terminada con éxito dentro de su umbral.                         |
| CORS verificado | El Worker respondió 204 a OPTIONS y permite el origen de Pages, POST y Content-Type. Queda pendiente comprobar el funcionamiento. |
| Degradado       | Evidencia antigua, última descarga válida retenida tras un fallo o actualización desactivada según el recibo.                     |
| Error           | Incoherencia de datos, fallo registrado del workflow o respuesta HTTP o CORS incompatible con el preflight.                       |
| Desconocido     | Falta evidencia concluyente, por ejemplo por permisos, cuota, red, formato inválido o ejecución cancelada.                        |

Los umbrales de ejecución son 14 h para `deploy-cloudflare.yml`, 72 h para `update-ripree.yml` y 4 h para `vigilancia-produccion.yml`. El panel usa la fecha `updated_at` de GitHub. La sección de incidencias enumera por separado los fallos, las fuentes desconocidas y las comprobaciones parciales.

La [vigilancia horaria](monitoring.md) comprueba la página de rutas y puede consultar los preflights de sugerencias y analítica. Su resultado global no acredita que esos controles opcionales se hayan ejecutado. El panel reutiliza la misma comprobación CORS bajo demanda, con un OPTIONS sin cuerpo por destino. Los destinos son `fuelshift-rutas` en `/v1/route`, `fuelshift-sugerencias` en `/sugerencias` y `fuelshift-analitica` en `/eventos`, bajo `jorgearcenic7.workers.dev`. Contrasta los hostnames con los publicados antes del despliegue. El preflight de rutas se responde antes de validar la ruta y los interruptores del proveedor. Los otros dos preflights tampoco acreditan Turnstile, almacenamiento, cuotas ni escritura de eventos. Los datos reales de Analytics Engine se consultan en Analítica.

## Diagnóstico de preflights entre Workers

Si los preflights de rutas, sugerencias y analítica responden HTTP 204 desde un cliente externo, pero el panel obtiene HTTP 404, revisa la opción de compatibilidad `global_fetch_strictly_public` en `workers/admin/wrangler.toml`.

Esta opción permite que las peticiones del Worker de administración a otros Workers de la misma cuenta mediante `workers.dev` utilicen el enrutamiento público de Cloudflare.

Debe mantenerse junto a `fetch_redirect_error`. Las comprobaciones locales no reproducen necesariamente el enrutamiento de producción, por lo que es necesario verificar el resultado tras un despliegue autorizado.

[Documentación de opciones de compatibilidad de Cloudflare](https://developers.cloudflare.com/workers/configuration/compatibility-flags/).

## Diagnóstico de Access

Si Access autoriza al propietario y el panel devuelve `403 {"error":"Acceso denegado."}`, revisa la fecha de compatibilidad y las opciones de la versión activa. Con `2026-10-13`, el Worker necesita `fetch_redirect_error` para usar `redirect: "error"`. Sin esa opción, el runtime rechaza la petición antes de consultar las claves públicas y el guard devuelve el 403 genérico. El panel también exige el rechazo de redirecciones en las consultas de sistema y analítica. Cloudflare habilita esta opción por defecto desde el 22 de diciembre de 2026. [Compatibilidad de Request](https://developers.cloudflare.com/workers/runtime-apis/request/#requestinit).

La comprobación local con `workerd`, una aserción firmada y dos claves públicas simuladas reprodujo el 403 sin llamadas a JWKS. Al activar la opción, el mismo token permitió servir el HTML. Una respuesta 302 del proveedor mantuvo el 403 sin contactar con el destino de la redirección.

Tras una publicación autorizada, comprueba el inicio de sesión del propietario en una ventana privada. En la pestaña Red, verifica el estado de `GET /` y de los recursos de la interfaz. Comprueba el cierre de sesión y la nueva autenticación. La autorización precede a las consultas de D1 y analítica, por lo que la carga del documento permite verificar Access por separado. Si persiste el 403, contrasta la versión activa y los cuatro ajustes de Access. Usa `npx wrangler tail fuelshift-admin --format pretty` en una terminal privada para observar las invocaciones y termina con Ctrl+C. Evita exportar solicitudes, cabeceras, cookies o tokens. [Registros en tiempo real](https://developers.cloudflare.com/workers/observability/logs/real-time-logs/).

## Verificación y rollback

- Sin sesión y con otra identidad, cada documento, archivo, endpoint y host alternativo debe mostrar el control de Access, 403 o ausencia de ruta. Confirma que las URL de versión están deshabilitadas. Con el propietario, comprueba los cuatro módulos, cierre de sesión y reautenticación; no uses registros reales en capturas o CI.
- Verifica la purga, los conteos de estados tras 0002 y la compatibilidad de las consultas de operación. La edición o purga de un correo nuevo no debe extender su plazo. Prueba las escrituras únicamente con una sugerencia sintética creada y retirada en una comprobación expresamente autorizada.
- Contrasta las métricas con el Dashboard antes de interpretarlas. Distingue vistas y visitas de Web Analytics y eventos de producto estimados. El panel guarda agregados en memoria del Worker durante 5 minutos para analítica y 10 para sistema, por periodo y configuración. Las respuestas HTTP y la bandeja usan `no-store`. El refresco de interfaz consulta de nuevo al Worker dentro de esas ventanas.
- Sistema comprueba los manifiestos con el SHA-256 del recibo, distingue publicación de descarga y obtiene la versión desde `package.json` del SHA publicado. La publicación puede mantener el último conjunto válido aunque falle una ingesta.
- Para retirar el panel, conserva Access y retira el origen del panel o vuelve a la versión anterior del **Worker de administración**. La migración se deja aplicada: el Worker público sigue enviando y purgando con el mismo contrato. No restaures D1 por un fallo del panel. Si hay corrupción confirmada, valora Time Travel con el propietario, reconcilia primero las entradas posteriores al bookmark y documenta qué se perdería al restaurar la base completa. [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/).

## Límites operativos

Un usuario, ningún cron nuevo, ninguna base nueva. Cloudflare limita solicitudes, conexiones externas y lecturas D1 por cuenta. El panel usa una consulta SQL de Analytics Engine por periodo consultado y ciclo de caché, y siete consultas GraphQL acotadas por ciclo. El plan Free y el margen real requieren comprobación privada antes de activar. [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) · [Analytics Engine](https://developers.cloudflare.com/analytics/analytics-engine/pricing/) · [GraphQL](https://developers.cloudflare.com/analytics/graphql-api/limits/).

Cada actualización de Sistema hace hasta tres consultas de Actions en serie, tres preflights y cuatro lecturas de publicación. La caché de 10 minutos permite hasta 18 consultas de Actions y 18 preflights por hora con uso continuo y una sola instancia. Las solicitudes simultáneas y las instancias nuevas pueden aumentar el total. Los OPTIONS consumen cuota de Workers. GitHub limita normalmente las consultas anónimas a 60 por hora por IP y las autenticadas a 5000 por hora por usuario, compartidas con otros clientes. [Límites de GitHub](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).

Ante un límite, el panel detiene el lote y aplaza las consultas al menos un minuto, respetando `Retry-After` y, con cuota agotada, `X-RateLimit-Reset`. Se aplica el plazo más largo. La pausa se conserva en memoria por configuración y puede superar la caché de Sistema. La siguiente lectura depende de una nueva visita y de la caducidad de la caché. Los reinicios y otros aislamientos de Workers tienen cachés independientes.
