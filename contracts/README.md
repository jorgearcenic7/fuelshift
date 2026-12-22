# Contrato de datos publicado

Fuente única del formato de los JSON que cruzan una frontera: los que genera el pipeline Python
y lee la web, y los del histórico, que se guardan en la rama `data/historico` y lee
«Estadísticas». Los esquemas usan JSON Schema 2020-12.

La [automatización RIPREE](../docs/ripree-automation.md) reutiliza estos contratos,
ya operativa para RIPREE según el estado confirmado por el propietario. REVE sigue
desactivado. El recibo operativo `/data/publication.json` enlaza por
hash los artefactos elegidos; no cambia los contratos de carburantes ni recarga.

| Esquema                                        | Archivo publicado                                                     | Productor                          | Consumidor                          |
| ---------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------- | ----------------------------------- |
| `schemas/miteco-manifest.schema.json`          | `data/miteco/manifest.json`                                           | `pipeline/` (`generation.py`)      | `src/data/miteco.ts`                |
| `schemas/miteco-province.schema.json`          | `data/miteco/provinces/NN.json`                                       | `pipeline/` (`generation.py`)      | `src/data/miteco.ts`                |
| `schemas/history-record.schema.json`           | `diario/AAAA-MM-DD.json` (rama datos)                                 | `scripts/price-history.mjs`        | `scripts/price-history.mjs`         |
| `schemas/history-national.schema.json`         | `data/historico/nacional.json`                                        | `scripts/price-history.mjs`        | `src/data/price-history.ts`         |
| `schemas/history-province.schema.json`         | `data/historico/provincias/NN.json`                                   | `scripts/price-history.mjs`        | `src/data/price-history.ts`         |
| `schemas/station-history-record.schema.json`   | `estaciones/AAAA-MM-DD.json` (rama datos)                             | `scripts/station-history.mjs`      | `scripts/station-history.mjs`       |
| `schemas/station-history-province.schema.json` | `data/historico/estaciones/NN.json`                                   | `scripts/station-history.mjs`      | `src/data/station-history.ts`       |
| `schemas/monthly-history.schema.json`          | `data/historico-miteco/sets/<generación>/<ámbito>/<combustible>.json` | `pipeline/` (`monthly_history.py`) | `src/data/monthly-history.ts`       |
| `schemas/charging-manifest.schema.json`        | `data/recarga/manifest.json`                                          | `pipeline/` (`charging/`)          | `scripts/prepare-charging-data.mjs` |
| `schemas/charging-index.schema.json`           | `data/recarga/index.json`                                             | `pipeline/` (`charging/`)          | `src/data/charging.ts`              |
| `schemas/charging-province.schema.json`        | `data/recarga/provinces/NN.json`                                      | `pipeline/` (`charging/`)          | `src/data/charging.ts`              |

