-- Respaldo de confirmaciones: imagen de la conversación (WhatsApp) o audio (llamada)
CREATE TABLE adjuntos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  id_ofsc TEXT NOT NULL,
  tipo TEXT NOT NULL,              -- IMAGEN | AUDIO
  nombre TEXT, mime TEXT, bytes INTEGER,
  almacen TEXT NOT NULL DEFAULT 'D1',  -- D1 (partes en adjuntos_partes) o R2 (clave)
  clave TEXT,
  usuario TEXT,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_adj_orden ON adjuntos(id_ofsc);
CREATE TABLE adjuntos_partes (adjunto_id INTEGER NOT NULL, n INTEGER NOT NULL, datos TEXT NOT NULL, PRIMARY KEY (adjunto_id, n));
