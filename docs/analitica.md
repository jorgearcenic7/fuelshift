# Analítica privada: preparación y activación

La [ADR 0014](decisions/0014-analitica-privada.md) está aceptada parcialmente.
El fichero versionado del colector declara `ANALYTICS_ENABLED=true`. La analítica
del frontend depende de las variables del build de Pages y de la elección de cada
visitante. La configuración privada y la recepción efectiva requieren comprobarse
en la cuenta.

El [panel privado](admin.md) consulta el dataset RUM por sitio y hostname, y lee
`fuelshift_events` con el catálogo de `src/domain/analytics.ts`. Presenta vistas,
visitas y percentiles RUM con el muestreo de Cloudflare. La visita de Web Analytics
es una página iniciada desde fuera del hostname según el referente. Analytics
Engine estima recuentos con `_sample_interval * double1`. Los periodos son de
24 horas, 7 y 30 días. Los datos pueden ser parciales por consentimiento,
DNT/GPC, retención, muestreo o por disponibilidad de cada consulta.

**Medición por defecto ([ADR 0021](decisions/0021-medicion-agregada.md)).** No hay aviso. El
colector propio cuenta salvo rechazo, DNT o GPC. Web Analytics solo se carga tras pulsar
«Aceptar» en `/privacidad`. Comprobarlo en producción: sin elegir, peticiones al colector y
ninguna a `static.cloudflareinsights.com`; tras aceptar, ambas; tras rechazar, ninguna, tampoco
desde otras pestañas abiertas. El panel mostrará muchas menos visitas en Web Analytics que en el
colector: no son cifras comparables.

**Orden de despliegue al ampliar el catálogo:** panel, colector y, por último, la web. Un colector
antiguo rechaza el lote entero si trae un evento que no conoce, y un panel antiguo no puede leerlo.

## Cloudflare Web Analytics

Tras autorización del propietario, crear un sitio para el hostname real desde
Web Analytics y elegir instalación manual. No activar la inyección automática de
Pages: produciría una segunda medición y eludiría los flags del build.

Configurar solo al aprobar la activación. En producción, son **variables del
repositorio GitHub** (Settings > Secrets and variables > Actions > Variables),
transferidas al paso de build de `deploy-cloudflare.yml`. Ponerlas únicamente en
Pages no afecta al Direct Upload de este proyecto:

```text
NEXT_PUBLIC_WEB_ANALYTICS_ENABLED=true
NEXT_PUBLIC_WEB_ANALYTICS_TOKEN=<token público del sitio, 32 caracteres hexadecimales>
```

El token del beacon es público, no una API key. El dashboard permanece privado;
no compartir acceso ni exportaciones con datos ajenos a la finalidad. No se puede
obtener un número fiable de personas únicas sin identificarlas: usar «visitas».
En España, comprobar expresamente si está excluido el tráfico EEE/GB/CH antes de
interpretar ausencia de datos como ausencia de uso.

## Eventos del producto

1. Revisar `workers/analytics/wrangler.toml`: mantener Free y origen permitido
   exacto, sin comodines. No cambiar el Worker de rutas ni sus bindings.
2. Solo tras aprobación, habilitar el binding `ANALYTICS` al dataset
   `fuelshift_events` y desplegar el colector. El dataset se crea al primer evento:
   no enviar un evento de prueba sin autorización para crear ese recurso.
3. Configurar el Worker con `ANALYTICS_ENABLED=true` y el build:

   ```text
   NEXT_PUBLIC_ANALYTICS_ENABLED=true
   NEXT_PUBLIC_ANALYTICS_URL=https://<origen-exacto-del-colector>
   ```

4. `npm run build` aplica automáticamente `postbuild` a `out/_headers`: solo añade
   los orígenes habilitados. `public/_headers` conserva la CSP base. El mismo build
   incluye el texto de privacidad correspondiente. Revisar ambos antes de publicar.
5. Si se autoriza una prueba real, hacer una acción y consultar el dataset privado
   con `workers/analytics/queries.sql`; un HTTP 204 solo confirma aceptación local,
   no persistencia del dato. Aceptar el retraso y muestreo de Analytics Engine.
6. Usar únicamente `Account Analytics Read` para consultas API, en un entorno
   privado. No añadir el token a variables `NEXT_PUBLIC_*`, logs o archivos.

La web no envía etiquetas fuera del catálogo ni reintenta. Máximo 60 eventos por
carga y dos segundos para repetir el mismo. Los eventos se agrupan en lotes que
salen al ocultar la página, a los 15 s o con 30 combinaciones; un lote que no llega
se pierde sin reintento. Son métricas de uso observado; ni
personas únicas ni acciones exhaustivas. Comparador cuenta ediciones observadas,
no simulaciones financieras independientes. Un plan calculado no es un viaje.

## Vigilancia y desactivación

Reutilizar [la vigilancia existente](monitoring.md). El preflight del colector
solo acredita disponibilidad/CORS, no escritura o consultas de Analytics Engine.
Revisar las cuotas compartidas de cuenta, las escrituras y las consultas del
dataset en Cloudflare; los límites de cliente no frenan clientes hostiles.

Desactivar primero el Worker (`ANALYTICS_ENABLED=false`) ante abuso o proximidad a
cuota. Si la avalancha continúa, poner `workers_dev = false` en
`workers/analytics/wrangler.toml` y redesplegar: según la documentación de
Cloudflare desactiva esa ruta (no las URL de versión o vista previa), aunque no
aclara si las peticiones posteriores dejan de contar. Desactivarla solo en el panel
no basta: el siguiente despliegue la reactivaría. Retirar también el flag del build y volver a publicar solo con autorización;
para CWA, retirar su flag y la configuración manual. Las páginas ya abiertas pueden
conservar su script hasta recargar. Los datos existentes caducan según el proveedor;
no afirmar que apagar el servicio elimina retroactivamente la información.

No activar logs detallados, Logpush ni complementos facturables para investigar.
No recopilar URLs completas, direcciones ni contenido del formulario.
