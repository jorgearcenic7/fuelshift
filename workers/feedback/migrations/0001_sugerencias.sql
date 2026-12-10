-- Esquema inicial del Worker de sugerencias (ADR 0013).
-- Aplicar en remoto solo con autorización expresa del propietario:
--   npx wrangler d1 migrations apply fuelshift-sugerencias --remote

-- Sugerencias recibidas. Sin IP ni identificador del visitante.
CREATE TABLE IF NOT EXISTS suggestions (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('idea', 'data-error', 'other')),
  message TEXT NOT NULL,
  -- Opcional; se borra antes que el mensaje (FEEDBACK_POLICY).
  email TEXT,
  -- JSON con vista, filtros por nombre e instalación; nunca ubicaciones.
  context TEXT,
  status TEXT NOT NULL DEFAULT 'nueva' CHECK (status IN ('nueva', 'revisada'))
);
CREATE INDEX IF NOT EXISTS suggestions_created ON suggestions (created_at);

-- Límite de envíos: hash seudónimo de la red de origen; se purga a las 24 h.
-- `id` es aleatorio e independiente del de la sugerencia: identifica la reserva
-- para liberarla si el envío no llega a guardarse.
CREATE TABLE IF NOT EXISTS submission_log (
  id TEXT PRIMARY KEY NOT NULL,
  visitor TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS submission_log_visitor ON submission_log (visitor, created_at);
CREATE INDEX IF NOT EXISTS submission_log_created ON submission_log (created_at);