Los esquemas `charging-{manifest,index,province}.v1.2.schema.json` describen los mismos
archivos con el contrato 1.2.0. Ya los aceptan los lectores (`scripts/charging-dataset.mjs`,
`src/data/charging.ts` y la vigilancia). El productor sabe generarlo
(`publicar --schema-version 1.2.0`). La CLI conserva 1.1.0 por defecto y el workflow
selecciona 1.2.0 para la [promoción controlada](../docs/ripree-automation.md#promoción-del-contrato-120-y-rollback).
Esta configuración no acredita una publicación real: se confirma con el manifiesto
y el recibo después de la ejecución autorizada.
Su salida exacta para un catálogo sintético está en
`pipeline/tests/fixtures/recarga-productor/`; no es un ejemplo del contrato, sino la
prueba de que productor y lectores coinciden byte a byte.

`examples/` contiene un documento válido por esquema. Sus datos son ficticios y lo declaran en
`source.attribution`; no proceden de MITECO. El ejemplo mensual `historico-miteco/serie.json`
es una fixture de prueba con un hueco intencionado, no una serie publicable. La base real
que sirve la web está exclusivamente en `public/data/historico-miteco/` e incluye su procedencia.
Los ejemplos de `recarga/` usan un operador sintético (`ES*FSX`) y tarifas inventadas para
probar la forma; las atribuciones reales de MITECO y REE se mantienen porque forman parte del
contrato. Manifiesto, índice y provincias de recarga comparten la misma `generation` (contrato
1.1.0, [ADR 0010](../docs/decisions/0010-mapa-energetico-unificado.md)). Cada conector lleva
`power_inconsistent` y cada grupo del índice, un quinto elemento con la misma señal.
`scripts/charging-dataset.mjs` valida los tres esquemas antes de preparar o publicar. Su `sha256` y `bytes` corresponden a la salida compacta del productor, antes del
formato de Prettier, y las pruebas solo validan la forma.

`examples/recarga-1.2/` es el ejemplo sintético del contrato 1.2.0, sin REVE. Tiene un
conector de cada caso: DC coherente, AC sin verificar, DC incoherente y DC sin tensión ni
intensidad. Cada conector lleva `power_consistency` (`consistent`, `inconsistent` o
`unverified`) junto al booleano `power_inconsistent`, que vale `true` solo con
`inconsistent`. Cada grupo del índice añade el estado como sexto elemento. A diferencia de
`recarga/`, sus `sha256`, `bytes` y `generation` corresponden a los archivos tal como están.
Véase
[docs/movilidad-electrica.md](../docs/movilidad-electrica.md).

## Cómo se comprueba

Cada lado prueba su parte contra los mismos archivos:

- `pipeline/tests/test_contract.py`: los esquemas son válidos, los ejemplos los cumplen y el
  conjunto que publica el pipeline desde el fixture también.
- `scripts/price-history.test.mjs`: el registro diario y los JSON que publica el histórico
  cumplen sus esquemas, y `validateRecord` acepta el ejemplo.
- `src/data/contract.test.ts`: los lectores de la web aceptan los ejemplos, incluidos los campos
  anulables, y el manifiesto de ejemplo coincide en bytes y SHA-256 con su provincia.

Así, si un productor añade, renombra o anula un campo sin actualizar el esquema, falla su prueba;
si se actualiza el esquema y el ejemplo pero no el lector, falla la prueba de la web.

Los esquemas describen la forma de cada archivo. Las reglas entre archivos (recuentos, hashes,
identificadores únicos, fechas crecientes) siguen comprobándose en el código de cada lado.

## Versionado

Carburantes e históricos usan `schema_version: "1.0.0"`; recarga admite `1.1.0` y `1.2.0`.
Los lectores comprueban versiones exactas. En recarga aceptan `1.1.0` y `1.2.0`
([ADR 0011](../docs/decisions/0011-planificador-electrico-unificado.md)):

- La versión del manifiesto elige los esquemas exactos de esa versión. No hay un esquema
  permisivo común.
- Se rechaza una versión desconocida, un índice o una provincia de otra versión y una
  mezcla de generaciones. En esos casos se conserva el último conjunto válido.
- En 1.2.0 el validador también recalcula el estado de cada conector con la regla del
  pipeline, en aritmética entera exacta: DC con tensión e intensidad es `inconsistent` si
  P > 1,1 × V × A / 1000.
- Una intensidad cero (`"0"`, `"0.00"`) es un dato insuficiente, no una medida: el conector
  debe ser `unverified`, nunca `inconsistent` ni `consistent`. Lo exigen el esquema 1.2.0 y
  el validador, y el índice debe repetir el estado del detalle. La tensión cero ya la
  rechaza el esquema (mínimo 1 V).
- Los datos 1.1.0 se adaptan solo en memoria: `true → inconsistent` y
  `false → unverified`, nunca `consistent`.
- Limitación preexistente de 1.1.0, que se mantiene: su esquema admite una intensidad
  cero con cualquier valor de `power_inconsistent` y el validador no recalcula ese
  booleano. Un dato legado así se acepta y se adapta como `inconsistent`. El productor
  actual no emite intensidad cero (el modelo exige `> 0`). Los ejemplos de `recarga/` no
  se modifican y no cubren ese caso; además, sus `sha256` y `bytes` se calcularon sobre la
  salida compacta, por lo que las pruebas los recompactan antes de validarlos.

Los manifiestos, índices, provincias, recibos y snapshots ya publicados no se reescriben;
se conservan sus bytes, hashes, generaciones y fechas. El productor calcula el estado con la misma
regla y con aritmética exacta, y antes de publicar lo recalcula sobre los textos que ha
escrito. La promoción a 1.2.0 la decide el propietario. El número de versión menor no
implica que un lector antiguo pueda interpretar el formato nuevo.

Al producir 1.2.0, la CLI selecciona `normalize_export(..., exact_decimals=True)`:
potencia e intensidad conservan su valor decimal desde el CSV hasta los textos
publicados, sin redondeo por el contexto Decimal. 1.1.0 conserva su normalización y
serialización heredadas. Con entradas de alta precisión, los valores y estados
pueden diferir entre versiones por ese redondeo heredado; no se convierten respaldos
ni se cambian fechas o identidades para resolverlo.

Además, el propietario aprobó el 7 de diciembre de 2026 la
[excepción semántica de D3](../docs/decisions/0011-planificador-electrico-unificado.md#d3-contrato-120-y-compatibilidad-operativa):
`power_inconsistent` utiliza la comparación matemática exacta también al producir
1.1.0. Frente al cálculo anterior con operaciones intermedias de `Decimal`, algunos
valores límite pueden cambiar el booleano, los grupos del índice y los hashes,
incluso con 28 cifras significativas o menos. La compatibilidad de lectura y la
serialización heredada se mantienen; no se afirma equivalencia semántica absoluta
ni identidad universal byte a byte entre productores. Los esquemas y los controles
de validación permanecen intactos.

- Campo opcional nuevo o valor nuevo en un enumerado que los lectores ignoran: versión menor
  (`1.1.0`).
- Renombrar, eliminar o cambiar el tipo de un campo, o hacer obligatorio uno opcional: versión
  mayor (`2.0.0`), con lectores actualizados antes de publicar.
- Aclaraciones en descripciones sin cambiar la forma: no cambian la versión.

Un cambio de versión exige concordancia entre esquema, ejemplo, productor y
consumidor antes de publicar. Para la migración de recarga 1.2.0, la ADR 0011
establece PR separadas: lectores duales antes del productor. Los esquemas y
respaldos 1.1.0 se conservan; no se convierten sus bytes, generaciones o fechas.
