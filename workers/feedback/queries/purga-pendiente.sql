-- Solo lectura. Se concede la hora adicional del cron prevista en la ADR 0013.
-- Cero filas vencidas no acredita una ejecución: revisar también Cron Events.
WITH clock(now) AS (SELECT CAST(strftime('%s', 'now') AS INTEGER) * 1000)
SELECT
  (SELECT COUNT(*) FROM suggestions) AS sugerencias_conservadas,
  (SELECT COUNT(*) FROM suggestions
   WHERE created_at < (SELECT now FROM clock) - 31539600000) AS sugerencias_fuera_de_plazo,
  (SELECT COUNT(*) FROM suggestions
   WHERE email IS NOT NULL AND created_at < (SELECT now FROM clock) - 15555600000) AS correos_fuera_de_plazo,
  (SELECT COUNT(*) FROM submission_log
   WHERE created_at < (SELECT now FROM clock) - 90000000) AS reservas_fuera_de_plazo;
