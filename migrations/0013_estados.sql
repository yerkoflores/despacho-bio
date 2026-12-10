-- Estados de coordinación administrables
CREATE TABLE estados_coord (
  nombre TEXT PRIMARY KEY,
  orden INTEGER NOT NULL DEFAULT 50,
  agendada INTEGER NOT NULL DEFAULT 0,             -- cuenta como agendada en efectividad
  respaldo TEXT,                                   -- IMAGEN | AUDIO (si el respaldo obligatorio está activo)
  ocultar_despachador INTEGER NOT NULL DEFAULT 0,  -- la orden desaparece de la bandeja del despachador
  fuera_ruta INTEGER NOT NULL DEFAULT 0,           -- no entra en las rutas propuestas
  activo INTEGER NOT NULL DEFAULT 1                -- si no, ya no se puede elegir (se conserva en órdenes antiguas)
);
INSERT INTO estados_coord (nombre,orden,agendada,respaldo,ocultar_despachador,fuera_ruta,activo) VALUES
 ('PENDIENTE',1,0,NULL,0,0,1),
 ('CONFIRMADA WHATSAPP',2,1,'IMAGEN',0,0,1),
 ('CONFIRMADA DIAL',3,1,'AUDIO',0,0,1),
 ('CONFIRMADA LLAMADA',4,1,NULL,0,0,1),
 ('SIN CONTACTO',5,0,NULL,0,0,1),
 ('REAGENDA',6,0,NULL,0,1,1),
 ('ADELANTA',7,1,NULL,0,0,1),
 ('RECHAZA',8,0,NULL,0,1,1),
 ('CANCELADA',9,0,NULL,1,1,1),
 ('DIRECCION ERRADA',10,0,NULL,0,1,1),
 ('DUPLICADA',11,0,NULL,0,1,1),
 ('SIN AGENDA',12,0,NULL,0,0,1),
 ('CONFIRMADA',99,1,NULL,0,0,0);
