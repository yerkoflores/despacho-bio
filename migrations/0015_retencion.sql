-- Retención de datos personales (decidido 11-12-2026): a los 120 días de la fecha de agenda se borran los datos del cliente
ALTER TABLE ordenes ADD COLUMN anonimizada INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS ix_ord_anon ON ordenes(anonimizada, fecha_agenda);
CREATE INDEX IF NOT EXISTS ix_aud_ts ON auditoria(ts);
