-- Orden gestionada: sale de la vista del despachador hasta que un supervisor/admin la devuelva
ALTER TABLE ordenes ADD COLUMN gestionada INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ordenes ADD COLUMN gestion_ts TEXT;
ALTER TABLE ordenes ADD COLUMN gestion_por TEXT;
UPDATE ordenes SET gestionada = 1, gestion_ts = actualizado WHERE estado_coord <> 'PENDIENTE';

-- El historial registra también las devoluciones (accion = DEVUELTA)
ALTER TABLE cambios_estado ADD COLUMN accion TEXT NOT NULL DEFAULT 'CAMBIO_ESTADO';
