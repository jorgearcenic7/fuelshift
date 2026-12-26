# Movilidad eléctrica: fuentes, ingesta y activación

Integración eléctrica: fuentes verificadas, contrato de datos, ingesta y procedimiento seguro
de activación ([ADR 0009](decisions/0009-datos-de-recarga-electrica.md)), y mapa energético
unificado ([ADR 0010](decisions/0010-mapa-energetico-unificado.md)). RIPREE ya opera
en producción con 12.178 emplazamientos, según confirmación del propietario para
la [ADR 0011](decisions/0011-planificador-electrico-unificado.md), de 5 de diciembre
de 2026. No se ha comprobado producción de nuevo durante esta redacción. Los
recuentos históricos de descargas que siguen mantienen sus fechas originales.
REVE permanece desactivado. El [plan histórico](planificador-electrico-plan.md)
registra el orden de migración. El [dominio eléctrico](../src/domain/electric-trip-plan/README.md)
y su integración están incorporados al código; su despliegue no se acredita aquí.

## Fuentes verificadas (30/11/2026)

| Fuente                                                                                                                                                                                                                            | Qué aporta                                                                                                                    | Acceso y coste                             | Licencia y condiciones                                                                                          | Uso en FuelShift             |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| [RIPREE, exportación pública](https://energia.serviciosmin.gob.es/Ripree/ExportarInstalaciones/Export) ([catálogo MITECO](https://catalogo.datosabiertos.miteco.gob.es/catalogo/es/dataset/6ee8d46f-93bd-478f-8e29-3ba4f6d8405c)) | Instalaciones, EVSE y conectores: operador, ubicación, horario, potencia, tensión, intensidad, accesibilidad, métodos de pago | POST sin clave; una petición por ejecución | CC BY 4.0 (MITECO)                                                                                              | Catálogo del mapa            |
| [REVE, API externa v1](https://www.mapareve.es/docs/api/external/v1)                                                                                                                                                              | Emplazamientos OCPI, tarifas por conector, estado operativo y estado individual por EVSE                                      | Clave en `x-api-key`; gratuita             | No comercial; citar a REE y la fecha de actualización ([aviso legal de REE](https://www.ree.es/es/aviso-legal)) | Enriquecimiento, desactivado |

Comprobaciones realizadas:

- Se descargó la especificación pública de REVE
  (`https://www.mapareve.es/api/external/v1/docs/api-docs.json`), sin la clave. Ninguna
  petición autenticada se ha hecho a REVE.
- Se descargó una vez la exportación real de RIPREE y se ejecutó la ingesta sobre ella fuera
  del repositorio: 43 410 filas, 1 rechazada (estándar «TeslaConnectorEurope…», no OCPI),
  12 177 emplazamientos, 36 196 EVSE y 43 409 conectores en 51 provincias.
- La API «pública» que enlaza RIPREE apunta a `preenergia.serviciosmin.mityc.age`, un host
  interno; en el servidor público `RIPREE_API/api/locations` responde HTTP 500.
- datos.gob.es lista además un servicio de mapas del Geoportal de MITECO (INSPIRE), sin
  descarga de datos estructurados.

### Límites de REVE

La concesión de acceso mencionaba un límite de «5 peticiones/hora». La especificación pública
de la API, descargada sin clave el 30/11/2026 dos veces con el mismo contenido (SHA-256
`f8656600f093685b5769af515117f5177011c79cd75467525f2a87ca31ec46c6`, ETag
`W/"f8656600f093685b5769af515117f517"`), lo precisa en `info.description`: «Clientes con rol normal: **5** peticiones por consulta y hora, y
**1.000** peticiones en total por hora \[…\] Al superar cualquiera de los límites se devuelve
HTTP 429 hasta que se restablezca la ventana horaria». La «consulta» es la URL canónica, así
que cada página (`page=N`) cuenta por separado. FuelShift deja margen: 4 por URL y 900 por
hora (`ReveQuota`).

La especificación no dice qué rol tiene una clave concreta ni cómo canoniza la URL. FuelShift
envía siempre la misma cadena para la misma página, así que su recuento local coincide con
cualquier canonización determinista. Hasta que REE confirme el rol de la clave, cada ejecución
hace como máximo **5 peticiones** (valor por defecto de `--max-requests`, que puede
ampliarse; no hay un tope que lo impida): si el límite
efectivo fuera de 5 por hora en total, el peor caso sería un HTTP 429, que se recuerda y
detiene las ejecuciones siguientes sin perder el avance. Con ese límite, un recorrido completo
de unas 900 páginas tardaría más que el ciclo semanal: REVE no llegaría a publicarse.

| Recurso                         | Uso                                                                                   | Paginación            | Incremental                             |
| ------------------------------- | ------------------------------------------------------------------------------------- | --------------------- | --------------------------------------- |
| `GET /locations`                | Describe cada conector (estándar, formato, corriente, potencia) para atribuir tarifas | `page`, `limit ≤ 100` | `date_from`                             |
| `GET /connectors/tariffs`       | Tarifas vigentes por conector                                                         | igual                 | `date_from`                             |
| `GET /evses/operational_status` | Estado operativo (`true`/`false`) con su fecha                                        | igual                 | `date_from`                             |
| `GET /evses/{id}/status`        | Disponibilidad individual                                                             | —                     | No se usa                               |
| `GET /cpos`                     | Datos fiscales del operador                                                           | igual                 | No se usa: RIPREE ya da código y nombre |

## Modelo

```text
Emplazamiento (COD.INSTALACION · Location OCPI)
└── EVSE (ID. PUNTO DE RECARGA, eMI3 si el operador lo cumple)
    └── Conector (ID. CONECTOR: estándar, formato, corriente, potencia, tensión, intensidad)
        └── Tarifas REVE (por conector, opcionales)
```

Reglas de normalización de RIPREE (`pipeline/src/fuelshift_data/charging/ripree.py`):

- Se exigen exactamente las 29 columnas verificadas; si cambian, la ingesta falla.
- Los datos del emplazamiento y del EVSE se repiten en cada conector y deben coincidir.
  Días, servicios y métodos de pago llegan en orden variable y se comparan como conjuntos.
- Horarios: «24/7», tramos por día o `unknown`. Un tramo sin nombre de día pertenece al día
  anterior («Lunes (07:00 - 23:59) (00:00 - 01:00)»). Si queda texto sin reconocer, el
  horario es `unknown`: no se publica uno incompleto.
- La exportación pierde el cero inicial del código postal («5001»). Se restituye solo si el
  resultado empieza por el código de la provincia; si no, `null`.
- Tensión o intensidad 0 o vacía significa «no informado» (`null`). La potencia es obligatoria.
- Provincia: nombre oficial del INE convertido a su código de dos cifras.
- Un EVSE presente en dos instalaciones se rechaza en ambas. Los rechazos se cuentan por
  motivo en `quality.rejection_reasons`.

Tarifas de REVE (`charging/reve_records.py`):

- Decimales exactos, sin IVA, con el IVA aparte. Según REVE, un `vat` omitido significa «no se
  aplica IVA», distinto de 0 %: se publica como `null` y no se convierte.
- Se conservan `step_size`, todas las restricciones y los campos OCPI 2.2.1 que cambian el
  precio o su ámbito: `type`, `min_price`, `max_price`, `tariff_alt_text` y `tariff_alt_url`.
  Se descartan solo metadatos que no lo cambian (`country_code`, `party_id`, `last_updated`,
  `energy_mix`). Cualquier otro campo desconocido invalida la tarifa en lugar de publicarla
  con un significado incompleto.
- Validez respecto al momento de publicar (`sources.reve.as_of`): se publican las vigentes
  (`current`) y las futuras (`future`); las caducadas se descartan y se cuentan.
- Unidades según OCPI 2.2.1, la versión que declaran los emplazamientos: `ENERGY` en €/kWh con
  `step_size` en Wh; `TIME` y `PARKING_TIME` en €/h con `step_size` en segundos (el ejemplo de
  REVE, 300 = 5 minutos, lo confirma); `FLAT` en € por sesión. `CONGESTION_TIME` es una
  extensión de Tesla. Esta fase no calcula el coste de una recarga.

Cada EVSE publicado con REVE indica qué se sabe de sus tarifas (`tariff_status`), para no
confundir «desconocido» con «sin tarifa»:

| Valor           | Significado                                                       |
| --------------- | ----------------------------------------------------------------- |
| `reported`      | Hay al menos una tarifa vigente o futura publicada.               |
| `none_reported` | REVE tiene el conector y no comunica ninguna tarifa.              |
| `expired`       | REVE solo comunica tarifas caducadas.                             |
| `ambiguous`     | Varios EVSE de REVE comparten el identificador oficial: se omite. |
| `unknown`       | REVE no tiene información de tarifas para este EVSE.              |

`operational: null` significa que REVE no comunica estado o que el cruce es ambiguo.

## Contrato publicado

`recarga/manifest.json`, `recarga/index.json` y `recarga/provinces/NN.json`, descritos en
[`contracts/schemas/charging-manifest.schema.json`](../contracts/schemas/charging-manifest.schema.json),
[`charging-index.schema.json`](../contracts/schemas/charging-index.schema.json) y
[`charging-province.schema.json`](../contracts/schemas/charging-province.schema.json) (contrato
1.1.0), con ejemplos sintéticos en `contracts/examples/recarga/`. Los lectores aceptan
también el contrato 1.2.0 (esquemas `charging-*.v1.2`, ejemplo en
`contracts/examples/recarga-1.2/`), que el productor ya sabe generar pero no exporta
hasta la [promoción autorizada](ripree-automation.md#promoción-del-contrato-120-y-rollback). Véase el
[README de contratos](../contracts/README.md#versionado). Los tres comparten una
`generation` (20 caracteres de SHA-256 del contenido provincial); el pipeline rechaza la
publicación si no coinciden o si el índice no sitúa cada emplazamiento en la provincia cuyo
archivo tiene su detalle. El manifiesto incluye hashes SHA-256,
recuentos y calidad. Las condiciones de cada fuente se declaran por separado:

- `sources.ripree`: atribución a MITECO, licencia CC BY 4.0, la lista de modificaciones que
  exige esa licencia y `applies_to` (todo salvo `evses[].reve`).
- `sources.reve` (solo con REVE): atribución a REE, `commercial_use: false`, `license: null`,
  condiciones de la concesión, fecha de actualización de los datos según REVE
  (`data_updated_at`), inicio de cada sincronización (`synced_at`) y cobertura del cruce.

Cada EVSE lleva un bloque `reve` únicamente si la publicación incluyó REVE. `file_name` solo
publica el nombre de una exportación oficial (`InstalacionesPublicas_AAAAMMDD_HHMMSS.csv`).

## Reproducir en local

```powershell
$env:PYTHONPATH = "pipeline/src"
# Descarga RIPREE (una petición, ~50 s) y publica en data/processed/recarga
.\.venv\Scripts\python.exe -m fuelshift_data.charging publicar
# Repetir con una exportación oficial ya descargada, sin red
.\.venv\Scripts\python.exe -m fuelshift_data.charging publicar --source-file ruta\export.csv
```

Con `--source-file`, el manifiesto conserva la URL oficial y usa como fecha de descarga la de
modificación del archivo.

Para verlo en el mapa local, `npm run data:prepare-charging` valida el conjunto con
`scripts/charging-dataset.mjs` y sustituye de golpe `public/data/recarga/` (solo acepta un
destino llamado `recarga`). Ese módulo se reutiliza en la [publicación automática](ripree-automation.md):

- comprueba los tres documentos contra sus esquemas;
- comprueba tamaños, hashes, recuentos, generación y la correspondencia completa del índice
  con el detalle provincial;
- rechaza enlaces y junctions en el origen, el destino y sus carpetas intermedias.

Si algo falla, conserva el último conjunto válido. Sin esa carpeta, la web
indica «Puntos de recarga: datos aún no publicados» y las gasolineras funcionan igual.

## Calidad conocida de RIPREE (descarga del 3/12/2026)

Comprobación independiente de índice, manifiesto y provincias preparados: 12 177
emplazamientos, 36 198 EVSE y 43 409 conectores en 51 provincias, misma generación, sin
identificadores repetidos y con los grupos de conectores, coordenadas y textos del índice
iguales a los del detalle.

- **Potencias incoherentes.** En DC, donde la potencia es tensión × intensidad sin
  ambigüedad, 616 conectores de 396 emplazamientos declaran más de un 10 % por encima de ese
  producto. El caso extremo declara 1000 kW con 1000 V y 200 A. El pipeline los marca
  (`power_inconsistent` en el detalle y quinto elemento de cada grupo del índice) sin cambiar
  `max_power_kw`. La web muestra la cifra oficial como «potencia declarada» con aviso, en la
  lista, el marcador, el tooltip y la ficha. El filtro de potencia mínima y el orden por
  potencia solo usan conectores coherentes. En AC no se comprueba, porque los operadores
  mezclan tensión de fase y de línea. El futuro planificador eléctrico no usará estas cifras
  como velocidad de carga ([ADR 0010](decisions/0010-mapa-energetico-unificado.md)).
- **Tensión o intensidad sin informar** en 15 572 conectores.
- **Coordenadas repetidas:** 510 emplazamientos repiten las coordenadas exactas de otro (545
  con los 5 decimales del índice, unos 1,1 m). El mapa los ofrece en una lista al pulsar, sin
  fusionarlos.

`data/processed/` y `data/state/` están ignorados por Git. Las pruebas
(`pipeline/tests/test_charging_*.py`) no usan la red ni la clave.

## Sincronización de REVE

`python -m fuelshift_data.charging sincronizar-reve --state data/state/reve` se niega a
funcionar sin `FUELSHIFT_REVE_ENABLED=true` y `REVE_API_KEY`. Hace como máximo **5 peticiones
por ejecución** (`--max-requests`), un límite provisional hasta que REE confirme el rol de la
clave. Para cada recurso (`locations`, `connectors/tariffs`, `evses/operational_status`):

1. Toma un cerrojo exclusivo del directorio de estado (`.sync.lock`). Si otra ejecución lo
   tiene, termina con código 75; un cerrojo de más de 2 horas se considera abandonado y se
   recupera.
2. Empieza un recorrido completo si nunca lo hubo o tiene 7 días; si no, uno incremental con
   `date_from` = inicio del último terminado − 30 minutos, en segundos enteros.
3. Antes de cada página comprueba el registro de cuota (`ledger.json`): 4 peticiones por URL y
   900 por hora, por debajo de 5 y 1000. Anota la petición antes de enviarla. Tras un 429
   guarda «no consultar hasta» (1–2 horas según `Retry-After`) y lo respeta en las siguientes
   ejecuciones.
4. Valida cada elemento por separado y guarda el avance tras cada página. Una página con más
   de 100 elementos o fuera de contrato cuenta como fallo.
5. Termina al recibir una página con menos de 100 elementos. El completo sustituye los
   registros (detecta bajas); el incremental los actualiza.

Un recurso queda **bloqueado**, sin gastar más cuota, hasta que el propietario lo revise:

- si la misma página falla 3 veces por contrato o 10 por red o 5xx;
- si la paginación supera 2000 páginas;
- si un completo llega vacío, el primero tiene menos de 1000 registros
  (`--minimo-primer-completo`, provisional), más de un 5 % de rechazos o un 20 % menos de
  registros que el anterior. El completo rechazado se descarta y se conserva el conjunto
  previo.

`desbloquear-reve --resource <recurso>` levanta el bloqueo sin usar la clave
(`--descartar-avance` reinicia el recorrido; es necesario tras un bloqueo por paginación
interminable, que conserva el avance). Un recurso bloqueado no impide sincronizar los demás.

Limitaciones conocidas de esta fase, pendientes antes de activar REVE:

- `--aceptar-caida` solo actúa en la ejecución que **termina** el recorrido completo y no se
  guarda en el estado. Con 5 peticiones por ejecución, un completo dura muchas ejecuciones: si
  la última no lleva la opción, se vuelve a rechazar y se pierde el recorrido.
- `desbloquear-reve` no toma el cerrojo: no debe ejecutarse mientras sincroniza otro proceso.
- La recuperación de un cerrojo abandonado tiene una carrera si dos procesos lo detectan a la
  vez, el cerrojo no se renueva durante una ejecución y en Windows un archivo abierto por otro
  proceso puede impedir apartarlo.
- Un 401/403 no se recuerda entre ejecuciones: cada ejecución programada gastaría una petición.
- El porcentaje de rechazos de `locations` mezcla unidades (emplazamientos rechazados frente a
  conectores recibidos) y sale más bajo de lo real.
- Los números JSON de REVE se leen como `float` antes de convertirlos a decimal exacto.

Las redirecciones no se siguen nunca: urllib copiaría la cabecera `x-api-key` al nuevo destino.
La clave se valida como ASCII visible, se guarda en un contenedor opaco y los errores se lanzan
fuera del marco que construye la petición, para que no aparezca en mensajes, causas
encadenadas ni variables de un traceback.

Códigos de salida, pensados para una automatización futura:

| Código | Significado                                                                                                |
| ------ | ---------------------------------------------------------------------------------------------------------- |
| 0      | Terminado o en pausa normal por el presupuesto de la ejecución.                                            |
| 1      | Error de datos, de publicación o REVE desactivado.                                                         |
| 3      | Requiere revisión: recurso bloqueado, error de contrato, clave ausente, mal formada o rechazada (401/403). |
| 75     | Transitorio: 429, cuota local, red, 5xx o cerrojo ocupado.                                                 |

`publicar --reve-state data/state/reve` exige también `FUELSHIFT_REVE_ENABLED=true` y solo
usa recursos con al menos un recorrido completo aceptado cuya última sincronización
terminada, completa o incremental, empezó hace menos de 48 horas (`--reve-max-age-hours`).
Las tarifas exigen además `locations` reciente, porque sin él no se detectan EVSE ambiguos.
Una baja solo se detecta en el completo semanal, así que puede seguir publicada hasta unos
7 días.

Limitación conocida: la paginación es por desplazamiento y un completo puede durar varias
ejecuciones. Si REVE inserta o retira registros entre páginas, alguno puede omitirse y
figurar como baja hasta el siguiente completo. Los controles anteriores evitan las pérdidas
masivas, no las aisladas.

## Sonda manual (22/12/2026)

El propietario autorizó REVE para **tarifas**, no para disponibilidad en tiempo real. La
especificación publicada lo aclara: el límite de 5 es por consulta (cada URL y página) y hay
otro global. El primer paso es `.github/workflows/sonda-reve.yml`, solo manual
(`workflow_dispatch`) y desde `main`: una petición a `locations` y otra a
`connectors/tariffs`, con el secreto `REVE_API_KEY` y el estado en una carpeta temporal.
No publica nada ni guarda estado. `python -m fuelshift_data.charging.reve_probe` resume en la
ejecución registros, rechazos, campos, presencia de `evse_id` y forma de `connector_id`,
para responder a las dudas 1, 3, 8 y 9. Sincronización activada a la vez, a petición del propietario: `update-ripree.yml` pasa a
ejecutarse cada 2 horas (`17 1-23/2 * * *`; al principio, cada 4) y, antes de publicar RIPREE, ejecuta
`sincronizar-reve` para `locations` y `connectors/tariffs` (hasta 300 peticiones, con el
registro de cuota de 4 por URL y 900 por hora). El estado se guarda en la **caché de
Actions** (`reve-state-*`), gratuita y fuera de Git; si se pierde, se empieza un recorrido
completo sin publicar nada antiguo. `publicar --reve-state` solo incorpora tarifas con un
completo aceptado de menos de 48 horas. La ficha del cargador aún no las muestra: será la
siguiente PR, tras revisar el informe de la sonda (dudas 1, 3, 8 y 9).

## Dudas abiertas

Se comprobarán con la primera consulta autorizada, una página por recurso:

1. La especificación declara `evses`, `connectors`, `tariffs`, `elements`, `price_components`
   y `restrictions` como objeto (`allOf`), mientras que OCPI usa listas (salvo
   `restrictions`). El código acepta ambas formas.
2. Si `/locations` sin `only_dynamic_info` cubre todo RIPREE y con qué identificadores; con
   ello se fijará el mínimo del primer completo, hoy 1000 por recurso.
3. Si `evse_id` llega siempre en `/connectors/tariffs` (no es obligatorio).
4. Base de la paginación (se asume que empieza en 1), tope real de `limit`, respuesta tras la
   última página y estabilidad del orden.
5. Si `date_from` informa de tarifas retiradas; mientras tanto, el completo semanal las elimina.
6. Zona horaria de las fechas de RIPREE (se publican como hora local sin zona).
7. Confirmación escrita de que la concesión permite almacenar y republicar datos derivados.
8. Qué campos de tarifa envía REVE realmente: uno no previsto invalidará esas tarifas y se
   verá en los rechazos.
9. Si `connectors[].id` (en `/locations`) y `connector_id` (en `/connectors/tariffs`) son
   identificadores SGV globales y comunes, como indica la especificación. Si fueran locales al
   EVSE («1», «2»), los registros se pisarían y las tarifas se asignarían mal.
10. Qué rol tiene la clave concedida y si el límite efectivo es 5 por URL o 5 en total.

## Estado y siguientes fases

1. **Mapa único** implementado y catálogo RIPREE ya publicado; la
   [automatización](ripree-automation.md) conserva su control operativo y respaldos.
2. **Planificador eléctrico unificado**: dominio, optimizador e integración visual
   implementados según el [CHANGELOG](../CHANGELOG.md), sin acreditar aquí su despliegue.
   El [plan histórico](planificador-electrico-plan.md) conserva las dependencias.
   Rápida y equilibrada no requieren tarifas; económica exige precios suficientes,
   admite tarifas personales identificadas y aplica la tolerancia de la
   [ADR 0012](decisions/0012-tolerancia-economica-electrica.md).
3. **REVE** sigue desactivado y no es una dependencia de este plan. Una eventual
   activación requiere autorización específica; no se presupone aprobada ni se
   activa para completar precios desconocidos.
4. **Comparador y estadísticas con precios reales de recarga** quedan fuera de
   esta fase y requieren su propio alcance.
