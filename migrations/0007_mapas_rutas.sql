-- Ubicación y duración de cada orden (desde el export WFM) y domicilios de técnicos para proponer rutas
ALTER TABLE ordenes ADD COLUMN lat REAL;
ALTER TABLE ordenes ADD COLUMN lng REAL;
ALTER TABLE ordenes ADD COLUMN duracion_min INTEGER;

CREATE TABLE tecnicos (
  nombre TEXT PRIMARY KEY,
  recurso_id TEXT,                   -- ID Recurso en WFM
  ciudad TEXT,                       -- id de ciudad (ARICA, IQUIQUE, ..., RM)
  direccion TEXT,
  comuna TEXT,
  lat REAL,
  lng REAL,
  solo_reparaciones INTEGER NOT NULL DEFAULT 0,
  activo INTEGER NOT NULL DEFAULT 1,
  actualizado TEXT NOT NULL DEFAULT (datetime('now'))
);
