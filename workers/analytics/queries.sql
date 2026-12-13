-- Consultas privadas. Cada punto agrupa double1 eventos iguales de un lote;
-- _sample_interval corrige el muestreo: eventos estimados, no personas.

SELECT blob1 AS evento, blob2 AS pagina, blob3 AS detalle,
       SUM(_sample_interval * double1) AS eventos_estimados
FROM fuelshift_events
WHERE timestamp >= NOW() - INTERVAL '7' DAY
GROUP BY blob1, blob2, blob3
ORDER BY eventos_estimados DESC
LIMIT 100;

-- Visualizaciones comunicadas; no equivale a visitantes ni sesiones.
SELECT blob2 AS pagina, SUM(_sample_interval * double1) AS vistas_estimadas
FROM fuelshift_events
WHERE timestamp >= NOW() - INTERVAL '7' DAY AND blob1 = 'page_view'
GROUP BY blob2
ORDER BY vistas_estimadas DESC;

-- Clases de errores funcionales sin mensajes, trazas ni datos del usuario.
SELECT blob2 AS pagina, blob3 AS clase, SUM(_sample_interval * double1) AS errores_estimados
FROM fuelshift_events
WHERE timestamp >= NOW() - INTERVAL '7' DAY AND blob1 = 'functional_error'
GROUP BY blob2, blob3
ORDER BY errores_estimados DESC;

-- Etapas agregadas del formulario, sin enlazar personas ni conversiones individuales.
SELECT blob3 AS etapa, SUM(_sample_interval * double1) AS eventos_estimados
FROM fuelshift_events
WHERE timestamp >= NOW() - INTERVAL '7' DAY AND blob1 = 'feedback_used'
GROUP BY blob3
ORDER BY eventos_estimados DESC;
