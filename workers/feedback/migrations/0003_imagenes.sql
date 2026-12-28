-- Imágenes de las sugerencias (ADR 0023): JPEG en base64, una fila por imagen.
-- Aditiva: el Worker y el panel anteriores siguen funcionando con ella aplicada.
CREATE TABLE IF NOT EXISTS suggestion_images (
  suggestion_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 1),
  created_at INTEGER NOT NULL,
  jpeg TEXT NOT NULL CHECK (length(jpeg) <= 333336),
  PRIMARY KEY (suggestion_id, position)
);
CREATE INDEX IF NOT EXISTS suggestion_images_created ON suggestion_images (created_at);
