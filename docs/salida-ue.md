# Salida por la UE para MITECO y RIPREE

## Problema

Desde el 9 de diciembre de 2026 las ejecuciones programadas fallan al descargar
carburantes y RIPREE (incidencia [#81](https://github.com/jorgearcenic7/fuelshift/issues/81)).
El código no cambió: `energia.serviciosmin.gob.es` dejó de aceptar conexiones
TCP desde fuera de la UE y los runners de GitHub salen desde EE. UU.

Prueba del 21 de diciembre de 2026 (TCP 443 desde unos 60 puntos de
[check-host.net](https://check-host.net/check-report/61bc586ek532)): conectan
España, Francia, Alemania, Italia, Portugal, Países Bajos, Polonia, Suecia, Austria,
Bulgaria, Hungría y Eslovenia; agotan el tiempo EE. UU., Canadá, Reino Unido, Suiza,
Brasil, Asia, Turquía, Ucrania y Serbia (y un nodo de Rumanía). Desde un navegador
en España la API responde con normalidad. `geoportalgasolineras.es` sigue accesible
desde Actions.

## Solución

El Worker [`fuelshift-salida-ue`](../workers/salida-ue/src/index.ts), en Workers Free,
delega cada petición en un Durable Object creado con `jurisdiction("eu")`, que solo
se ejecuta en centros de datos de la UE y sale a Internet desde allí. Coste 0 € y sin
servidores propios.

- Solo reenvía `GET /ServiciosRestCarburantes/PreciosCarburantes/...` (actual e
  histórico mensual) y `POST /Ripree/ExportarInstalaciones/GenerarExcel`. Cualquier
  otra ruta o método devuelve 404: no es un proxy abierto.
- Exige `Authorization: Bearer <EGRESS_TOKEN>`. Solo reenvía `Accept`,
  `Content-Type` y `User-Agent`; nunca el token ni cookies.
- `GET /sonda` es público: comprueba la conexión con la página de ayuda de la API
  desde la UE y guarda el resultado un minuto.
- Si MITECO no responde desde la UE, devuelve 502 y el pipeline lo trata como un
  fallo transitorio: se conserva el último conjunto válido.

En el pipeline, [`egress.py`](../pipeline/src/fuelshift_data/egress.py) cambia solo
el destino de la petición cuando existe `FUELSHIFT_EGRESS_URL`. La procedencia
publicada (`source_url`) sigue siendo la URL oficial de MITECO, así que contratos,
verificador y vigilancia no cambian. Sin la variable, todo funciona como antes.

## Activación (propietario)

1. Generar un token largo, por ejemplo con `openssl rand -hex 32`.
2. Desde `workers/salida-ue/`:

   ```sh
   npx wrangler deploy
   npx wrangler secret put EGRESS_TOKEN
   ```

3. Abrir `https://fuelshift-salida-ue.<subdominio>.workers.dev/sonda` desde
   cualquier sitio. `{"ok": true, "status": 200}` confirma que MITECO acepta la
   salida UE de Cloudflare. Con `ok: false` no seguir: la salida UE de Cloudflare
   tampoco está permitida (ver alternativas).
4. En GitHub, **Settings > Secrets and variables > Actions**:
   - variable `FUELSHIFT_EGRESS_URL` = `https://fuelshift-salida-ue.<subdominio>.workers.dev`;
   - secreto `FUELSHIFT_EGRESS_TOKEN` = el mismo token del paso 1.
5. Lanzar **Verificar MITECO** a mano. Si termina bien, lanzar **Actualización
   RIPREE** y **Actualización MITECO en Cloudflare Pages**. La incidencia #81 se
   cierra sola cuando la vigilancia vea los datos al día.

Para volver a la conexión directa basta con borrar la variable
`FUELSHIFT_EGRESS_URL`.

## Límites y alternativas

- Workers Free y Durable Objects Free: unas pocas peticiones al día, muy por debajo
  de sus cuotas. Superarlas produce errores, no cargos.
- Si la sonda falla, la salida tiene que hacerse desde otra máquina en la UE (por
  ejemplo un equipo propio como runner autoalojado) o completar el respaldo del
  [Geoportal](geoportal-shadow.md).

## REVE (22/12/2026)

La API externa de REVE respondió `401` a la clave correcta desde los runners de GitHub.
Desde entonces el Worker admite también `GET /reve/{locations|connectors/tariffs|evses/operational_status|cpos}`,
que reenvía a `https://www.mapareve.es/api/external/v1/...` desde la UE. Solo en esas rutas
pasa la cabecera `x-api-key` (nunca hacia MITECO) y no se sigue ninguna redirección, para que
la clave no salga hacia otro sitio. `egress.py` traduce las URL de REVE a esa ruta; la sonda y
la sincronización de `update-ripree.yml` usan las mismas variables que MITECO. Requiere volver
a desplegar el Worker (`npx wrangler deploy` en `workers/salida-ue`).
