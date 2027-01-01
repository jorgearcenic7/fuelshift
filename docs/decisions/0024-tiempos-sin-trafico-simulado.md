# 0024. Tiempos de ruta sin el tráfico simulado de Geoapify

Estado: **Aceptada**. Propuesta el 1-1-2027 a petición del propietario y aceptada con la fusión de su PR. Sustituye solo
el punto 1 («Tráfico típico») de la ADR [0016](0016-tiempos-de-ruta.md). El perfil del trazado, el
repostaje variable y los descansos no cambian.

## Contexto

La ADR 0016 pedía `traffic=approximated` para que los tiempos no fueran optimistas. Ese modo no usa la hora
ni datos de tráfico: reduce la velocidad en las vías que Geoapify considera propensas a congestionarse.
No se comparó con otro servicio antes de adoptarlo.

Medido el 1-1-2027 por la tarde (festivo), con la misma ruta en cada servicio:

| Trayecto                     | `approximated`        | `free_flow` | Google Maps |
| ---------------------------- | --------------------- | ----------- | ----------- |
| Oviedo → Rota (unos 900 km)  | 10 h 42 min (84 km/h) | 8 h 00 min  | 8 h 15 min  |
| Madrid → València (360 km)   | sin medir             | 3 h 13 min  | 3 h 36 min  |
| Móstoles → Alcalá (55-58 km) | 1 h 32 min            | sin medir   | 43 min      |

El primer valor de `approximated` es la conducción que mostró FuelShift; los demás de Geoapify salen de su
página pública de pruebas. Los puntos exactos de salida y llegada varían algo entre servicios.

## Decisión

Ruta y matriz piden `traffic=free_flow`, siempre el mismo valor. Es el que Geoapify usa por defecto y no
tiene recargo. La ficha del viaje dice que el tiempo no cuenta atascos.

## Alternativas descartadas

- **Mantener `approximated`**: se aleja mucho más de la realidad, también fuera de las ciudades.
- **Multiplicar por un factor propio**: con tres trayectos no hay base para elegirlo.
- **Tráfico en directo**: Geoapify no lo ofrece en este plan y otros proveedores exigen facturación.

## Consecuencias

- Viajes largos entre un 3 % y un 11 % más cortos que en Google Maps en las dos rutas medidas.
- En ciudad y en hora punta el tiempo será optimista.
- Los descansos recomendados se calculan con la conducción, así que también bajan.
- No cambian el contrato, los límites ni el presupuesto del Worker.

## Despliegue (propietario)

Hay que volver a desplegar el Worker de rutas con los valores de la ADR 0016. Hasta entonces la web sigue
mostrando los tiempos anteriores.
