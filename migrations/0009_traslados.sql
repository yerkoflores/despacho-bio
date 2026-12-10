-- Técnicos trasladados temporalmente a otra ciudad: la ruta parte desde el domicilio temporal
CREATE TABLE traslados (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tecnico TEXT NOT NULL,
  ciudad TEXT NOT NULL,            -- ciudad donde apoya
  direccion TEXT NOT NULL,         -- alojamiento / domicilio temporal
  comuna TEXT,
  lat REAL,
  lng REAL,
  desde TEXT NOT NULL,             -- YYYY-MM-DD
  hasta TEXT,                      -- YYYY-MM-DD (vacío = sin fecha de término)
  motivo TEXT,
  creado_por TEXT,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_tras_fechas ON traslados(ciudad, desde, hasta);
