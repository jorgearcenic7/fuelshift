FuelShift 1.0.0 es la primera versión pública estable: una web gratuita para consultar los
precios oficiales de los carburantes en España.

**Web:** https://fuelshift.pages.dev

## Qué incluye

- **Mapa de gasolineras** con los precios que las estaciones comunican al Ministerio (MITECO):
  búsqueda, filtros por combustible, marca y precio, orden por precio o distancia, ranking de las
  más baratas, mapa de calor y ficha de cada estación con horario y cómo llegar.
- **Comparador** del gasto energético de un coche de gasolina, diésel o eléctrico. Calcula solo
  el coste de la energía, no el coste total de propiedad.
- **Estadísticas** nacionales y por provincia, con histórico diario real desde el 19 de octubre
  de 2026.
- Diseño adaptado a móvil, navegable con teclado y revisado con axe-core.
- Vigilancia horaria de la web publicada con alertas automáticas.

## Datos

- Fuente: servicio REST oficial de MITECO, con licencia CC BY 4.0. Las estadísticas las calcula
  FuelShift y no son oficiales.
- La comprobación se programa cada 4 horas; por los retrasos de GitHub Actions, en la práctica los
  datos se renuevan cada 6 h de mediana (máximo observado: 11,6 h).
- Precios en euros por litro o por kilogramo según cada producto, conforme a los anexos vigentes
  de la Orden ITC/2308/2007 (Resolución de 5 de diciembre de 2025).
- MITECO publica una fecha global para todo el conjunto, no una por estación o precio.

## Limitaciones conocidas

- El mapa base usa la instancia pública de OpenFreeMap, sin garantía de disponibilidad.
- Si la ingesta falla, la web sigue mostrando el último conjunto válido y avisa cuando los datos
  tienen más de 48 horas.

La versión del código (1.0.0) no indica la fecha de los datos: cada página muestra cuándo se
descargaron. Cambios completos en [CHANGELOG.md](https://github.com/jorgearcenic7/fuelshift/blob/main/CHANGELOG.md).

## Registro de publicación del 15/11/2026

FuelShift 1.0.0 se publicó el 15 de noviembre de 2026. Etiqueta anotada `v1.0.0` sobre
`58a5b02` (PR #32), [GitHub Release](https://github.com/jorgearcenic7/fuelshift/releases/tag/v1.0.0)
y despliegue de ese mismo commit en Cloudflare Pages. Evidencias del 15 de noviembre de 2026:

- [x] Fusionadas las PR de preparación (#25–#28), la de cierre (#31) y la de versión (#32).
- [x] CI en verde en `main` para `58a5b02`: `repo-hygiene`, `frontend` y `python`.
- [x] Despliegue manual con `force_deploy` de `58a5b02`: correcto. La última ejecución programada
      anterior también fue correcta y los datos publicados tienen menos de 48 horas.
- [x] Histórico: `/data/historico/nacional.json` responde, con 28 días seguidos hasta el 15 de
      noviembre.
- [x] `npm run test:browser` contra producción (`58a5b02`): correcto en escritorio y móvil.
- [x] Vigilancia: el simulacro con `simular_fallo` abrió la incidencia #34 y la ejecución normal
      siguiente la cerró sola ([monitoring.md](monitoring.md)).
- [ ] Notificación de la incidencia de alerta recibida por el propietario (correo o campana de
      GitHub): solo puede confirmarla el propietario.
- [x] `CHANGELOG.md` revisado: cada entrada corresponde a una PR fusionada.

La comprobación posterior incluyó recursos, cabeceras, 404, sitemap y metadatos de
redes sociales sobre ese commit. La vista previa en un validador externo de Open
Graph no se probó. Este registro conserva resultados históricos, no verificaciones
actuales.
