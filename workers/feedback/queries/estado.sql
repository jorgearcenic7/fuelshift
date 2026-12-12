-- Consulta privada del propietario: solo agregados, sin mensajes, correos ni redes.
-- Cuenta reservas, no visitas; el límite del servicio usa una ventana móvil de 24 h.
WITH clock(now) AS (SELECT CAST(strftime('%s', 'now') AS INTEGER) * 1000)
SELECT
  datetime((SELECT now FROM clock) / 1000, 'unixepoch') AS comprobado_utc,
  COUNT(*) AS sugerencias_conservadas,
  COALESCE(SUM(status = 'nueva'), 0) AS nuevas,
  COALESCE(SUM(status = 'revisada'), 0) AS revisadas,
  (SELECT COUNT(*) FROM submission_log
   WHERE created_at > (SELECT now FROM clock) - 86400000) AS reservas_ultimas_24h
FROM suggestions;
