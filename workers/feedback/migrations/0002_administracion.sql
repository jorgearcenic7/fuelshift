-- Wrangler/D1 aplica cada migración como una unidad y revierte si falla.
-- La recepción y el cron siguen usando las mismas columnas y la fecha original.
CREATE TABLE suggestions_admin_migration (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('idea', 'data-error', 'other')),
  message TEXT NOT NULL,
  email TEXT,
  context TEXT,
  status TEXT NOT NULL DEFAULT 'nueva' CHECK (status IN ('nueva', 'en_revision', 'corregida', 'denegada')),
  updated_at INTEGER,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  draft TEXT NOT NULL DEFAULT '' CHECK (length(draft) <= 2000),
  reason TEXT NOT NULL DEFAULT '' CHECK (length(reason) <= 500),
  CHECK ((status = 'denegada' AND length(trim(reason)) > 0) OR (status <> 'denegada' AND reason = ''))
);
INSERT INTO suggestions_admin_migration (id, created_at, category, message, email, context, status)
SELECT id, created_at, category, message, email, context,
       CASE status WHEN 'revisada' THEN 'en_revision' ELSE status END
FROM suggestions;
DROP TABLE suggestions;
ALTER TABLE suggestions_admin_migration RENAME TO suggestions;
CREATE INDEX suggestions_created ON suggestions (created_at);
CREATE INDEX suggestions_status_created ON suggestions (status, created_at);
