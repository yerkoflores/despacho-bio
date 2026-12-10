-- Diagnóstico: columnas que trae el export WFM (solo nombres y cuántas filas vienen llenas;
-- se guarda un ejemplo solo para columnas de ubicación, duración y horario, nunca datos de contacto).
CREATE TABLE wfm_columnas (
  archivo TEXT NOT NULL,
  idx INTEGER NOT NULL,
  nombre TEXT NOT NULL,
  llenas INTEGER NOT NULL DEFAULT 0,
  ejemplo TEXT,
  ts TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (archivo, idx)
);
