# Operación de sugerencias

El servicio permanece **desactivado**. Esta guía describe la operación del sistema
de la [ADR 0013](decisions/0013-sugerencias.md) y no autoriza activarlo. No hay
panel propio, lectura pública ni correo saliente.

**Estado (diciembre de 2026).** El propietario ha completado los pasos 2 a 5 y el
despliegue del Worker apagado:

| Recurso                    | Estado                                                                                                                  |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| D1 `fuelshift-sugerencias` | Jurisdicción UE, `database_id = da5234b7-c9e2-45d6-ac0c-d207308216f1`, migración 0001 aplicada                          |
| Turnstile                  | Widget gestionado, sin pre-clearance                                                                                    |
| Secretos del Worker        | `TURNSTILE_SECRET_KEY` y `VISITOR_SALT` configurados (no se leen ni se guardan aquí)                                    |
| Worker                     | `https://fuelshift-sugerencias.jorgearcenic7.workers.dev`, `FEEDBACK_ENABLED=false`; OPTIONS 204 y POST 503 comprobados |
| Cron de purga              | Registrado (`17 * * * *`)                                                                                               |

Quedan el paso 1 (puntos de privacidad, véase la revisión del 13-12-2026 en la ADR),
la [prueba controlada del widget](#prueba-controlada-del-widget-real) y los pasos 6
a 8. El identificador de D1 no es secreto: sin un token de la cuenta no da acceso.

## Activación por el propietario

1. Resolver y aprobar los puntos de privacidad de la ADR, incluidas las bases
   jurídicas, el DPA, las transferencias y el comportamiento real de Turnstile en
   el navegador. Aprobar también el texto y la CSP preparados para la activación.
2. Confirmar que la cuenta sigue en **Workers Free** y que las cuotas compartidas
   de [servicios](cuotas-servicios.md) tienen margen. No habilitar un plan de pago.
3. Solo tras autorización, desde la raíz y con la sesión privada del propietario:

   ```powershell
   $cfg = "workers/feedback/wrangler.toml"
   npx wrangler d1 create fuelshift-sugerencias --jurisdiction=eu
   ```

   Elegir `eu` es una decisión de creación irreversible. La documentación describe
   la jurisdicción pero no confirma expresamente su disponibilidad y gratuidad en
   Free: si el panel pide cambiar de plan o no ofrece EU, detener la activación y
   consultar al propietario; no crear automáticamente una base en otra ubicación.

4. Copiar el UUID real en `database_id` de `wrangler.toml`, mantener
   `FEEDBACK_ENABLED = "false"` y aplicar el esquema:

   ```powershell
   npx wrangler d1 migrations apply fuelshift-sugerencias --remote --config $cfg
   ```

5. Crear un único widget Turnstile Free gestionado, restringido al dominio real;
   dejar desactivada la opción de pre-clearance. Su clave de sitio es pública;
   la clave secreta no llega a la web. Configurar los dos secretos en el Worker:

   ```powershell
   npx wrangler secret put TURNSTILE_SECRET_KEY --config $cfg
   npx wrangler secret put VISITOR_SALT --config $cfg
   ```

   Usar una sal aleatoria nueva y distinta de la de rutas. No pasar secretos como
   argumentos ni guardarlos en el repositorio. Ajustar `ALLOWED_ORIGINS` al origen
   exacto de producción, sin previews ni comodines.

6. El propietario revisa el diff final antes de desplegar el Worker con el
   interruptor aprobado en `true` y publicar la web con `NEXT_PUBLIC_FEEDBACK_URL`
   y `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, la privacidad aprobada y la CSP correspondiente.
   El Worker se despliega manualmente con `npx wrangler deploy --config $cfg`;
   ningún workflow de este repositorio lo hace.
   En el publicador Direct Upload, los valores públicos se configuran como
   variables de GitHub Actions: `NEXT_PUBLIC_FEEDBACK_URL` y
   `NEXT_PUBLIC_TURNSTILE_SITE_KEY`. Además, `FEEDBACK_ENABLED=true` autoriza
   incorporarlos al build; ausente o falso mantiene ambos vacíos. Este flag de
   GitHub no cambia el interruptor del Worker: se revisan y activan por separado.
   Las variables de Pages no llegan al build ejecutado por GitHub.
7. Probar un envío real autorizado sin datos personales, comprobar su presencia
   en la bandeja privada, marcarlo revisado y borrarlo por su UUID. Verificar el
   widget en navegador: cookies, almacenamiento y solicitudes antes de abrir el
   formulario y después. No publicar la afirmación «sin cookies» por suposición.
8. Activar la vigilancia pública solo al finalizar: variables de GitHub
   `FEEDBACK_MONITOR_ENABLED=true` y `FEEDBACK_URL=https://<worker>/sugerencias`.
   El preflight comprueba disponibilidad/CORS; **no verifica D1, Turnstile ni purga**.
   La auditoría privada opcional del apartado siguiente requiere una autorización
   distinta para la credencial de lectura; no se activa con esas dos variables.

## Prueba controlada del widget real

Objetivo: comprobar qué guarda el widget real en el navegador antes de publicar
cualquier frase sobre cookies (ADR 0013, punto 4). No activa el Worker, no envía
el token a ningún servidor y no escribe en D1.

1. En el panel de Turnstile, añadir **temporalmente** `localhost` a los hostnames
   del widget. Anotar la hora; retirarlo al terminar.
2. En una sesión privada de Chrome y otra de Firefox, abrir las DevTools
   (Application/Almacenamiento) y ejecutar desde la raíz:

   ```powershell
   node scripts/probe-turnstile-storage.mjs <clave-de-sitio> <carpeta-de-evidencias>\turnstile.json
   ```

   El script abre Chromium con una página local en `http://localhost:8788` que solo
   carga el widget. Registra cookies de todos los dominios, `localStorage`,
   `sessionStorage` e IndexedDB de la página y de los marcos accesibles en tres
   momentos: antes de cargar el script, con el widget mostrado y tras obtener el
   token. Nunca imprime el token, solo su longitud. Si el desafío no se supera en un
   navegador automatizado, repetir los mismos pasos a mano en ambos navegadores.

3. Guardar el JSON y capturas de DevTools en la carpeta de evidencias del trabajo.
4. Retirar `localhost` del widget y confirmar en el panel que solo queda el dominio
   de producción.

Lectura del resultado: si aparece `cf_clearance` u otro almacenamiento, documentarlo
y revisar la frase «No usa cookies» y la exención del art. 22.2 LSSI antes de
activar. Si no aparece nada, la conclusión se limita a ese navegador, versión y
fecha; no convierte la prueba en una garantía general.

## Consulta privada

Usar la consola D1 del panel o Wrangler con la sesión del propietario. Las
consultas no se ejecutan desde Actions ni generan archivos. Las de estado y
purga devuelven únicamente agregados; la bandeja devuelve hasta 50 mensajes,
incluido su estado `nueva` o `revisada`, sin correo ni contexto por defecto.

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
# Marcar revisada; esta operación no prolonga la conservación.
npx wrangler d1 execute $db --remote --config $cfg --command "UPDATE suggestions SET status = 'revisada' WHERE id = '$suggestionId'"
# Retirar solo el correo, o borrar la sugerencia completa, a petición.
npx wrangler d1 execute $db --remote --config $cfg --command "UPDATE suggestions SET email = NULL WHERE id = '$suggestionId'"
npx wrangler d1 execute $db --remote --config $cfg --command "DELETE FROM suggestions WHERE id = '$suggestionId'"
```

No interpolar correos libres ni exportar D1 salvo necesidad justificada. Los
mensajes también pueden contener datos personales: no copiarlos a issues,
commits, capturas públicas ni registros de CI. Sin correo, localizar la sugerencia
por texto/fecha aportados; el registro seudónimo no permite enlazarla a nadie.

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

El propietario puede retirar las dos variables públicas de la compilación y
desplegar el Worker con `FEEDBACK_ENABLED=false`; dejar la purga activa mientras
existan datos. Desactivar `FEEDBACK_MONITOR_ENABLED` para detener el preflight.
Un Worker desplegado sigue consumiendo peticiones aunque responda 503: ante una
avalancha hay que revisar rutas y exposición, no solo el interruptor. No borrar
D1 ni activar pago para recuperar disponibilidad sin decisión expresa.

Fuentes oficiales comprobadas: [D1 Free](https://developers.cloudflare.com/d1/platform/pricing/),
[límites D1](https://developers.cloudflare.com/d1/platform/limits/),
[jurisdicción](https://developers.cloudflare.com/d1/configuration/data-location/),
[Turnstile Free](https://developers.cloudflare.com/turnstile/plans/),
[Cron Events](https://developers.cloudflare.com/workers/configuration/cron-triggers/),
[Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/).
