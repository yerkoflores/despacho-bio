-- Datos iniciales (según reglas confirmadas en el proyecto Power Apps)
INSERT INTO config_turnos VALUES ('APERTURA','08:00','17:00'),('CIERRE','11:00','20:00'),('COMPLETO','08:00','20:00');
INSERT INTO despachos (nombre,zona,grupo) VALUES
 ('KATHERINE HORMAZABAL','RM','RM'),('CARLA RUIZ','RM','RM'),
 ('CESAR TITO','NORTE','NORTE-IQQ-ARI'),('ANDERSON CAMARGO','NORTE','NORTE-IQQ-ARI'),
 ('JOEL SILVA','NORTE','NORTE-RESTO'),('MAYRA JANAMPA','NORTE','NORTE-RESTO'),
 ('SANDRA HUAYHUA','NORTE','NORTE-RESTO'),('VANESSA ESTRADA','NORTE','NORTE-RESTO');
INSERT INTO reglas_zona (comuna,grupo,aislada) VALUES
 ('IQUIQUE','NORTE-IQQ-ARI',0),('ALTO HOSPICIO','NORTE-IQQ-ARI',0),('ARICA','NORTE-IQQ-ARI',0),
 ('COLINA','RM',1),('LO BARNECHEA','RM',1);
INSERT INTO usuarios (email,nombre,rol) VALUES ('yflores@biospa.cl','Yerko Flores','ADMIN');
