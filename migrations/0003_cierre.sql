-- Resultado final en WFM (completada, no realizada, cancelada, suspendida...) para medir efectividad
ALTER TABLE ordenes ADD COLUMN estado_final TEXT;
ALTER TABLE ordenes ADD COLUMN cierre_ts TEXT;
