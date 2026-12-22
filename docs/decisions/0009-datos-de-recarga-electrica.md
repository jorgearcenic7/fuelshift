# 0009. Datos de recarga eléctrica: catálogo RIPREE y enriquecimiento REVE

Estado: **Aceptada** (22 de diciembre de 2026, por el propietario; propuesta el 30 de noviembre de 2026). REVE se activa por fases: primero una sonda manual de 2 peticiones (`sonda-reve.yml`) y, tras revisar su informe, solo las tarifas. La disponibilidad en tiempo real queda fuera. Primera fase de la movilidad eléctrica:
investigación, contrato, ingesta, seguridad y pruebas. No incluye interfaz ni optimizador
eléctrico, no activa consultas autenticadas a REVE ni publica datos de recarga. Las ADR
0001 a 0008 no cambian.

## Contexto

FuelShift quiere un único mapa energético con gasolineras y cargadores y, más adelante, un
planificador de rutas que adapte las recomendaciones al vehículo. El propietario obtuvo el
30/11/2026 acceso a la API de REVE (Red Eléctrica): clave válida hasta el 30/11/2027,
cabecera `x-api-key`, uso no comercial y atribución obligatoria a REE con la fecha de
actualización. La hipótesis inicial era RIPREE como catálogo y REVE como enriquecimiento.

Fuentes verificadas el 30/11/2026, sin usar la clave (detalle en
[docs/movilidad-electrica.md](../movilidad-electrica.md)):

- **Especificación de REVE** (`/api/external/v1/docs/api-docs.json`, pública, Swagger 2.0,
  v1.0.0). Recursos: `/cpos`, `/locations` (con EVSE y conectores), `/connectors/tariffs`
  (tarifas OCPI por conector) y `/evses/operational_status` (estado operativo booleano).
  La disponibilidad (`AVAILABLE`, `CHARGING`…) solo existe por EVSE individual
  (`/evses/{evse_id}/status`). Paginación `page`/`limit` (máximo 100), sin recuento total;
  `date_from` filtra por cambios. Límites por clave y hora: **5 peticiones por consulta (URL
  canónica) y 1000 en total** para el rol normal; al superarlos, HTTP 429 hasta la siguiente
  ventana. El «5 por hora» recibido es, por tanto, por URL y no global.
- **RIPREE en datos abiertos**: MITECO publica la exportación pública de instalaciones en su
  catálogo (`6ee8d46f-…`) y en datos.gob.es con licencia **CC BY 4.0**, sin clave. La
  descarga real (POST, 45 MB, UTF-16LE sin BOM) contenía 43 410 conectores, 36 196 EVSE y
  12 177 instalaciones de 160 operadores en 51 provincias (ninguna en Melilla). No incluye
  precios ni disponibilidad: `ESTATUS` solo está informado en 312 filas.
- **REE, aviso legal** (ree.es): reutilización solo informativa y no comercial, citando a la
  sociedad como fuente y la fecha de la última actualización, sin alterar el sentido de los
  datos. No se halló un aviso específico de mapareve.es; la concesión de acceso es la
  autorización aplicable.
- La API «pública» enlazada desde RIPREE apunta a un host de preproducción no accesible y su
  ruta equivalente en el servidor público responde HTTP 500: no se usa.

Ninguna fuente basta sola: RIPREE no tiene tarifas ni estado, y REVE exige clave, cuota y
uso no comercial, y su cobertura real de emplazamientos no puede medirse sin consultarla.

## Decisión

1. **RIPREE es el catálogo del mapa.** Ingesta completa en cada ejecución (una petición),
   validación estricta de columnas, agrupación conector → EVSE → emplazamiento y publicación
   transaccional en `recarga/` (manifiesto y un JSON por provincia, contrato
   `charging-*.schema.json`). Se conserva el último conjunto válido si algo falla: menos de
   8000 emplazamientos, más de un 2 % de filas rechazadas o una caída de más del 20 %.
2. **REVE solo enriquece**, nunca crea emplazamientos: tarifas completas por conector (todas
   las dimensiones, IVA, `step_size`, restricciones y los campos OCPI que cambian el precio,
   como `type`, `min_price` y `max_price`) y estado operativo con su fecha. Un campo de tarifa
   desconocido invalida la tarifa. Cada EVSE indica si sus tarifas son conocidas, inexistentes,
   caducadas, ambiguas o desconocidas.
3. **Cruce inequívoco por identificador oficial.** Un dato de REVE se asocia a un EVSE de
   RIPREE solo si coincide su identificador (sin «\*» y sin distinguir mayúsculas).
   El diagnóstico del 22/12/2026 comprobó que los 46.468 registros de tarifas
   coincidían con `locations` por conector SGV y EVSE SGV, no por EVSE público.
   Se resuelve primero el conector en `locations`, se verifica el EVSE interno
   (o una referencia pública inequívoca) y se cruza con RIPREE mediante el EVSE
   público del descriptor. Sin descriptor o ante referencias contradictorias se
   descarta la tarifa. También se rechaza un EVSE interno con varios IDs públicos.
   La tarifa se atribuye a un conector RIPREE solo si un único conector del EVSE tiene el mismo
   estándar, formato y corriente; si no, queda en el EVSE con la descripción del conector de
   REVE. Si REVE describe dos conectores equivalentes en el mismo EVSE, tampoco se atribuye.
   Si REVE asigna el mismo identificador oficial a varios EVSE propios, no se publican sus
   tarifas ni su estado. No se cruza por coordenadas ni por nombre. Un EVSE que RIPREE declara en dos instalaciones
   se rechaza en ambas. Los descartes se cuentan en `sources.reve.coverage`.
