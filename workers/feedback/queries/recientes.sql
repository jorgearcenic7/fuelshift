-- Recepción privada, acotada a 50 mensajes. Correo y contexto se consultan por id
-- solo cuando sean necesarios; no exportar la bandeja al repositorio ni a Actions.
SELECT id, datetime(created_at / 1000, 'unixepoch') AS fecha_utc,
       category, message, status
FROM suggestions
ORDER BY created_at DESC
LIMIT 50;
