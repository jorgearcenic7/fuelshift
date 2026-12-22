# 0019. Histórico de 90 días por gasolinera

Estado: **Propuesta** (22 de diciembre de 2026). El propietario pidió la gráfica de precio de
cada gasolinera con 90 días. Amplía el mecanismo del [histórico diario](../price-history.md)
(rama `data/historico`); según `AGENTS.md`, un cambio en datos persistentes necesita esta ADR
aprobada antes de implementarse. No se reescribe ninguna ADR anterior.

## Contexto

- Hoy la rama `data/historico` guarda un registro diario con **medias** nacionales y
  provinciales (`diario/AAAA-MM-DD.json`). No hay precio por estación.
- Medido con los datos del 21-12-2026: un día de precios de gasolina 95, gasóleo A y
  gasolina 98 de 11.374 estaciones ocupa **270 KB** en JSON compacto (milésimas de euro como
  enteros) y **65 KB** comprimido.
- Las reglas del proyecto excluyen una base de datos para datos publicados; D1 queda
  reservada a las sugerencias (ADR 0013).

## Decisión propuesta

1. **Registro diario por estación** en la misma rama: `estaciones/AAAA-MM-DD.json`, con
   `{ id: [p95, gasóleo A, p98] }` en milésimas de euro (`null` si no se vende). Lo crea
   `scripts/price-history.mjs` a partir de `out/data/miteco/` en el mismo paso que el
   registro de medias, con su propio esquema en `contracts/` y la misma validación.
2. **Ventana de 90 días**: al guardar, la rama conserva solo los 90 últimos días de
   `estaciones/` en su punta. El historial de Git conserva los anteriores, que nadie lee.
   Crecimiento estimado del repositorio: unos 65 KB comprimidos por día (≈ 24 MB al año).
3. **Publicación por provincia**: el despliegue publica `/data/historico/estaciones/NN.json`
   (52 archivos) con la serie de 90 días de cada estación de la provincia. La ficha solo
   descarga el de su provincia al abrirse; nunca va en el HTML.
4. **Respaldo**: igual que hoy con `diario/`, si la rama no es accesible el despliegue
   reconstruye los días que falten a partir de esos archivos publicados.
5. **Gráfica** en la ficha de la gasolinera: SVG propio con el precio diario del carburante
   elegido, mínimo y máximo de los 90 días y su fecha; sin librería de gráficos.

## Alternativas descartadas

- **Base de datos (D1, Postgres, MongoDB…)**: exigiría una API y secretos para servir datos
  que caben en archivos estáticos; las reglas del proyecto lo excluyen.
- **Un archivo de 90 días por provincia en la rama**, reescrito cada día: cada commit
  guardaría de nuevo todas las series (≈ 3 MB comprimidos al día).
- **Descargar a diario 90 días del histórico oficial de MITECO**: unas 90 descargas por
  despliegue a través de la salida UE; lento y frágil.

## Consecuencias

- Unos 52 archivos más en la exportación (≈ 3.800 en total con la ADR 0018).
- Los primeros 90 días la gráfica se irá llenando. Se puede adelantar con el workflow
  `recuperar-historico.yml`, ampliado para guardar también los precios por estación de los
  días recuperados.

## Revisar si

- El repositorio supera 1 GB o la rama tarda en clonarse en los workflows.
- MITECO cambia los identificadores de las estaciones.
