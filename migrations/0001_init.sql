-- Esquema inicial Plataforma de Despacho BIO
CREATE TABLE usuarios (
  email TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  rol TEXT NOT NULL CHECK (rol IN ('DESPACHADOR','SUPERVISOR','ADMIN')),
  despacho TEXT,              -- nombre en despachos (solo DESPACHADOR)
  zona TEXT,                  -- RM / NORTE / NULL = todas (SUPERVISOR)
  activo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE despachos (
  nombre TEXT PRIMARY KEY,
  zona TEXT NOT NULL CHECK (zona IN ('RM','NORTE')),
  grupo TEXT NOT NULL,        -- RM, NORTE-IQQ-ARI, NORTE-RESTO
  supervisor TEXT,
  activo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE config_turnos (
  turno TEXT PRIMARY KEY,     -- APERTURA, CIERRE, COMPLETO
  hora_inicio TEXT NOT NULL,  -- HH:MM
  hora_fin TEXT NOT NULL
);

CREATE TABLE horarios (
  despacho TEXT NOT NULL,
  fecha TEXT NOT NULL,        -- YYYY-MM-DD
  turno TEXT NOT NULL,        -- APERTURA, CIERRE, COMPLETO, LIBRE, VAC, DSO
  PRIMARY KEY (despacho, fecha)
);

CREATE TABLE reglas_zona (
  comuna TEXT PRIMARY KEY,
  grupo TEXT NOT NULL,
  aislada INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE ordenes (
  id_ofsc TEXT PRIMARY KEY,
  id_externo TEXT, tipo_actividad TEXT, fecha_agenda TEXT, rut TEXT,
  trabajo TEXT, estado_wfm TEXT, tipo_vivienda TEXT, cliente TEXT,
  direccion TEXT, bloque TEXT, plan TEXT, zona_trabajo TEXT, comuna TEXT,
  propietario_red TEXT, telefono TEXT, correo TEXT, recurso TEXT, tecnico TEXT,
  zona TEXT,                                  -- RM / NORTE
  tipo_carga TEXT,                            -- DIA SIGUIENTE / MISMO DIA
  despacho TEXT,
  estado_coord TEXT NOT NULL DEFAULT 'PENDIENTE',
  observaciones TEXT NOT NULL DEFAULT '',
  retirada INTEGER NOT NULL DEFAULT 0,
  motivo_retiro TEXT,
  aislada INTEGER NOT NULL DEFAULT 0,
  en_wfm INTEGER NOT NULL DEFAULT 1,          -- seguía en la última descarga
  carga_id INTEGER,
  creado TEXT NOT NULL DEFAULT (datetime('now')),
  actualizado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_ord_fecha ON ordenes(fecha_agenda);
CREATE INDEX ix_ord_desp ON ordenes(fecha_agenda, despacho);

CREATE TABLE cargas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fecha_hora TEXT NOT NULL DEFAULT (datetime('now')),
  origen TEXT NOT NULL,                       -- ROBOT / MANUAL
  fecha_agenda TEXT,
  archivos INTEGER DEFAULT 0, leidas INTEGER DEFAULT 0, nuevas INTEGER DEFAULT 0,
  actualizadas INTEGER DEFAULT 0, descartadas INTEGER DEFAULT 0, asignadas INTEGER DEFAULT 0,
  estado TEXT NOT NULL,                       -- OK / ERROR
  detalle TEXT
);

CREATE TABLE auditoria (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (datetime('now')),
  usuario TEXT NOT NULL,
  accion TEXT NOT NULL,
  id_ofsc TEXT,
  detalle TEXT
);
CREATE INDEX ix_aud_ord ON auditoria(id_ofsc);
