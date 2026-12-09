-- Grupos de reparto administrables y registro de cambios de Estado coordinación
CREATE TABLE grupos (
  nombre TEXT PRIMARY KEY,
  zona TEXT NOT NULL CHECK (zona IN ('RM','NORTE')),
  por_defecto INTEGER NOT NULL DEFAULT 0,   -- 1 = recibe las comunas de su zona sin regla
  descripcion TEXT,
  activo INTEGER NOT NULL DEFAULT 1
);
INSERT INTO grupos (nombre,zona,por_defecto,descripcion) VALUES
  ('RM','RM',1,'Región Metropolitana'),
  ('NORTE-RESTO','NORTE',1,'Norte sin regla de comuna'),
  ('NORTE-IQQ-ARI','NORTE',0,'Iquique, Alto Hospicio y Arica');
INSERT OR IGNORE INTO grupos (nombre,zona) SELECT DISTINCT grupo, zona FROM despachos;
INSERT OR IGNORE INTO grupos (nombre,zona) SELECT DISTINCT grupo, 'NORTE' FROM reglas_zona;

CREATE TABLE cambios_estado (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (datetime('now')),   -- UTC
  id_ofsc TEXT NOT NULL,
  fecha_agenda TEXT,
  zona TEXT,
  despacho TEXT,
  estado_anterior TEXT,
  estado_nuevo TEXT NOT NULL,
  usuario TEXT NOT NULL,
  observaciones TEXT
);
CREATE INDEX ix_ce_ts ON cambios_estado(ts);
CREATE INDEX ix_ce_ord ON cambios_estado(id_ofsc);

-- Cambios ya hechos antes de esta versión (desde la auditoría; sin estado anterior)
INSERT INTO cambios_estado (ts,id_ofsc,fecha_agenda,zona,despacho,estado_anterior,estado_nuevo,usuario,observaciones)
SELECT a.ts, a.id_ofsc, o.fecha_agenda, o.zona, o.despacho, NULL, json_extract(a.detalle,'$.estado_coord'), a.usuario,
       json_extract(a.detalle,'$.observaciones')
FROM auditoria a LEFT JOIN ordenes o ON o.id_ofsc = a.id_ofsc
WHERE a.accion = 'EDITAR_ORDEN' AND json_valid(a.detalle) AND json_extract(a.detalle,'$.estado_coord') IS NOT NULL
ORDER BY a.id;
