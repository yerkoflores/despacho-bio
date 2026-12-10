-- Ajustes generales que el administrador puede cambiar
CREATE TABLE ajustes (clave TEXT PRIMARY KEY, valor TEXT NOT NULL, actualizado TEXT NOT NULL DEFAULT (datetime('now')));
-- Respaldo obligatorio al confirmar (imagen WhatsApp / audio Dial): desactivado por defecto
INSERT INTO ajustes (clave, valor) VALUES ('respaldo_obligatorio', '0');
