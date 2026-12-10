-- Fecha a la que se adelanta una actividad (estado ADELANTA)
ALTER TABLE ordenes ADD COLUMN fecha_adelanto TEXT;
ALTER TABLE cambios_estado ADD COLUMN fecha_adelanto TEXT;
