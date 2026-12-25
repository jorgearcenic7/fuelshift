# FuelShift 1.3.0

[FuelShift](https://fuelshift.pages.dev/) incorpora un panel privado de administración,
un histórico de precios por gasolinera y nuevas herramientas para comparar el coste de
repostar y viajar por España. Esta versión reúne las PR #107 a #143 desde la 1.2.0.

## Precios, mapa y recarga

- **Abiertas ahora.** El filtro interpreta el horario comunicado a MITECO en la hora
  local de cada estación, incluida Canarias. Los horarios desconocidos se indican en la
  ficha. El cálculo no contempla festivos.
- **Mis descuentos.** Puedes guardar hasta 20 descuentos por marca, en céntimos por
  litro o porcentaje. El ranking conserva el orden por precio oficial y muestra a su
  lado el importe estimado con tu descuento.
- **Histórico por gasolinera.** La ficha ofrece una gráfica de hasta 90 días con el
  mínimo, el máximo y sus fechas. La cobertura se completa a medida que se registran
  observaciones.
- **Precios locales.** Las páginas de [gasolineras](https://fuelshift.pages.dev/gasolineras/)
  organizan los precios publicados por provincia y municipio, con la estación más barata,
  la media local y un enlace al mapa.
- **Cómo llegar.** Las fichas de gasolineras y cargadores enlazan con Google Maps,
  Waze, Apple Maps y OpenStreetMap.
- **Recarga.** La ficha admite precios y condiciones de REVE por conector cuando
  la publicación contiene tarifas atribuibles y vigentes. La cobertura en producción
  queda pendiente de confirmación. El catálogo RIPREE puede actualizarse sin tarifas.
  La ocupación en tiempo real queda fuera del alcance.

## Rutas, comparador y estadísticas

- **Planificación.** Las estimaciones utilizan tráfico típico de Geoapify y el perfil
  del trayecto. El tiempo de repostaje depende del volumen y la llegada estimada
  incluye una alternativa con los descansos recomendados por la DGT.
- **Itinerario.** El resultado destaca las paradas, sus marcas y los accesos para
  confirmar la ruta y abrir el navegador. El nivel inicial del depósito se puede
  elegir con una escala visual o en litros.
- **Comparador.** «Usar las medias de hoy» aplica las medias nacionales publicadas
  de gasolina 95 E5 y gasóleo A, con su fecha. Los costes eléctricos dependen de los
  precios y consumos seleccionados.
- **Estadísticas.** «¿Lleno hoy o espero?» resume la evolución de los últimos tres
  días y el día de la semana más barato en las semanas analizadas. Es una descripción
  del histórico, sin pronóstico de precios.
- **Interfaz.** La navegación se adapta a escritorio y móvil. El mapa incorpora
  un panel flotante que ajusta el ranking al área visible. Se renovaron los controles,
  las tarjetas y la presentación de rutas, estadísticas y sugerencias.

## Administración y privacidad

- El **candado de la cabecera** abre una entrada privada. Cloudflare Access autentica
  al propietario y el Worker valida el JWT y la identidad en cada solicitud. La opción
  «Administración» aparece en el origen protegido después de verificar la sesión.
- La bandeja permite buscar, filtrar, revisar, anotar y eliminar sugerencias. La
  migración de D1 conserva los registros anteriores. El formulario público carga
  Turnstile al pulsar «Enviar».
- **Analítica** reúne tráfico y rendimiento de Cloudflare Web Analytics y recuentos
  estimados de funcionalidades de Analytics Engine. La medición requiere consentimiento
  y puede ser parcial por muestreo o por las preferencias de privacidad.
- **Sistema** muestra la versión publicada, el estado de los manifiestos y las últimas
  ejecuciones de GitHub Actions. Distingue incidentes, fuentes desconocidas y pruebas
  CORS de los servicios. Un preflight correcto acredita el acceso desde el navegador,
  sin confirmar una operación completa.
- Se incorporaron páginas de aviso legal, cookies, créditos y licencias.

## Datos, seguridad y estabilidad

- La salida europea restablece las descargas de MITECO y RIPREE desde GitHub Actions.
  El proxy limita las rutas admitidas y devuelve mensajes controlados ante fallos
  de conexión, también en la sonda pública.
- La recuperación manual del histórico diario permite incorporar días ausentes desde
  MITECO, conservando las fechas originales y las observaciones válidas existentes.
- La actualización de RIPREE se programa cada cuatro horas. La sincronización de
  tarifas puede reanudar el avance y verifica la correspondencia entre conector e
  identificador interno antes de atribuir un precio.
- El productor mensual y el publicador verifican la procedencia de los artefactos,
  su huella SHA-256 y las rutas del ZIP. La recuperación de RIPREE y del respaldo
  energético comparte la descarga verificada. Se mantiene la copia válida de Pages
  como referencia y se rechazan conflictos históricos.
- Se corrigieron los problemas de compatibilidad de Workers con las redirecciones
  y las consultas públicas entre servicios. El panel distingue permisos, límites de
  GitHub y errores de red. Las pruebas de mapa verifican el escape de enlaces y los
  nombres accesibles de los botones.

## Licencia y documentación

El código propio se distribuye con la [licencia de atribución de Jorge Arce Nicolás](../LICENSE).
Los usos comerciales y la integración en aplicaciones o servicios requieren crédito visible
según su sección 4. Los datos, marcas y componentes de terceros mantienen sus condiciones.

[Registro de cambios](../CHANGELOG.md) · [Guía del panel](admin.md) · [Operación y recuperación](deployment-cloudflare.md) · [Comparación con v1.2.0](https://github.com/jorgearcenic7/fuelshift/compare/v1.2.0...v1.3.0)
