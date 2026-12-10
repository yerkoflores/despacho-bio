-- Datos extra del export WFM: ID de recurso (técnico) y Observaciones (columna BT, para validar el estado)
ALTER TABLE ordenes ADD COLUMN recurso_id TEXT;
ALTER TABLE ordenes ADD COLUMN obs_wfm TEXT;