4. **Sincronización REVE reanudable con cuota propia.** Recorrido completo semanal (detecta
   bajas) e incremental con `date_from` y 30 minutos de solape. El avance se guarda tras cada
   página. Un registro persistente limita a 4 peticiones por URL y 900 por hora (por debajo
   de 5 y 1000), recuerda los 429 entre ejecuciones y, de forma provisional, permite 5
   peticiones por ejecución. Un cerrojo impide ejecuciones simultáneas. Ante un error se
   detiene sin reintentar en la misma ejecución, y el recurso se bloquea hasta una revisión
   manual si la misma página falla 3 veces (contrato) o 10 (red, 5xx), o si un recorrido
   completo llega vacío, por debajo del mínimo, con más de un 5 % de rechazos o con un 20 %
   menos que el anterior. Los códigos de salida distinguen éxito, error, revisión y fallo
   transitorio.
   No se consulta `/evses/{id}/status`: serían miles de peticiones y un sitio estático
   mostraría como «libre» algo que ya no lo es.
5. **Seguridad de la clave.** Solo se lee de `REVE_API_KEY`, viaja únicamente en la cabecera
   y no aparece en URL, registros, errores, causas encadenadas, variables de un traceback,
   estado ni salidas; las pruebas lo verifican. Las redirecciones se rechazan, porque urllib
   reenviaría la cabecera a otro host. Consultar y
   publicar datos de REVE exige `FUELSHIFT_REVE_ENABLED=true`; solo se publican recursos
   cuya última sincronización empezó hace menos de 48 horas, las tarifas exigen `locations`
   reciente y se descartan las caducadas.
6. **Condiciones separadas.** El manifiesto declara para RIPREE la licencia CC BY 4.0 y las
   modificaciones aplicadas, y para REVE el uso no comercial, la atribución a REE y la fecha
   de actualización de sus datos, indicando a qué campos se aplica cada una.
7. **Nada se activa en esta fase.** No hay workflow que consulte REVE ni publique `recarga/`.
   CI usa solo fixtures sintéticos.

## Alternativas descartadas

- **Solo REVE.** Depende de la clave y de la cuota para todo el mapa, y la licencia no
  comercial afectaría también al catálogo. Además, su cobertura no está verificada.
- **Solo RIPREE.** Cumple el catálogo, pero no aporta precios ni estado; el comparador y el
  planificador eléctrico necesitan tarifas reales.
- **Punto de Acceso Nacional (DGT, DATEX II).** Mismo origen regulatorio y otro formato; no
  aporta campos que REVE no tenga y añadiría un tercer adaptador.
- **Fusionar por proximidad** (por ejemplo, gasolinera y cargador cercanos como una sola
  instalación). Produce uniones ambiguas; el mapa podrá mostrar cercanía sin fundir
  identidades.
- **Disponibilidad en tiempo real.** Incompatible con la cuota y con una web estática.

## Consecuencias

- 0 €/mes: RIPREE es abierto y la clave REVE es gratuita; Actions y Cloudflare no cambian.
- El conjunto RIPREE completo pesa 20,6 MB sin comprimir (Barcelona: 3,0 MB, 259 KB con
  gzip). La interfaz necesitará un índice ligero para el mapa y cargar el detalle por
  provincia; se decidirá en la fase de interfaz con mediciones.
- Una sincronización completa de REVE puede requerir unas 900 peticiones si su volumen es
  similar al de RIPREE (estimación), así que la primera tardará varias ejecuciones. Las
  incrementales serán pocas páginas.
- Las fechas de RIPREE se publican como hora local sin zona, porque la fuente no la declara.
- La paginación de REVE es por desplazamiento y un completo puede repartirse entre varias
  ejecuciones: si REVE inserta o retira registros entretanto, alguno puede omitirse y figurar
  como baja hasta el siguiente completo. El control del 20 % evita bajas masivas, no las
  aisladas; se revisará con la primera sincronización real.
- Publicar datos de REVE obliga a mostrar a REE como fuente y la fecha de actualización, y
  mantiene FuelShift como proyecto no comercial mientras se usen.

## Activación (la realiza el propietario)

1. Aprobar esta ADR y confirmar por escrito con REE que almacenar y republicar tarifas y
   estado derivados en una web pública no comercial está cubierto por la concesión.
2. Guardar `REVE_API_KEY` como secreto de GitHub.
3. Aprobar en una PR separada el workflow y el almacenamiento persistente del estado
   (`data/state/reve/`: registro de cuota y avance), que no debe escribir en `main`.
4. Empezar con `sincronizar-reve --max-requests 5` hasta que REE confirme el rol de la clave y
   el límite efectivo; la concesión mencionaba 5 peticiones por hora y la especificación, 5 por
   URL y 1000 en total.
5. Resolver antes las limitaciones conocidas que enumera la guía (aceptación de caídas en
   recorridos de varias ejecuciones, cerrojo de `desbloquear-reve` y su recuperación, 401/403
   no recordados) en una PR aprobada aparte.
6. Verificar a mano una sola página por recurso y contrastar las dudas abiertas de
   [docs/movilidad-electrica.md](../movilidad-electrica.md#dudas-abiertas) antes de publicar.

Para desactivar: retirar `FUELSHIFT_REVE_ENABLED`. La sincronización se niega a ejecutarse y
una publicación con `--reve-state` falla sin sustituir el conjunto anterior; la ingesta RIPREE
sin `--reve-state` publica `sources.reve` como `null`.

## Revisar si

- REVE cambia su contrato, sus límites o sus condiciones, o la clave caduca (30/11/2027).
- MITECO cambia la exportación RIPREE o publica una descarga estable sin POST.
- REVE demuestra cubrir todo RIPREE con identificadores equivalentes: podría bastar una
  fuente, con una ADR nueva.
- La interfaz necesita fusionar gasolineras y cargadores en una misma instalación.
