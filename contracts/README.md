# Contrato de datos publicado

Fuente única del formato de los JSON que cruzan una frontera: los que genera el pipeline Python
y lee la web, y los del histórico, que se guardan en la rama `data/historico` y lee
«Estadísticas». Los esquemas usan JSON Schema 2020-12.

La [automatización RIPREE](../docs/ripree-automation.md) reutiliza estos contratos,
sin activarse por defecto. El recibo operativo `/data/publication.json` enlaza por
hash los artefactos elegidos; no cambia los contratos de carburantes ni recarga.

| Esquema                                 | Archivo publicado                                                     | Productor                          | Consumidor                          |
| --------------------------------------- | --------------------------------------------------------------------- | ---------------------------------- | ----------------------------------- |
| `schemas/miteco-manifest.schema.json`   | `data/miteco/manifest.json`                                           | `pipeline/` (`generation.py`)      | `src/data/miteco.ts`                |
| `schemas/miteco-province.schema.json`   | `data/miteco/provinces/NN.json`                                       | `pipeline/` (`generation.py`)      | `src/data/miteco.ts`                |
| `schemas/history-record.schema.json`    | `diario/AAAA-MM-DD.json` (rama datos)                                 | `scripts/price-history.mjs`        | `scripts/price-history.mjs`         |
| `schemas/history-national.schema.json`  | `data/historico/nacional.json`                                        | `scripts/price-history.mjs`        | `src/data/price-history.ts`         |
| `schemas/history-province.schema.json`  | `data/historico/provincias/NN.json`                                   | `scripts/price-history.mjs`        | `src/data/price-history.ts`         |
| `schemas/monthly-history.schema.json`   | `data/historico-miteco/sets/<generación>/<ámbito>/<combustible>.json` | `pipeline/` (`monthly_history.py`) | `src/data/monthly-history.ts`       |
| `schemas/charging-manifest.schema.json` | `data/recarga/manifest.json` (preparación local; sin publicar)        | `pipeline/` (`charging/`)          | `scripts/prepare-charging-data.mjs` |
| `schemas/charging-index.schema.json`    | `data/recarga/index.json` (preparación local; sin publicar)           | `pipeline/` (`charging/`)          | `src/data/charging.ts`              |
| `schemas/charging-province.schema.json` | `data/recarga/provinces/NN.json` (preparación local; sin publicar)    | `pipeline/` (`charging/`)          | `src/data/charging.ts`              |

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
formato de Prettier, y las pruebas solo validan la forma. Véase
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

Todos los archivos declaran `schema_version: "1.0.0"`. Los lectores actuales exigen
exactamente esa versión.

- Campo opcional nuevo o valor nuevo en un enumerado que los lectores ignoran: versión menor
  (`1.1.0`).
- Renombrar, eliminar o cambiar el tipo de un campo, o hacer obligatorio uno opcional: versión
  mayor (`2.0.0`), con lectores actualizados antes de publicar.
- Aclaraciones en descripciones sin cambiar la forma: no cambian la versión.

Un cambio de versión modifica a la vez el esquema, su ejemplo, el productor y el consumidor, en
la misma pull request.
