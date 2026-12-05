# Contrato de datos publicado

Fuente única del formato de los JSON que cruzan una frontera: los que genera el pipeline Python
y lee la web, y los del histórico, que se guardan en la rama `data/historico` y lee
«Estadísticas». Los esquemas usan JSON Schema 2020-12.

La [automatización RIPREE](../docs/ripree-automation.md) reutiliza estos contratos,
ya operativa para RIPREE según el estado confirmado por el propietario. REVE sigue
desactivado. El recibo operativo `/data/publication.json` enlaza por
hash los artefactos elegidos; no cambia los contratos de carburantes ni recarga.

| Esquema                                 | Archivo publicado                                                     | Productor                          | Consumidor                          |
| --------------------------------------- | --------------------------------------------------------------------- | ---------------------------------- | ----------------------------------- |
| `schemas/miteco-manifest.schema.json`   | `data/miteco/manifest.json`                                           | `pipeline/` (`generation.py`)      | `src/data/miteco.ts`                |
| `schemas/miteco-province.schema.json`   | `data/miteco/provinces/NN.json`                                       | `pipeline/` (`generation.py`)      | `src/data/miteco.ts`                |
| `schemas/history-record.schema.json`    | `diario/AAAA-MM-DD.json` (rama datos)                                 | `scripts/price-history.mjs`        | `scripts/price-history.mjs`         |
| `schemas/history-national.schema.json`  | `data/historico/nacional.json`                                        | `scripts/price-history.mjs`        | `src/data/price-history.ts`         |
| `schemas/history-province.schema.json`  | `data/historico/provincias/NN.json`                                   | `scripts/price-history.mjs`        | `src/data/price-history.ts`         |
| `schemas/monthly-history.schema.json`   | `data/historico-miteco/sets/<generación>/<ámbito>/<combustible>.json` | `pipeline/` (`monthly_history.py`) | `src/data/monthly-history.ts`       |
| `schemas/charging-manifest.schema.json` | `data/recarga/manifest.json`                                          | `pipeline/` (`charging/`)          | `scripts/prepare-charging-data.mjs` |
| `schemas/charging-index.schema.json`    | `data/recarga/index.json`                                             | `pipeline/` (`charging/`)          | `src/data/charging.ts`              |
| `schemas/charging-province.schema.json` | `data/recarga/provinces/NN.json`                                      | `pipeline/` (`charging/`)          | `src/data/charging.ts`              |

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

Carburantes e históricos usan `schema_version: "1.0.0"`; recarga usa `1.1.0`.
Los lectores actuales comprueban versiones exactas. El contrato de recarga 1.2.0
está aprobado para diseño en la [ADR 0011](../docs/decisions/0011-planificador-electrico-unificado.md),
pero todavía no se implementa ni se publica. Su [migración por PR](../docs/planificador-electrico-plan.md)
prepara primero todos los lectores, validadores, respaldos y vigilancia; después
promueve el productor. El número de versión menor no implica que un lector
antiguo pueda interpretar el formato nuevo.

- Campo opcional nuevo o valor nuevo en un enumerado que los lectores ignoran: versión menor
  (`1.1.0`).
- Renombrar, eliminar o cambiar el tipo de un campo, o hacer obligatorio uno opcional: versión
  mayor (`2.0.0`), con lectores actualizados antes de publicar.
- Aclaraciones en descripciones sin cambiar la forma: no cambian la versión.

Un cambio de versión exige concordancia entre esquema, ejemplo, productor y
consumidor antes de publicar. Para la migración de recarga 1.2.0, la ADR 0011
establece PR separadas: lectores duales antes del productor. Los esquemas y
respaldos 1.1.0 se conservan; no se convierten sus bytes, generaciones o fechas.
