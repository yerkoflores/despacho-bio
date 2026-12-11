-- Índices para las consultas por zona (bandeja de supervisores, marcar desaparecidas en cada descarga, dashboard)
CREATE INDEX IF NOT EXISTS ix_ord_fecha_zona ON ordenes(fecha_agenda, zona);
CREATE INDEX IF NOT EXISTS ix_cargas_estado ON cargas(estado, origen);
