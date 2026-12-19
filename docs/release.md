# Publicación de versiones

FuelShift usa [Versionado Semántico](https://semver.org/lang/es/) y registra cambios
en el [CHANGELOG](../CHANGELOG.md). Versión del código, versión del contrato y fecha
de los datos son independientes. Una etiqueta o un GitHub Release no despliega la web:
la publicación corresponde al [workflow de Pages](deployment-cloudflare.md).

**Todas las operaciones Git, PR, etiquetas y publicaciones las ejecuta el propietario**,
con revisión previa y autorización expresa, conforme a [AGENTS.md](../AGENTS.md).
Esta guía no concede permisos a agentes ni modifica automatizaciones autorizadas.

## Qué cambia cada número

| Cambio de aplicación                                            | Versión |
| --------------------------------------------------------------- | ------- |
| Corrección compatible de comportamiento, textos o accesibilidad | Parche  |
| Funcionalidad nueva compatible                                  | Menor   |
| Ruptura de compatibilidad pública                               | Mayor   |

El versionado de datos se rige por [contratos](../contracts/README.md), no por la
versión de aplicación. Cambiar un esquema exige revisar productores y consumidores.

## Preparar una versión

Después de integrar el alcance, preparar una PR `chore(release): …` con versiones
coherentes en `package.json`, `package-lock.json` y `pyproject.toml` y la sección
fechada del CHANGELOG.
Preparar notas de la versión elegida; no reutilizar comandos ni notas de 1.0.0 para
otra versión. Revisar diff y CI obligatoria antes de fusionar mediante squash.

Estado documental de los requisitos que se registraron para 1.2.0:

- Identidad y contacto de `CONTROLLER` ya están cumplimentados en
  `src/app/privacidad/page.tsx`; esto no acredita su publicación.
- Sigue requiriendo confirmación humana la base jurídica propuesta en privacidad.
- Conservar fuera del repositorio el correo original de Geoapify del 27/11/2026,
  según la [ADR 0007](decisions/0007-intermediario-de-rutas.md).
- Verificar Pages Free, Workers Logs desactivados y la garantía de Geoapify
  `confirmada-por-escrito`. Para Web Analytics, comprobar instalación manual sin
  inyección automática de Pages, carga solo tras aceptar y retirada efectiva,
  conforme a [la ADR 0014](decisions/0014-analitica-privada.md). No se ha comprobado
  aquí el estado de esos paneles ni se presupone pendiente un despliegue ya realizado.

No convertir una comprobación pendiente en realizada por existir código o documentación.

## Publicar una versión

1. El propietario fusiona la PR de versión con **Squash and merge** y anota el commit.
2. Para publicar código sin cambios de datos, ejecuta **Actions > Actualización MITECO
   en Cloudflare Pages > Run workflow**, rama `main`, con `force_deploy` activado.
   No hay una opción de omitir el manifiesto: debe existir una referencia válida.
3. Verifica la publicación y su recibo. Si falla, aplica la recuperación pertinente.
4. Crea la etiqueta anotada `vX.Y.Z` sobre el commit comprobado y el GitHub Release,
   usando las notas de **esa versión**. No etiquetar otro commit por estar en `main`.

Para un sitio nuevo se necesita un conjunto inicial completo validado; no eludir
las protecciones del publicador existente para hacer bootstrap.

## Verificación posterior al despliegue

- Contrastar commit, `/data/publication.json`, hashes, generaciones y manifiestos,
  conservando las fechas originales y la última versión válida de cada fuente.
- Comprobar mapa, filtros, fichas, comparador, estadísticas, históricos y privacidad.
  Revisar Rutas y recarga únicamente según el alcance publicado y sus estados reales.
- Revisar errores de consola, CSP, página 404, `/sitemap.xml`, `/robots.txt`, iconos
  y metadatos absolutos de redes sociales. Si Cloudflare sirve robots gestionados,
  revisar su opción en el panel antes de dar la entrega por terminada.
- Comprobar cabeceras de [seguridad](security-headers.md) y `noindex` de los datos.
- Las comprobaciones que consuman rutas reales requieren autorización específica;
  los E2E de desarrollo usan [Worker simulado](desarrollo-local.md#e2e-con-worker-simulado).
  Verificar atribución de Geoapify/OpenStreetMap y presupuesto sin gastar cuota por defecto.
- Contrastar vigilancia y respaldo posterior con [automatización RIPREE](ripree-automation.md).
  Un fallo del respaldo posterior no demuestra que haya fallado el despliegue.

Registrar resultados ejecutados y límites, sin confundir comprobaciones locales con
producción. Las evidencias de 1.0.0 están en sus [notas](release-notes-v1.0.0.md);
las de [1.1.0](release-notes-v1.1.0.md) y [1.2.0](release-notes-v1.2.0.md) conservan su
propio alcance.

## Vuelta atrás

- Despliegue defectuoso: el propietario restaura el último correcto desde **Cloudflare >
  Workers & Pages > Deployments > Rollback to this deployment**. Después prepara una
  reversión del cambio causante mediante rama y PR, sin escribir directamente en `main`.
  Referencia: [rollback de Pages](https://developers.cloudflare.com/pages/configuration/rollbacks/).
- Cabeceras defectuosas: restaurar el despliegue anterior y corregir `public/_headers`
  mediante PR antes de publicar de nuevo. Las cabeceras viajan con la exportación.
- Datos o contratos: seguir [protección y recuperación](deployment-cloudflare.md#protección-de-los-datos-publicados)
  y [rollback de recarga](ripree-automation.md#rollback), manteniendo lectores compatibles.
- Release o etiqueta erróneos: el propietario retira los incorrectos y publica una
  versión nueva corregida. No reutilizar etiquetas publicadas.
