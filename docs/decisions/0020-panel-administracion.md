# 0020. Panel privado de administración

**Estado** Propuesta para revisión del propietario. El desarrollo local está autorizado. La activación en la cuenta requiere verificación manual.

## Contexto

El propietario necesita tramitar las sugerencias y consultar evidencias de uso y publicación sin dar acceso al sitio público, su pipeline ni sus credenciales. Las ADR 0013–0015 limitan D1 a sugerencias y los eventos a un catálogo cerrado.

## Modelo de amenazas previo a la implementación

| Activo o frontera                  | Riesgo                                                                                        | Control y evidencia prevista                                                                                                                                                                                                       |
| ---------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTML, JS, API y hosts alternativos | Divulgación de la bandeja o su interfaz                                                       | Aplicación Access exclusiva del propietario. Worker primero en todas las rutas, host exacto y aserción verificada antes de acceder a assets, D1 o caché. Pruebas sobre página, recurso, rutas desconocidas, identidad y caducidad. |
| Identidad y sesión                 | Confiar en cabeceras de correo, usar otra aplicación o identidad de servicio                  | JWKS de un emisor fijo de Access, RS256, audiencia, tipo de token, sujeto, correo exacto y expiración. Access gestiona el inicio y cierre de sesión.                                                                               |
| Navegador y mutaciones             | Peticiones cruzadas, repetición o edición simultánea                                          | Origen exacto, JSON, cabecera propia, revisión optimista atómica y confirmación de borrado por identificador.                                                                                                                      |
| Buzón                              | Inyección, contenido activo, exposición de contactos o alteración de la conservación          | Sentencias preparadas, filtros y orden cerrados, cuerpo y campos limitados, texto escapado por React. Correo y contexto a petición. Sin búsqueda en la URL, sin logs, caché personal ni extensión de los plazos desde una edición. |
| Métricas y proveedores             | Consultas arbitrarias, contaminación entre sitios, filtración de tokens, agotamiento de cuota | Variables del servidor, endpoints fijos, permisos de lectura, ventanas y límites cerrados, caché breve de agregados y errores saneados. Ningún evento nuevo.                                                                       |
| Publicación y servicios            | Confundir una respuesta HTTP con una ingesta sana o una ausencia con cero                     | Contrastar recibo y manifiestos. Distinguir frescura, ejecución e información desconocida. Pruebas de fallos independientes.                                                                                                       |
| Evidencias y despliegue            | Capturar información privada o modificar servicios públicos durante una prueba                | Base sintética local, identidades efímeras y proveedores simulados. Sin secretos, muestras reales, migraciones remotas ni workflows de despliegue del panel.                                                                       |

## Decisión

Un Worker independiente `fuelshift-admin` sirve el cliente React y su API bajo el mismo origen. Static Assets se invoca tras la autorización. También se restringe el hostname y se desactivan las URL de versión. Las rutas públicas de FuelShift siguen teniendo su propio control de acceso.

Con Static Assets, el router interno no propaga `ctx.access`. Se verifica la aserción en el servidor con `jose` y el juego de claves público rotatorio del equipo. [Cloudflare Access para Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) y [validación de JWT](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/).

Se amplía el esquema de sugerencias dentro de la misma D1. La analítica se lee mediante GraphQL RUM y la SQL API de Analytics Engine. El recibo público y los manifiestos proporcionan evidencias independientes de las ejecuciones de GitHub.

## Alternativas descartadas

Un panel dentro de la exportación pública compartiría su origen y su distribución de activos. Un segundo almacén de sugerencias duplicaría el ciclo de purga. Un login propio obligaría a custodiar credenciales y sesiones.

## Consecuencias

Access y Workers Free comparten límites de cuenta con otros usos. El panel funciona bajo demanda, sin cron. Cada lectura externa tiene límite y los fallos se presentan por fuente. La migración y el despliegue se preparan en local. El procedimiento operativo y sus comprobaciones se recogen en [el manual del panel](../admin.md).

## Revisar si

Cambia el responsable, se necesitan más roles, un proveedor cambia los permisos, se modifican los plazos de conservación o la cuenta deja de cumplir las condiciones gratuitas.
