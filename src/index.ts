import { Hono } from 'hono';
import type { Env } from './env';
import { despachoPorNombre, usuarioDe, type Usuario } from './auth';
import { distribuir, ingresarCarga, manana, registrarCierre, registrarError } from './db';
import { esAgendada, SQL_INSTALACION, esInstalacion, ahoraChile, inicioDiaChileUTC, esCerrada, esFinalizada, leerEstados, leerExport, sumarDias, tocaDescarga, type Celda } from './logic';
import { descargarWFM } from './robot';
import { CIUDADES, ciudadDe, km, proponerRutas, type OrdenRuta, type Tecnico } from './rutas';
import { geocodificar, matrizViaje, recorrido } from './geo';
import { norm } from './logic';
import { correoListo, enviarCorreo, htmlInvitacion } from './mail';
import { purgarDatosPersonales } from './retencion';

type Ctx = { Bindings: Env; Variables: { u: Usuario } };
const app = new Hono<Ctx>();

// Estados de coordinación: se administran en Configuración › Estados (tabla estados_coord)
interface EstadoCoord { nombre: string; orden: number; agendada: number; respaldo: string | null; ocultar_despachador: number; fuera_ruta: number; activo: number }
async function estadosDB(env: Env) {
  const L = (await env.DB.prepare('SELECT * FROM estados_coord ORDER BY orden, nombre').all<EstadoCoord>()).results;
  return { todos: L, activos: L.filter(e => e.activo).map(e => e.nombre), nombres: L.map(e => e.nombre), de: new Map(L.map(e => [e.nombre, e])) };
}
const NIVEL = { DESPACHADOR: 1, SUPERVISOR: 2, ADMIN: 3 } as const;

app.use('/api/*', async (c, next) => {
  // Protección CSRF: toda acción que cambia datos debe venir desde la propia plataforma
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
    const origen = c.req.header('Origin') || c.req.header('Referer') || '';
    let ok = false;
    try { ok = new URL(origen).host === new URL(c.req.url).host; } catch { ok = false; }
    if (!ok) return c.json({ error: 'Petición rechazada: no viene desde la plataforma.' }, 403);
  }
  const u = await usuarioDe(c.req.raw, c.env);
  if (!u) return c.json({ error: 'Tu correo no tiene acceso. Pide a un administrador que te agregue.' }, 403);
  // Un despachador sin despacho vinculado no puede operar (evita que vea órdenes sin asignar de todo el país)
  if (u.rol === 'DESPACHADOR' && !u.despacho && c.req.path !== '/api/me')
    return c.json({ error: 'Tu usuario no está vinculado a un despacho. Pide a un administrador que lo vincule en Configuración › Usuarios.' }, 403);
  c.set('u', u);
  await next();
});
/** Supervisor con zona fija: solo puede tocar lo de su zona. Admin y supervisor sin zona: todo. */
const zonaFija = (u: Usuario) => (u.rol === 'SUPERVISOR' && u.zona ? u.zona : null);
const MAX_DIAS_RANGO = 92;
const rangoValido = (desde: string, hasta: string) => /^\d{4}-\d{2}-\d{2}$/.test(desde) && /^\d{4}-\d{2}-\d{2}$/.test(hasta) && hasta >= desde && sumarDias(desde, MAX_DIAS_RANGO) >= hasta;
const requiere = (rol: keyof typeof NIVEL) => async (c: any, next: () => Promise<void>) => {
  if (NIVEL[(c.get('u') as Usuario).rol] < NIVEL[rol]) return c.json({ error: 'No tienes permiso para esta acción.' }, 403);
  await next();
};
const audit = (env: Env, u: Usuario, accion: string, id: string | null, detalle: unknown) =>
  env.DB.prepare('INSERT INTO auditoria (usuario,accion,id_ofsc,detalle) VALUES (?,?,?,?)').bind(u.email, accion, id, JSON.stringify(detalle)).run();

const ajuste = async (env: Env, clave: string) => (await env.DB.prepare('SELECT valor FROM ajustes WHERE clave=?').bind(clave).first<{ valor: string }>())?.valor ?? null;
app.get('/api/me', async c => { const E = await estadosDB(c.env); return c.json({ ...c.get('u'), hoy: ahoraChile().fecha, manana: manana(), estados: E.activos, estados_todos: E.nombres, estados_info: E.todos,
  respaldo_obligatorio: (await ajuste(c.env, 'respaldo_obligatorio')) === '1' }); });
app.put('/api/ajustes', requiere('ADMIN'), async c => {
  const b = await c.req.json<Record<string, unknown>>();
  if (b.respaldo_obligatorio !== undefined) {
    const v = b.respaldo_obligatorio ? '1' : '0';
    await c.env.DB.prepare(`INSERT INTO ajustes (clave,valor) VALUES ('respaldo_obligatorio',?) ON CONFLICT(clave) DO UPDATE SET valor=excluded.valor, actualizado=datetime('now')`).bind(v).run();
    await audit(c.env, c.get('u'), 'AJUSTE', null, { respaldo_obligatorio: v });
  }
  return c.json({ ok: true });
});

// ---------- Órdenes ----------
app.get('/api/ordenes', async c => {
  const u = c.get('u');
  const fecha = c.req.query('fecha') || manana();
  let sql = 'SELECT o.*, (SELECT COUNT(*) FROM adjuntos a WHERE a.id_ofsc=o.id_ofsc) adjuntos FROM ordenes o WHERE fecha_agenda=?';
  const args: unknown[] = [fecha];
  // El despachador ve solo instalaciones (reparaciones, postventas, retiros, etc. van igual a las rutas); las gestionadas siguen visibles
  if (u.rol === 'DESPACHADOR') { sql += ` AND despacho=? AND retirada=0 AND ${SQL_INSTALACION} AND estado_coord NOT IN (SELECT nombre FROM estados_coord WHERE ocultar_despachador=1)`; args.push(u.despacho ?? '-'); }
  else if (u.zona) { sql += ' AND zona=?'; args.push(u.zona); }
  sql += ' ORDER BY zona, despacho, comuna, bloque';
  const r = await c.env.DB.prepare(sql).bind(...args).all();
  return c.json(r.results);
});

app.patch('/api/ordenes/:id', async c => {
  const u = c.get('u');
  const id = c.req.param('id');
  const b = await c.req.json<Record<string, unknown>>();
  const o = await c.env.DB.prepare('SELECT * FROM ordenes WHERE id_ofsc=?').bind(id).first<Record<string, unknown>>();
  if (!o) return c.json({ error: 'Orden no encontrada' }, 404);
  // Carga futura: el despachador puede tomar una orden sin despacho de su zona; al gestionarla queda a su nombre
  const tomaFutura = u.rol === 'DESPACHADOR' && !o.despacho && String(o.fecha_agenda) > manana() && o.zona === await zonaUsuario(c.env, u);
  if (u.rol === 'DESPACHADOR' && o.despacho !== u.despacho && !tomaFutura) return c.json({ error: 'La orden no está en tu bandeja' }, 403);
  if (u.rol === 'DESPACHADOR' && !esInstalacion(String(o.tipo_actividad || ''))) return c.json({ error: 'El despacho solo gestiona instalaciones' }, 403);
  if (u.rol === 'SUPERVISOR' && u.zona && o.zona !== u.zona) return c.json({ error: 'La orden es de otra zona' }, 403);
  const set: string[] = [], args: unknown[] = [];
  const E = await estadosDB(c.env);
  const cambiaEstado = typeof b.estado_coord === 'string' && E.activos.includes(b.estado_coord) && b.estado_coord !== o.estado_coord;
  // Confirmar por WhatsApp exige imagen de la conversación; por llamada, el audio
  const respaldo = cambiaEstado && (await ajuste(c.env, 'respaldo_obligatorio')) === '1' ? (E.de.get(String(b.estado_coord))?.respaldo as 'IMAGEN' | 'AUDIO' | null | undefined) || undefined : undefined;
  if (respaldo && !(await c.env.DB.prepare('SELECT 1 FROM adjuntos WHERE id_ofsc=? AND tipo=? LIMIT 1').bind(id, respaldo).first()))
    return c.json({ error: respaldo === 'IMAGEN' ? 'Adjunta la imagen de la conversación de WhatsApp para confirmar' : 'Adjunta el audio del Dial para confirmar' }, 400);
  if (cambiaEstado) {
    set.push('estado_coord=?'); args.push(b.estado_coord);
    // Gestionada = tiene un estado distinto de PENDIENTE (queda en la bandeja; cada cambio va al historial)
    if (b.estado_coord === 'PENDIENTE') set.push('gestionada=0', 'gestion_ts=NULL', 'gestion_por=NULL');
    else { set.push("gestionada=1", "gestion_ts=datetime('now')", 'gestion_por=?'); args.push(u.email); }
  }
  if (typeof b.observaciones === 'string') { set.push('observaciones=?'); args.push(b.observaciones.substring(0, 1000)); }
  // ADELANTA exige la fecha a la que se adelanta (desde hoy y antes de la fecha agendada)
  const estadoFinal = cambiaEstado ? b.estado_coord : o.estado_coord;
  let fAdel: string | null = null;
  if (b.fecha_adelanto !== undefined || (cambiaEstado && b.estado_coord === 'ADELANTA')) {
    if (estadoFinal === 'ADELANTA') {
      fAdel = String(b.fecha_adelanto || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fAdel)) return c.json({ error: 'Indica la fecha a la que se adelanta la actividad' }, 400);
      if (fAdel < ahoraChile().fecha || fAdel >= String(o.fecha_agenda)) return c.json({ error: 'La fecha de adelanto debe ser desde hoy y anterior a la fecha agendada' }, 400);
      set.push('fecha_adelanto=?'); args.push(fAdel);
    }
  }
  if (cambiaEstado && b.estado_coord !== 'ADELANTA') set.push('fecha_adelanto=NULL');
  if (tomaFutura && set.length) { set.push('despacho=?'); args.push(u.despacho); }
  if (b.despacho !== undefined) {
    if (NIVEL[u.rol] < 2) return c.json({ error: 'Solo un supervisor puede reasignar' }, 403);
    if (b.despacho && !(await c.env.DB.prepare('SELECT 1 FROM despachos WHERE nombre=? AND zona=?').bind(String(b.despacho), o.zona ?? '').first()))
      return c.json({ error: 'Ese despacho no existe en la zona de la orden' }, 400);
    set.push('despacho=?'); args.push(b.despacho || null);
  }
  if (!set.length) return c.json({ error: 'Nada que actualizar' }, 400);
  await c.env.DB.prepare(`UPDATE ordenes SET ${set.join(',')}, actualizado=datetime('now') WHERE id_ofsc=?`).bind(...args, id).run();
  await audit(c.env, u, 'EDITAR_ORDEN', id, b);
  if (cambiaEstado) {
    await c.env.DB.prepare(`INSERT INTO cambios_estado (id_ofsc,fecha_agenda,zona,despacho,estado_anterior,estado_nuevo,usuario,observaciones,fecha_adelanto)
      VALUES (?,?,?,?,?,?,?,?,?)`).bind(id, o.fecha_agenda ?? null, o.zona ?? null, (tomaFutura ? u.despacho : o.despacho) ?? null, o.estado_coord ?? null, b.estado_coord, u.email,
      typeof b.observaciones === 'string' ? b.observaciones.substring(0, 1000) : (o.observaciones ?? null), fAdel).run();
  } else if (fAdel) {
    // Corrección de la fecha de adelanto: se anota en el último registro ADELANTA de la orden
    await c.env.DB.prepare(`UPDATE cambios_estado SET fecha_adelanto=? WHERE id=(SELECT MAX(id) FROM cambios_estado WHERE id_ofsc=? AND estado_nuevo='ADELANTA')`).bind(fAdel, id).run();
  }
  return c.json(await c.env.DB.prepare('SELECT * FROM ordenes WHERE id_ofsc=?').bind(id).first());
});

app.get('/api/ordenes/:id/historial', async c => {
  const o = await c.env.DB.prepare('SELECT * FROM ordenes WHERE id_ofsc=?').bind(c.req.param('id')).first<Record<string, unknown>>();
  if (!o || !(await puedeVerOrden(c.env, c.get('u'), o))) return c.json({ error: 'Orden no encontrada' }, 404);
  const r = await c.env.DB.prepare('SELECT ts,usuario,accion,detalle FROM auditoria WHERE id_ofsc=? ORDER BY id DESC LIMIT 50').bind(c.req.param('id')).all();
  return c.json(r.results);
});

// Historial de cambios de Estado coordinación (fecha y hora de cada cambio)
app.get('/api/historial', requiere('SUPERVISOR'), async c => {
  const u = c.get('u'), q = c.req.query(), hoy = ahoraChile().fecha;
  const desde = q.desde || hoy, hasta = q.hasta || desde;
  if (!rangoValido(desde, hasta)) return c.json({ error: `Rango de fechas no válido (máximo ${MAX_DIAS_RANGO} días)` }, 400);
  let sql = `SELECT ce.*, us.nombre AS usuario_nombre, o.cliente, o.comuna, o.tipo_actividad
    FROM cambios_estado ce LEFT JOIN usuarios us ON us.email = ce.usuario LEFT JOIN ordenes o ON o.id_ofsc = ce.id_ofsc
    WHERE ce.ts >= ? AND ce.ts < ?`;
  const args: unknown[] = [inicioDiaChileUTC(desde), inicioDiaChileUTC(sumarDias(hasta, 1))];
  const zona = u.zona || q.zona;
  if (zona) { sql += ' AND ce.zona=?'; args.push(zona); }
  if (q.despacho) { sql += ' AND ce.despacho=?'; args.push(q.despacho); }
  if (q.estado) { sql += ' AND ce.estado_nuevo=?'; args.push(q.estado); }
  if (q.accion) { sql += ' AND ce.accion=?'; args.push(q.accion); }
  if (q.id) { sql += ' AND ce.id_ofsc=?'; args.push(q.id.trim()); }
  sql += ' ORDER BY ce.ts DESC, ce.id DESC LIMIT 5000';
  return c.json((await c.env.DB.prepare(sql).bind(...args).all()).results);
});

app.post('/api/distribuir', requiere('SUPERVISOR'), async c => {
  const { fecha } = await c.req.json<{ fecha?: string }>().catch(() => ({ fecha: undefined }));
  const n = await distribuir(c.env, fecha || manana(), c.get('u').email, zonaFija(c.get('u')));
  return c.json({ asignadas: n });
});

// ---------- Cargas ----------
// Carga manual: la app lee el Excel/CSV en el navegador y envía las filas.
app.post('/api/cargas', requiere('SUPERVISOR'), async c => {
  const b = await c.req.json<{ archivos: { nombre: string; filas: Celda[][] }[] }>();
  let leidas = 0, desc = 0; const acts = [];
  for (const a of b.archivos ?? []) { const r = leerExport(a.filas); leidas += r.filas; desc += r.descartadas; acts.push(...r.actividades); }
  let cierres = 0;
  for (const a of b.archivos ?? []) cierres += await registrarCierre(c.env, leerEstados(a.filas));
  if (!acts.length) {
    if (cierres) return c.json({ id: 0, leidas, nuevas: 0, actualizadas: 0, descartadas: desc, asignadas: 0, cierres, fechas: [] });
    return c.json({ error: 'No se encontraron actividades pendientes ni cierres en los archivos' }, 400);
  }
  return c.json({ ...(await ingresarCarga(c.env, 'MANUAL', b.archivos.length, leidas, desc, acts, c.get('u').email)), cierres });
});
app.get('/api/cargas', async c => {
  const r = (await c.env.DB.prepare('SELECT * FROM cargas ORDER BY id DESC LIMIT 30').all<Record<string, unknown>>()).results;
  // El detalle de los errores trae información técnica interna: solo lo ve el administrador
  if (c.get('u').rol !== 'ADMIN') for (const x of r) if (x.estado === 'ERROR') x.detalle = 'Error en la descarga (el administrador ve el detalle)';
  return c.json(r);
});
app.post('/api/robot', requiere('ADMIN'), async c => {
  try { return c.json(await correrRobot(c.env, c.get('u').email)); }
  catch (e) { return c.json({ error: String((e as Error).message || e) }, 500); }
});

// ---------- Maestros (admin) ----------
const tablas = {
  grupos: { pk: 'nombre', cols: ['nombre', 'zona', 'por_defecto', 'descripcion', 'activo'] },
  despachos: { pk: 'nombre', cols: ['nombre', 'zona', 'grupo', 'supervisor', 'activo'] },
  reglas: { tabla: 'reglas_zona', pk: 'comuna', cols: ['comuna', 'grupo', 'aislada'] },
  usuarios: { pk: 'email', cols: ['email', 'nombre', 'rol', 'despacho', 'zona', 'activo'] },
  turnos: { tabla: 'config_turnos', pk: 'turno', cols: ['turno', 'hora_inicio', 'hora_fin'] },
  estados: { tabla: 'estados_coord', pk: 'nombre', cols: ['nombre', 'orden', 'agendada', 'respaldo', 'ocultar_despachador', 'fuera_ruta', 'activo'] },
  tecnicos: { pk: 'nombre', cols: ['nombre', 'recurso_id', 'ciudad', 'direccion', 'comuna', 'lat', 'lng', 'solo_reparaciones', 'activo'] },
} as Record<string, { tabla?: string; pk: string; cols: string[] }>;

// Configuración: supervisores y administradores; Usuarios y roles solo administradores
const soloAdmin = (c: any) => c.req.param('t') === 'usuarios' && c.get('u').rol !== 'ADMIN';
const GLOBALES = ['estados', 'turnos'];   // afectan a todo el país
/** Zona a la que pertenece una fila de un maestro (null = no se puede saber / global). */
async function zonaFila(env: Env, t: string, row: Record<string, unknown> | null): Promise<string | null> {
  if (!row) return null;
  if (t === 'grupos') return String(row.zona ?? '') || null;
  if (t === 'despachos' || t === 'reglas') return (await env.DB.prepare('SELECT zona FROM grupos WHERE nombre=?').bind(String(row.grupo ?? '')).first<{ zona: string }>())?.zona ?? null;
  if (t === 'tecnicos') return row.ciudad ? (row.ciudad === 'RM' ? 'RM' : 'NORTE') : null;
  return null;
}
/** Un supervisor con zona fija solo edita filas de su zona y no toca la configuración global. */
async function fueraDeZona(env: Env, u: Usuario, t: string, nueva: Record<string, unknown> | null): Promise<string | null> {
  const z = zonaFija(u); if (!z) return null;
  if (GLOBALES.includes(t)) return 'Esta configuración afecta a todas las zonas: solo la cambia un administrador o un supervisor sin zona fija.';
  const pk = tablas[t].pk, tabla = tablas[t].tabla ?? t, id = nueva?.[pk];
  const actual = id ? await env.DB.prepare(`SELECT * FROM ${tabla} WHERE ${pk}=?`).bind(id).first<Record<string, unknown>>() : null;
  for (const r of [actual, nueva]) {
    if (!r) continue;
    const zr = await zonaFila(env, t, r);
    if (zr && zr !== z) return `Solo puedes cambiar datos de la zona ${z}.`;
  }
  return null;
}
app.get('/api/m/:t', requiere('SUPERVISOR'), async c => {
  const t = tablas[c.req.param('t')]; if (!t) return c.notFound();
  if (soloAdmin(c)) return c.json({ error: 'Solo un administrador puede ver los usuarios' }, 403);
  return c.json((await c.env.DB.prepare(`SELECT * FROM ${t.tabla ?? c.req.param('t')} ORDER BY ${c.req.param('t') === 'estados' ? 'orden, nombre' : '1'}`).all()).results);
});
app.put('/api/m/:t', requiere('SUPERVISOR'), async c => {
  const t = tablas[c.req.param('t')]; if (!t) return c.notFound();
  if (soloAdmin(c)) return c.json({ error: 'Solo un administrador puede cambiar usuarios y roles' }, 403);
  const row = await c.req.json<Record<string, unknown>>();
  if (!row[t.pk]) return c.json({ error: `Falta ${t.pk}` }, 400);
  const tabla = t.tabla ?? c.req.param('t');
  const noZona = await fueraDeZona(c.env, c.get('u'), c.req.param('t'), row);
  if (noZona) return c.json({ error: noZona }, 403);
  if (tabla === 'despachos' || tabla === 'reglas_zona') {
    const g = await c.env.DB.prepare('SELECT zona FROM grupos WHERE nombre=?').bind(row.grupo ?? '').first<{ zona: string }>();
    if (!g) return c.json({ error: `El grupo "${row.grupo ?? ''}" no existe. Créalo primero en Configuración › Grupos.` }, 400);
    if (tabla === 'despachos') row.zona = g.zona;   // la zona del despacho la define su grupo
  }
  if (tabla === 'grupos') {
    if (!['RM', 'NORTE'].includes(String(row.zona))) return c.json({ error: 'La zona del grupo debe ser RM o NORTE' }, 400);
    row.por_defecto = Number(row.por_defecto) ? 1 : 0; row.activo = Number(row.activo ?? 1) ? 1 : 0;
  }
  if (tabla === 'estados_coord') {
    row.nombre = String(row.nombre).trim().toUpperCase().replace(/\s+/g, ' ');
    for (const k of ['agendada', 'ocultar_despachador', 'fuera_ruta', 'activo']) row[k] = Number(row[k] ?? (k === 'activo' ? 1 : 0)) ? 1 : 0;
    row.orden = Number(row.orden) || 50; row.respaldo = ['IMAGEN', 'AUDIO'].includes(String(row.respaldo)) ? row.respaldo : null;
    if (row.nombre === 'PENDIENTE') { row.activo = 1; row.ocultar_despachador = 0; row.agendada = 0; }
  }
  if (tabla === 'usuarios' && row.rol === 'DESPACHADOR' && !row.despacho) row.despacho = await despachoPorNombre(c.env, String(row.nombre || ''));
  if (tabla === 'usuarios' && row.rol !== 'DESPACHADOR') row.despacho = null;
  if (tabla === 'tecnicos') {
    row.nombre = norm(String(row.nombre));
    row.solo_reparaciones = Number(row.solo_reparaciones) ? 1 : 0; row.activo = Number(row.activo ?? 1) ? 1 : 0;
    const antes = await c.env.DB.prepare('SELECT direccion,comuna FROM tecnicos WHERE nombre=?').bind(row.nombre).first<{ direccion: string; comuna: string }>();
    const cambio = !antes || antes.direccion !== row.direccion || antes.comuna !== row.comuna;
    if (!row.ciudad && row.comuna) row.ciudad = ciudadDe('NORTE', String(row.comuna)) ?? 'RM';
    if (row.direccion && row.ciudad && (cambio || !row.lat || !row.lng)) {
      const g = await ubicarTecnico(String(row.direccion), String(row.comuna || ''), String(row.ciudad));
      if (g) { row.lat = g[0]; row.lng = g[1]; } else if (cambio) { row.lat = null; row.lng = null; }
    }
    if (!row.ciudad && row.comuna) row.ciudad = ciudadDe('NORTE', String(row.comuna)) ?? 'RM';
  }
  const vals = t.cols.map(k => (row[k] === '' ? null : row[k] ?? null));
  const existia = await c.env.DB.prepare(`SELECT 1 FROM ${tabla} WHERE ${t.pk}=?`).bind(row[t.pk]).first();
  await c.env.DB.prepare(`INSERT OR REPLACE INTO ${t.tabla ?? c.req.param('t')} (${t.cols.join(',')}) VALUES (${t.cols.map(() => '?').join(',')})`).bind(...vals).run();
  if (tabla === 'grupos') {
    if (row.por_defecto) await c.env.DB.prepare('UPDATE grupos SET por_defecto=0 WHERE zona=? AND nombre<>?').bind(row.zona, row.nombre).run();
    await c.env.DB.prepare('UPDATE despachos SET zona=? WHERE grupo=?').bind(row.zona, row.nombre).run();
  }
  await audit(c.env, c.get('u'), 'MAESTRO_' + c.req.param('t').toUpperCase(), null, row);
  let invitacion: string | undefined;
  if (tabla === 'usuarios' && !existia && Number(row.activo ?? 1) === 1) {
    invitacion = await invitar(c.env, String(row.email), c.get('u')).then(() => 'enviada', (e: Error) => e.message);
  }
  return c.json({ ok: true, invitacion });
});
// Renombrar un estado de coordinación: cambia también las órdenes y el historial que lo usan
app.post('/api/estados/renombrar', requiere('SUPERVISOR'), async c => {
  if (zonaFija(c.get('u'))) return c.json({ error: 'Renombrar un estado afecta a todas las zonas: solo lo hace un administrador o un supervisor sin zona fija.' }, 403);
  const { de, a } = await c.req.json<{ de: string; a: string }>();
  const nuevo = String(a || '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!de || !nuevo) return c.json({ error: 'Indica el nombre nuevo' }, 400);
  if (de === 'PENDIENTE') return c.json({ error: 'PENDIENTE no se puede renombrar' }, 400);
  if (await c.env.DB.prepare('SELECT 1 FROM estados_coord WHERE nombre=?').bind(nuevo).first()) return c.json({ error: `Ya existe el estado ${nuevo}` }, 400);
  const r = await c.env.DB.batch([
    c.env.DB.prepare('UPDATE estados_coord SET nombre=? WHERE nombre=?').bind(nuevo, de),
    c.env.DB.prepare('UPDATE ordenes SET estado_coord=? WHERE estado_coord=?').bind(nuevo, de),
    c.env.DB.prepare('UPDATE cambios_estado SET estado_nuevo=? WHERE estado_nuevo=?').bind(nuevo, de),
    c.env.DB.prepare('UPDATE cambios_estado SET estado_anterior=? WHERE estado_anterior=?').bind(nuevo, de),
  ]);
  await audit(c.env, c.get('u'), 'RENOMBRAR_ESTADO', null, { de, a: nuevo, ordenes: r[1].meta.changes });
  return c.json({ ok: true, ordenes: r[1].meta.changes });
});
app.delete('/api/m/:t/:pk', requiere('SUPERVISOR'), async c => {
  const t = tablas[c.req.param('t')]; if (!t) return c.notFound();
  if (soloAdmin(c)) return c.json({ error: 'Solo un administrador puede borrar usuarios' }, 403);
  const noZona = await fueraDeZona(c.env, c.get('u'), c.req.param('t'), { [t.pk]: c.req.param('pk') });
  if (noZona) return c.json({ error: noZona }, 403);
  if (c.req.param('t') === 'grupos') {
    const uso = await c.env.DB.prepare('SELECT (SELECT COUNT(*) FROM despachos WHERE grupo=?1) AS d, (SELECT COUNT(*) FROM reglas_zona WHERE grupo=?1) AS r')
      .bind(c.req.param('pk')).first<{ d: number; r: number }>();
    if (uso && (uso.d || uso.r)) return c.json({ error: `No se puede borrar: el grupo tiene ${uso.d} despacho(s) y ${uso.r} regla(s). Muévelos a otro grupo o desactívalo.` }, 400);
  }
  if (c.req.param('t') === 'estados') {
    if (c.req.param('pk') === 'PENDIENTE') return c.json({ error: 'PENDIENTE no se puede borrar' }, 400);
    const n = await c.env.DB.prepare('SELECT COUNT(*) n FROM ordenes WHERE estado_coord=?').bind(c.req.param('pk')).first<{ n: number }>();
    if (n?.n) return c.json({ error: `No se puede borrar: ${n.n} orden(es) tienen este estado. Desactívalo (Activo = No) o renómbralo.` }, 400);
  }
  await c.env.DB.prepare(`DELETE FROM ${t.tabla ?? c.req.param('t')} WHERE ${t.pk}=?`).bind(c.req.param('pk')).run();
  await audit(c.env, c.get('u'), 'BORRAR_' + c.req.param('t').toUpperCase(), null, { pk: c.req.param('pk') });
  return c.json({ ok: true });
});

// ---------- Despachos: fusionar duplicados y sacar a alguien del reparto ----------
// Pasa todo lo de un despacho a otro (órdenes, horarios, usuarios, historial) y borra el primero.
app.post('/api/despachos/fusionar', requiere('ADMIN'), async c => {
  const { de, a } = await c.req.json<{ de: string; a: string }>();
  if (!de || !a || de === a) return c.json({ error: 'Indica el despacho a unificar y el que queda' }, 400);
  if (!await c.env.DB.prepare('SELECT 1 FROM despachos WHERE nombre=?').bind(a).first()) return c.json({ error: `No existe el despacho ${a}` }, 400);
  const db = c.env.DB;
  const r = await db.batch([
    db.prepare('UPDATE ordenes SET despacho=? WHERE despacho=?').bind(a, de),
    db.prepare('UPDATE OR IGNORE horarios SET despacho=? WHERE despacho=?').bind(a, de),
    db.prepare('DELETE FROM horarios WHERE despacho=?').bind(de),
    db.prepare('UPDATE usuarios SET despacho=? WHERE despacho=?').bind(a, de),
    db.prepare('UPDATE cambios_estado SET despacho=? WHERE despacho=?').bind(a, de),
    db.prepare('DELETE FROM despachos WHERE nombre=?').bind(de),
  ]);
  await audit(c.env, c.get('u'), 'FUSIONAR_DESPACHO', null, { de, a, ordenes: r[0].meta.changes });
  return c.json({ ok: true, ordenes: r[0].meta.changes });
});

// Saca a un despacho del reparto: queda inactivo y sus órdenes por gestionar se reparten entre los de su grupo según turno.
app.post('/api/despachos/liberar', requiere('SUPERVISOR'), async c => {
  const { nombre } = await c.req.json<{ nombre: string }>();
  const hoy = ahoraChile().fecha, db = c.env.DB;
  const dz = await db.prepare('SELECT zona FROM despachos WHERE nombre=?').bind(nombre).first<{ zona: string }>();
  if (!dz) return c.json({ error: 'No existe ese despacho' }, 404);
  const z = zonaFija(c.get('u')); if (z && dz.zona !== z) return c.json({ error: `Solo puedes cambiar despachos de la zona ${z}.` }, 403);
  const fechas = (await db.prepare('SELECT DISTINCT fecha_agenda f FROM ordenes WHERE despacho=? AND gestionada=0 AND retirada=0 AND fecha_agenda>=?').bind(nombre, hoy).all<{ f: string }>()).results.map(x => x.f);
  const r = await db.batch([
    db.prepare('UPDATE despachos SET activo=0 WHERE nombre=?').bind(nombre),
    db.prepare('UPDATE ordenes SET despacho=NULL WHERE despacho=? AND gestionada=0 AND retirada=0 AND fecha_agenda>=?').bind(nombre, hoy),
  ]);
  let asignadas = 0;
  for (const f of fechas) asignadas += await distribuir(c.env, f, c.get('u').email, dz.zona);
  await audit(c.env, c.get('u'), 'LIBERAR_DESPACHO', null, { nombre, liberadas: r[1].meta.changes, asignadas });
  return c.json({ liberadas: r[1].meta.changes, asignadas });
});

// ---------- Técnicos, mapas y rutas ----------
// Carga masiva de técnicos (domicilios desde BIO Personas). Geocodifica a 1 por segundo (política de Nominatim).
// La ciudad de cada técnico se deduce de dónde trabajó en WFM (comuna más frecuente de sus órdenes).
app.post('/api/tecnicos/importar', requiere('ADMIN'), async c => {
  const filas = await c.req.json<{ nombre: string; direccion: string; comuna?: string; ciudad?: string; recurso_id?: string }[]>();
  const SOLO_REP = ['GONZALO VASQUEZ', 'CARLOS CARELA'];
  const hist = (await c.env.DB.prepare(`SELECT tecnico, zona, comuna, COUNT(*) n FROM ordenes WHERE tecnico<>'' GROUP BY tecnico, zona, comuna`).all<{ tecnico: string; zona: string; comuna: string; n: number }>()).results;
  const ciudadTec = new Map<string, Record<string, number>>();
  for (const h of hist) {
    const ciu = ciudadDe(h.zona, h.comuna); if (!ciu) continue;
    const k = norm(h.tecnico), m = ciudadTec.get(k) ?? {}; m[ciu] = (m[ciu] ?? 0) + h.n; ciudadTec.set(k, m);
  }
  let ok = 0; const sinCiudad: string[] = [], sinUbicar: string[] = [];
  for (const f of filas.slice(0, 250)) {
    const nombre = norm(f.nombre || ''); if (!nombre) continue;
    const comuna = norm(f.comuna || '').replace(/^-$/, '');
    const conteo = ciudadTec.get(nombre);
    const ciudad = f.ciudad || (comuna ? ciudadDe('NORTE', comuna) : null) || (conteo ? Object.entries(conteo).sort((a, b) => b[1] - a[1])[0][0] : null);
    const dir = (f.direccion || '').replace(/^-$/, '').trim();
    let g: [number, number] | null = null;
    if (!ciudad) sinCiudad.push(nombre);
    else if (dir) { g = await ubicarTecnico(dir, comuna, ciudad); await new Promise(r => setTimeout(r, 1100)); }
    if (ciudad && dir && !g) sinUbicar.push(nombre);
    const solo = SOLO_REP.some(n => n.split(' ').every(p => nombre.includes(p))) ? 1 : 0;
    await c.env.DB.prepare(`INSERT INTO tecnicos (nombre,recurso_id,ciudad,direccion,comuna,lat,lng,solo_reparaciones,activo) VALUES (?,?,?,?,?,?,?,?,1)
      ON CONFLICT(nombre) DO UPDATE SET recurso_id=excluded.recurso_id, ciudad=COALESCE(excluded.ciudad, tecnicos.ciudad), direccion=excluded.direccion,
      comuna=excluded.comuna, lat=COALESCE(excluded.lat, tecnicos.lat), lng=COALESCE(excluded.lng, tecnicos.lng),
      solo_reparaciones=MAX(tecnicos.solo_reparaciones, excluded.solo_reparaciones), actualizado=datetime('now')`)
      .bind(nombre, f.recurso_id || null, ciudad, dir || null, comuna || null, g?.[0] ?? null, g?.[1] ?? null, solo).run();
    ok++;
  }
  await audit(c.env, c.get('u'), 'IMPORTAR_TECNICOS', null, { total: ok, sin_ciudad: sinCiudad.length, sin_ubicar: sinUbicar.length });
  return c.json({ importados: ok, sin_ciudad: sinCiudad, sin_ubicar: sinUbicar });
});

/** Ubica el domicilio de un técnico dentro de su ciudad. */
async function ubicarTecnico(direccion: string, comuna: string, ciudad: string) {
  const c = CIUDADES.find(x => x.id === ciudad);
  const lugar = comuna || (ciudad === 'RM' ? 'Santiago' : c?.nombre ?? '');
  return geocodificar(direccion, lugar, c?.centro, ciudad === 'RM' ? 0.45 : 0.25);
}

// Vuelve a ubicar los técnicos con dirección y ciudad que aún no tienen coordenadas
app.post('/api/tecnicos/ubicar', requiere('SUPERVISOR'), async c => {
  // 1) Ciudad de los técnicos que no la tienen: la más frecuente en sus órdenes WFM (por ID de recurso o nombre)
  const sinCiudad = (await c.env.DB.prepare('SELECT nombre,recurso_id FROM tecnicos WHERE ciudad IS NULL').all<{ nombre: string; recurso_id: string | null }>()).results;
  if (sinCiudad.length) {
    const hist = (await c.env.DB.prepare(`SELECT recurso_id, tecnico, zona, comuna, COUNT(*) n FROM ordenes WHERE recurso_id<>'' OR tecnico<>'' GROUP BY recurso_id, tecnico, zona, comuna`).all<Record<string, any>>()).results;
    for (const t of sinCiudad) {
      const cnt: Record<string, number> = {};
      for (const h of hist) if ((t.recurso_id && h.recurso_id === t.recurso_id) || norm(h.tecnico || '') === t.nombre) {
        const ciu = ciudadDe(h.zona, h.comuna); if (ciu) cnt[ciu] = (cnt[ciu] ?? 0) + h.n;
      }
      const mejor = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0];
      if (mejor) await c.env.DB.prepare('UPDATE tecnicos SET ciudad=? WHERE nombre=?').bind(mejor[0], t.nombre).run();
    }
  }
  const t = (await c.env.DB.prepare('SELECT nombre,direccion,comuna,ciudad FROM tecnicos WHERE lat IS NULL AND direccion IS NOT NULL AND ciudad IS NOT NULL AND activo=1').all<Record<string, string>>()).results;
  const fallan: string[] = [];
  for (const x of t) {
    const g = await ubicarTecnico(x.direccion, x.comuna || '', x.ciudad);
    if (g) await c.env.DB.prepare(`UPDATE tecnicos SET lat=?, lng=?, actualizado=datetime('now') WHERE nombre=?`).bind(g[0], g[1], x.nombre).run();
    else fallan.push(x.nombre);
    await new Promise(r => setTimeout(r, 1100));   // política de uso de Nominatim: máximo 1 consulta por segundo
  }
  return c.json({ revisados: t.length, ubicados: t.length - fallan.length, sin_ubicar: fallan });
});

// Columnas que trae el export WFM (diagnóstico para el administrador)
app.get('/api/wfm-columnas', requiere('ADMIN'), async c => c.json((await c.env.DB.prepare('SELECT * FROM wfm_columnas ORDER BY archivo, idx').all()).results));

/** Técnicos que trabajan en una ciudad en una fecha: los que viven ahí y no están trasladados, más los trasladados a ella. */
async function tecnicosCiudad(env: Env, ciudad: string, fecha: string) {
  const tras = (await env.DB.prepare(`SELECT * FROM traslados WHERE desde<=?1 AND (hasta IS NULL OR hasta='' OR hasta>=?1) ORDER BY id DESC`).bind(fecha).all<Record<string, any>>()).results;
  const vigente = new Map<string, Record<string, any>>();
  for (const t of tras) if (!vigente.has(t.tecnico)) vigente.set(t.tecnico, t);
  const base = (await env.DB.prepare('SELECT nombre,lat,lng,solo_reparaciones,ciudad FROM tecnicos WHERE activo=1').all<Record<string, any>>()).results;
  const out: (Tecnico & { traslado?: boolean })[] = [], sinDom: string[] = [];
  for (const t of base) {
    const tr = vigente.get(t.nombre);
    const enCiudad = tr ? tr.ciudad === ciudad : t.ciudad === ciudad;
    if (!enCiudad) continue;
    const lat = tr ? tr.lat : t.lat, lng = tr ? tr.lng : t.lng;
    if (lat == null || lng == null) { sinDom.push(t.nombre); continue; }
    out.push({ nombre: t.nombre, lat, lng, solo_reparaciones: t.solo_reparaciones, traslado: !!tr });
  }
  return { tecnicos: out, sinDomicilio: sinDom };
}

// ---------- Traslados ----------
app.get('/api/traslados', requiere('SUPERVISOR'), async c => c.json((await c.env.DB.prepare('SELECT * FROM traslados ORDER BY (hasta IS NULL OR hasta>=date(\'now\')) DESC, desde DESC LIMIT 300').all()).results));
app.put('/api/traslados', requiere('SUPERVISOR'), async c => {
  const b = await c.req.json<Record<string, any>>();
  const tecnico = norm(String(b.tecnico || '')), ciudad = String(b.ciudad || ''), direccion = String(b.direccion || '').trim();
  if (!tecnico || !ciudad || !direccion || !b.desde) return c.json({ error: 'Faltan técnico, ciudad, dirección o fecha de inicio' }, 400);
  if (!await c.env.DB.prepare('SELECT 1 FROM tecnicos WHERE nombre=?').bind(tecnico).first()) return c.json({ error: 'El técnico no existe en Configuración › Técnicos' }, 400);
  if (b.hasta && b.hasta < b.desde) return c.json({ error: 'La fecha de término es anterior a la de inicio' }, 400);
  let lat = b.lat === '' || b.lat == null ? null : Number(b.lat), lng = b.lng === '' || b.lng == null ? null : Number(b.lng);
  const antes = b.id ? await c.env.DB.prepare('SELECT direccion,comuna,ciudad FROM traslados WHERE id=?').bind(b.id).first<Record<string, string>>() : null;
  if (lat == null || lng == null || !antes || antes.direccion !== direccion || antes.comuna !== (b.comuna || '') || antes.ciudad !== ciudad) {
    const g = await ubicarTecnico(direccion, norm(String(b.comuna || '')), ciudad);
    if (!g) return c.json({ error: 'No encontré esa dirección en el mapa. Revísala o escribe la latitud y longitud.' }, 400);
    [lat, lng] = g;
  }
  const args = [tecnico, ciudad, direccion, norm(String(b.comuna || '')) || null, lat, lng, b.desde, b.hasta || null, String(b.motivo || '').substring(0, 300) || null];
  if (b.id) await c.env.DB.prepare('UPDATE traslados SET tecnico=?,ciudad=?,direccion=?,comuna=?,lat=?,lng=?,desde=?,hasta=?,motivo=? WHERE id=?').bind(...args, b.id).run();
  else await c.env.DB.prepare('INSERT INTO traslados (tecnico,ciudad,direccion,comuna,lat,lng,desde,hasta,motivo,creado_por) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(...args, c.get('u').email).run();
  await audit(c.env, c.get('u'), b.id ? 'EDITAR_TRASLADO' : 'CREAR_TRASLADO', null, { tecnico, ciudad, desde: b.desde, hasta: b.hasta });
  return c.json({ ok: true, lat, lng });
});
// Técnicos que trabajaron en WFM (últimos 14 días) en una ciudad distinta a la de su domicilio y sin traslado vigente
app.get('/api/traslados/sugeridos', requiere('SUPERVISOR'), async c => {
  const hoy = ahoraChile().fecha, desde = sumarDias(hoy, -14);
  const tec = (await c.env.DB.prepare('SELECT nombre,recurso_id,ciudad FROM tecnicos WHERE activo=1').all<Record<string, any>>()).results;
  const porRid = new Map(tec.filter(t => t.recurso_id).map(t => [String(t.recurso_id), t])), porNom = new Map(tec.map(t => [t.nombre, t]));
  const vig = new Set((await c.env.DB.prepare(`SELECT tecnico FROM traslados WHERE desde<=?1 AND (hasta IS NULL OR hasta='' OR hasta>=?1)`).bind(hoy).all<{ tecnico: string }>()).results.map(x => x.tecnico));
  const h = (await c.env.DB.prepare(`SELECT recurso_id, tecnico, zona, comuna, COUNT(*) n, MAX(fecha_agenda) ultima FROM ordenes
    WHERE fecha_agenda>=? AND (recurso_id<>'' OR tecnico<>'') GROUP BY recurso_id, tecnico, zona, comuna`).bind(desde).all<Record<string, any>>()).results;
  const acc = new Map<string, { tecnico: string; domicilio: string; ciudad: string; ordenes: number; ultima: string }>();
  for (const x of h) {
    const t = (x.recurso_id && porRid.get(String(x.recurso_id))) || porNom.get(norm(x.tecnico || ''));
    const ciu = ciudadDe(x.zona, x.comuna);
    if (!t || !ciu || !t.ciudad || ciu === t.ciudad || vig.has(t.nombre)) continue;
    const c1 = CIUDADES.find(z => z.id === t.ciudad)?.centro, c2 = CIUDADES.find(z => z.id === ciu)?.centro;
    if (c1 && c2 && km(c1, c2) < 40) continue; // ciudades vecinas (p. ej. Iquique y Alto Hospicio): no es traslado
    const k = t.nombre + '|' + ciu, a = acc.get(k) ?? { tecnico: t.nombre, domicilio: t.ciudad, ciudad: ciu, ordenes: 0, ultima: '' };
    a.ordenes += x.n; if (x.ultima > a.ultima) a.ultima = x.ultima; acc.set(k, a);
  }
  return c.json([...acc.values()].sort((a, b) => b.ultima.localeCompare(a.ultima) || b.ordenes - a.ordenes));
});
app.delete('/api/traslados/:id', requiere('SUPERVISOR'), async c => {
  await c.env.DB.prepare('DELETE FROM traslados WHERE id=?').bind(c.req.param('id')).run();
  await audit(c.env, c.get('u'), 'BORRAR_TRASLADO', null, { id: c.req.param('id') });
  return c.json({ ok: true });
});

// ---------- Carga futura (pasado mañana en adelante): no entra en la Bandeja; el despacho puede adelantar actividades ----------
const DIAS_FUTURO = 6;
async function zonaUsuario(env: Env, u: Usuario) {
  if (u.rol === 'DESPACHADOR') return (await env.DB.prepare('SELECT zona FROM despachos WHERE nombre=?').bind(u.despacho ?? '-').first<{ zona: string }>())?.zona ?? '-';
  return u.zona;
}
// ---------- Adjuntos de confirmación (imagen WhatsApp / audio llamada) ----------
const MAX_ADJ = { IMAGEN: 8 * 1024 * 1024, AUDIO: 25 * 1024 * 1024 };
const MAX_ADJ_ORDEN = 6;
// Tipos permitidos (lista cerrada): el tipo que se guarda y se sirve sale de aquí, nunca del navegador del usuario
const MIME_IMG: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif' };
const MIME_AUDIO: Record<string, string> = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/opus',
  amr: 'audio/amr', '3gp': 'audio/3gpp', webm: 'audio/webm', mp4: 'audio/mp4', wma: 'audio/x-ms-wma' };
const SEGUROS = new Set([...Object.values(MIME_IMG), ...Object.values(MIME_AUDIO)]);
function mimeSeguro(tipo: 'IMAGEN' | 'AUDIO', mime: string, nombre: string): string | null {
  const tabla = tipo === 'IMAGEN' ? MIME_IMG : MIME_AUDIO, m = mime.toLowerCase().split(';')[0].trim();
  if (Object.values(tabla).includes(m)) return m;
  if (tipo === 'AUDIO' && (m === 'video/mp4' || m === 'video/3gpp')) return m === 'video/mp4' ? 'audio/mp4' : 'audio/3gpp';
  const ext = (nombre.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();
  // Solo se confía en la extensión si el navegador no informó tipo o informó uno genérico
  if ((!m || m === 'application/octet-stream') && tabla[ext]) return tabla[ext];
  return null;
}
async function puedeVerOrden(env: Env, u: Usuario, o: Record<string, unknown>) {
  if (u.rol === 'ADMIN') return true;
  if (u.rol === 'SUPERVISOR') return !u.zona || o.zona === u.zona;
  if (o.despacho === u.despacho) return true;
  return !o.despacho && String(o.fecha_agenda) > manana() && o.zona === await zonaUsuario(env, u);
}
const b64 = (u8: Uint8Array) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
app.post('/api/ordenes/:id/adjuntos', async c => {
  const u = c.get('u'), id = c.req.param('id');
  const o = await c.env.DB.prepare('SELECT * FROM ordenes WHERE id_ofsc=?').bind(id).first<Record<string, unknown>>();
  if (!o) return c.json({ error: 'Orden no encontrada' }, 404);
  if (!(await puedeVerOrden(c.env, u, o))) return c.json({ error: 'La orden no está en tu bandeja' }, 403);
  const form = await c.req.formData();
  const f = form.get('archivo') as unknown as File | null, tipo = String(form.get('tipo') || '') as 'IMAGEN' | 'AUDIO';
  if (!f || typeof f === 'string' || !f.size) return c.json({ error: 'Falta el archivo' }, 400);
  if (tipo !== 'IMAGEN' && tipo !== 'AUDIO') return c.json({ error: 'Tipo de adjunto no válido' }, 400);
  const nombre = (f.name || 'archivo').substring(0, 120), mime = mimeSeguro(tipo, f.type || '', nombre);
  if (!mime) return c.json({ error: tipo === 'IMAGEN' ? 'El archivo debe ser una imagen (JPG, PNG, WEBP, GIF o HEIC)' : 'El archivo debe ser un audio (MP3, M4A, OGG, OPUS, WAV, AMR…)' }, 400);
  if (f.size > MAX_ADJ[tipo]) return c.json({ error: `El archivo supera ${MAX_ADJ[tipo] / 1048576} MB` }, 400);
  const n = await c.env.DB.prepare('SELECT COUNT(*) n FROM adjuntos WHERE id_ofsc=?').bind(id).first<{ n: number }>();
  if ((n?.n ?? 0) >= MAX_ADJ_ORDEN) return c.json({ error: `La orden ya tiene ${MAX_ADJ_ORDEN} respaldos; no se pueden agregar más.` }, 400);
  const datos = new Uint8Array(await f.arrayBuffer());
  const almacen = c.env.ADJUNTOS ? 'R2' : 'D1', clave = almacen === 'R2' ? `adjuntos/${id}/${Date.now()}-${nombre.replace(/[^\w.-]+/g, '_')}` : null;
  const a = await c.env.DB.prepare(`INSERT INTO adjuntos (id_ofsc,tipo,nombre,mime,bytes,almacen,clave,usuario) VALUES (?,?,?,?,?,?,?,?) RETURNING id`)
    .bind(id, tipo, nombre, mime, f.size, almacen, clave, u.email).first<{ id: number }>();
  if (almacen === 'R2') await c.env.ADJUNTOS!.put(clave!, datos, { httpMetadata: { contentType: mime } });
  else {
    const PARTE = 900 * 1024, lote: D1PreparedStatement[] = [];
    for (let i = 0, n = 0; i < datos.length; i += PARTE, n++) lote.push(c.env.DB.prepare('INSERT INTO adjuntos_partes (adjunto_id,n,datos) VALUES (?,?,?)').bind(a!.id, n, b64(datos.subarray(i, i + PARTE))));
    for (const st of lote) await st.run();
  }
  await audit(c.env, u, 'ADJUNTO', id, { tipo, nombre, bytes: f.size });
  return c.json({ id: a!.id, tipo, nombre, bytes: f.size });
});
app.get('/api/ordenes/:id/adjuntos', async c => {
  const u = c.get('u'), id = c.req.param('id');
  const o = await c.env.DB.prepare('SELECT * FROM ordenes WHERE id_ofsc=?').bind(id).first<Record<string, unknown>>();
  if (!o || !(await puedeVerOrden(c.env, u, o))) return c.json({ error: 'Orden no encontrada' }, 404);
  return c.json((await c.env.DB.prepare('SELECT id,tipo,nombre,mime,bytes,usuario,creado FROM adjuntos WHERE id_ofsc=? ORDER BY id DESC').bind(id).all()).results);
});
app.get('/api/adjuntos/:aid', async c => {
  const u = c.get('u');
  const a = await c.env.DB.prepare('SELECT * FROM adjuntos WHERE id=?').bind(c.req.param('aid')).first<Record<string, any>>();
  if (!a) return c.json({ error: 'No encontrado' }, 404);
  const o = await c.env.DB.prepare('SELECT * FROM ordenes WHERE id_ofsc=?').bind(a.id_ofsc).first<Record<string, unknown>>();
  if (!o || !(await puedeVerOrden(c.env, u, o))) return c.json({ error: 'No encontrado' }, 404);
  // Adjuntos antiguos con un tipo fuera de la lista se descargan como archivo, nunca se abren como página
  const seguro = SEGUROS.has(String(a.mime || ''));
  const h = { 'content-type': seguro ? a.mime : 'application/octet-stream', 'content-disposition': `${seguro ? 'inline' : 'attachment'}; filename="${String(a.nombre).replace(/[^\w.\- ]+/g, '_')}"`,
    'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" };
  if (a.almacen === 'R2') { const obj = await c.env.ADJUNTOS?.get(a.clave); return obj ? new Response(obj.body, { headers: h }) : c.json({ error: 'Archivo no disponible' }, 404); }
  const partes = (await c.env.DB.prepare('SELECT datos FROM adjuntos_partes WHERE adjunto_id=? ORDER BY n').bind(a.id).all<{ datos: string }>()).results;
  const trozos = partes.map(p => Uint8Array.from(atob(p.datos), ch => ch.charCodeAt(0)));
  const out = new Uint8Array(trozos.reduce((t, x) => t + x.length, 0)); let k = 0; for (const t of trozos) { out.set(t, k); k += t.length; }
  return new Response(out, { headers: h });
});

// Órdenes que cayeron para HOY y siguen pendientes (alerta visual para el despacho)
app.get('/api/alertas', async c => {
  const u = c.get('u'), hoy = ahoraChile().fecha;
  let sql = `SELECT despacho, COUNT(*) n FROM ordenes WHERE fecha_agenda=? AND tipo_carga='MISMO DIA' AND estado_coord='PENDIENTE' AND en_wfm=1 AND retirada=0 AND ${SQL_INSTALACION}`;
  const args: unknown[] = [hoy];
  if (u.rol === 'DESPACHADOR') { sql += ' AND despacho=?'; args.push(u.despacho ?? '-'); }
  else if (u.zona) { sql += ' AND zona=?'; args.push(u.zona); }
  const r = (await c.env.DB.prepare(sql + ' GROUP BY despacho').bind(...args).all<{ despacho: string | null; n: number }>()).results;
  return c.json({ hoy, total: r.reduce((t, x) => t + x.n, 0), porDespacho: r });
});
app.get('/api/futura/resumen', async c => {
  const u = c.get('u'), z = await zonaUsuario(c.env, u);
  let sql = `SELECT fecha_agenda fecha, COUNT(*) total, SUM(estado_coord='PENDIENTE') pendientes, SUM(estado_coord<>'PENDIENTE') gestionadas
    FROM ordenes WHERE fecha_agenda>? AND en_wfm=1 AND retirada=0 AND ${SQL_INSTALACION}`;
  const args: unknown[] = [manana()];
  if (z) { sql += ' AND zona=?'; args.push(z); }
  if (u.rol === 'DESPACHADOR') { sql += ' AND (despacho IS NULL OR despacho=?)'; args.push(u.despacho ?? '-'); }
  const r = await c.env.DB.prepare(sql + ' GROUP BY fecha_agenda ORDER BY fecha_agenda').bind(...args).all();
  return c.json({ desde: sumarDias(manana(), 1), hasta: sumarDias(manana(), DIAS_FUTURO), dias: r.results });
});
app.get('/api/futura', async c => {
  const u = c.get('u'), z = await zonaUsuario(c.env, u), fecha = c.req.query('fecha') || sumarDias(manana(), 1);
  if (fecha <= manana()) return c.json({ error: 'La carga futura parte pasado mañana' }, 400);
  let sql = `SELECT o.*, (SELECT COUNT(*) FROM adjuntos a WHERE a.id_ofsc=o.id_ofsc) adjuntos FROM ordenes o WHERE fecha_agenda=? AND retirada=0 AND ${SQL_INSTALACION}`;
  const args: unknown[] = [fecha];
  if (z) { sql += ' AND zona=?'; args.push(z); }
  if (u.rol === 'DESPACHADOR') { sql += ' AND (despacho IS NULL OR despacho=?) AND estado_coord NOT IN (SELECT nombre FROM estados_coord WHERE ocultar_despachador=1)'; args.push(u.despacho ?? '-'); }
  return c.json((await c.env.DB.prepare(sql + ' ORDER BY zona, comuna, bloque').bind(...args).all()).results);
});

async function ordenesCiudad(env: Env, fecha: string, ciudad: string) {
  const r = await env.DB.prepare(`SELECT id_ofsc,tipo_actividad,bloque,comuna,direccion,zona,despacho,estado_coord,tecnico,recurso,lat,lng,duracion_min,retirada,en_wfm
    FROM ordenes WHERE fecha_agenda=? ${ciudad === 'RM' ? "AND zona='RM'" : "AND zona='NORTE'"}`).bind(fecha).all<Record<string, any>>();
  return r.results.filter(o => ciudadDe(o.zona, o.comuna) === ciudad);
}

app.get('/api/mapa', async c => {
  const u = c.get('u'), fecha = c.req.query('fecha') || manana(), ciudad = c.req.query('ciudad') || 'RM';
  const z = await zonaUsuario(c.env, u);
  if (z && (ciudad === 'RM' ? 'RM' : 'NORTE') !== z) return c.json({ error: `Solo puedes ver el mapa de la zona ${z}` }, 403);
  let ords = await ordenesCiudad(c.env, fecha, ciudad);
  // El despachador ve sus órdenes y las aún sin asignar de su zona (no las de otros despachos)
  if (u.rol === 'DESPACHADOR') ords = ords.filter(o => !o.despacho || o.despacho === u.despacho);
  const tec = NIVEL[u.rol] >= 2 ? (await tecnicosCiudad(c.env, ciudad, fecha)).tecnicos : [];
  return c.json({ ciudades: CIUDADES, ciudad, ordenes: ords, tecnicos: tec });
});

// Contador de distancias: recorrido por calles entre los ID OFSC en el orden dado
app.post('/api/distancias', async c => {
  const { ids } = await c.req.json<{ ids: string[] }>();
  const lista = [...new Set((ids || []).map(x => String(x).trim()).filter(Boolean))].slice(0, 25);
  if (lista.length < 2) return c.json({ error: 'Ingresa al menos 2 ID OFSC' }, 400);
  const r = await c.env.DB.prepare(`SELECT id_ofsc,direccion,comuna,lat,lng,zona,despacho,fecha_agenda FROM ordenes WHERE id_ofsc IN (${lista.map(() => '?').join(',')})`).bind(...lista).all<Record<string, any>>();
  const z = await zonaUsuario(c.env, c.get('u'));
  const por = new Map(r.results.filter(o => !z || o.zona === z).map(o => [o.id_ofsc, { id_ofsc: o.id_ofsc, direccion: o.direccion, comuna: o.comuna, lat: o.lat, lng: o.lng }]));
  const faltan = lista.filter(id => !por.get(id)?.lat);
  if (faltan.length) return c.json({ error: `Sin ubicación en WFM: ${faltan.join(', ')}` }, 400);
  const pts = lista.map(id => [por.get(id)!.lat, por.get(id)!.lng] as [number, number]);
  const rec = await recorrido(pts);
  return c.json({ puntos: lista.map(id => por.get(id)), ...rec, total_km: Math.round(rec.tramos.reduce((t, x) => t + x.km, 0) * 10) / 10, total_min: rec.tramos.reduce((t, x) => t + x.min, 0) });
});

// Propuesta de rutas por técnico para una ciudad y fecha
app.get('/api/rutas', requiere('SUPERVISOR'), async c => {
  const fecha = c.req.query('fecha') || manana(), ciudad = c.req.query('ciudad') || 'RM';
  const zf = zonaFija(c.get('u')); if (zf && (ciudad === 'RM' ? 'RM' : 'NORTE') !== zf) return c.json({ error: `Solo puedes ver rutas de la zona ${zf}` }, 403);
  const minimo = Math.max(1, Number(c.req.query('minimo') || 4));
  const fuera = new Set((await estadosDB(c.env)).todos.filter(e => e.fuera_ruta).map(e => e.nombre));
  const todas = (await ordenesCiudad(c.env, fecha, ciudad)).filter(o => o.en_wfm && !o.retirada && !fuera.has(o.estado_coord));
  const ords = todas.filter(o => o.lat != null && o.lng != null) as unknown as (OrdenRuta & Record<string, any>)[];
  const { tecnicos: tecs, sinDomicilio: sinTec } = await tecnicosCiudad(c.env, ciudad, fecha);
  const m = await matrizViaje([...tecs.map(t => [t.lat, t.lng] as [number, number]), ...ords.map(o => [o.lat, o.lng] as [number, number])]);
  const p = proponerRutas(tecs, ords.map(o => ({ ...o, duracion: o.duracion_min })), m, { minimo });
  return c.json({ fecha, ciudad, fuente: m.fuente, ...p, tecnicos: tecs, ordenes: ords,
    sin_ubicacion: todas.filter(o => o.lat == null).map(o => o.id_ofsc), tecnicos_sin_domicilio: sinTec });
});

// Horarios de despacho (rotación semanal: APERTURA / CIERRE / COMPLETO / LIBRE / VAC / DSO)
app.get('/api/horarios', async c => {
  const desde = c.req.query('desde') || ahoraChile().fecha, hasta = c.req.query('hasta') || desde;
  return c.json((await c.env.DB.prepare('SELECT * FROM horarios WHERE fecha BETWEEN ? AND ? ORDER BY fecha, despacho').bind(desde, hasta).all()).results);
});
app.put('/api/horarios', requiere('SUPERVISOR'), async c => {
  const filas = await c.req.json<{ despacho: string; fecha: string; turno: string }[]>();
  const st = c.env.DB.prepare('INSERT OR REPLACE INTO horarios (despacho,fecha,turno) VALUES (?,?,?)');
  const lote = filas.filter(f => f.despacho && /^\d{4}-\d{2}-\d{2}$/.test(f.fecha) && f.turno).map(f => st.bind(f.despacho, f.fecha, f.turno.toUpperCase()));
  for (let i = 0; i < lote.length; i += 50) await c.env.DB.batch(lote.slice(i, i + 50));
  await audit(c.env, c.get('u'), 'HORARIOS', null, { filas: lote.length });
  return c.json({ guardados: lote.length });
});

async function invitar(env: Env, email: string, quien: Usuario) {
  const u = await env.DB.prepare('SELECT email,nombre,rol FROM usuarios WHERE email=?').bind(email).first<{ email: string; nombre: string; rol: string }>();
  if (!u) throw new Error('Usuario no encontrado');
  await enviarCorreo(env, [u.email], 'Invitación a la Plataforma de Despacho BIO', htmlInvitacion(u.nombre, u.rol, env.APP_URL, quien.nombre));
  await audit(env, quien, 'INVITACION', null, { email: u.email });
}
app.post('/api/usuarios/:email/invitar', requiere('ADMIN'), async c => {
  try { await invitar(c.env, c.req.param('email'), c.get('u')); return c.json({ ok: true }); }
  catch (e) { return c.json({ error: (e as Error).message }, 400); }
});
app.get('/api/estado', requiere('SUPERVISOR'), c => c.json({ correo: correoListo(c.env), robot: !!(c.env.WFM_USUARIO && c.env.WFM_CLAVE) }));

// ---------- Dashboard ----------
async function resumen(env: Env, desde: string, hasta: string, zona: string) {
  const agendadas = new Set((await estadosDB(env)).todos.filter(e => e.agendada).map(e => e.nombre));
  const r = await env.DB.prepare(`SELECT fecha_agenda, zona, despacho, estado_coord, retirada, estado_final, tipo_actividad
    FROM ordenes WHERE fecha_agenda BETWEEN ? AND ? AND en_wfm=1 ${zona ? 'AND zona=?' : ''}`).bind(...(zona ? [desde, hasta, zona] : [desde, hasta]))
    .all<{ fecha_agenda: string; zona: string; despacho: string | null; estado_coord: string; retirada: number; estado_final: string | null; tipo_actividad: string }>();
  const est = (o: { retirada: number; estado_coord: string }) => (o.retirada ? 'RETIRADA DE BANDEJA' : o.estado_coord);
  const porEstado: Record<string, number> = {}, porTipo: Record<string, number> = {}, porFecha: Record<string, Record<string, number>> = {};
  const desp: Record<string, { total: number; agendadas: number; no_agendadas: number; finalizadas: number; fin_agendadas: number; no_realizadas: number; sin_cierre: number; estados: Record<string, number> }> = {};
  // El despacho gestiona solo instalaciones: estados, despachos y efectividad se cuentan sobre instalaciones (igual que la Bandeja)
  let total = 0;
  for (const o of r.results) {
    porTipo[o.tipo_actividad || 'Sin tipo'] = (porTipo[o.tipo_actividad || 'Sin tipo'] ?? 0) + 1;
    if (!esInstalacion(o.tipo_actividad)) continue;
    total++;
    const e = est(o);
    porEstado[e] = (porEstado[e] ?? 0) + 1;
    (porFecha[o.fecha_agenda] ??= {})[e] = (porFecha[o.fecha_agenda][e] ?? 0) + 1;
    const d = (desp[o.despacho || 'Sin despacho'] ??= { total: 0, agendadas: 0, no_agendadas: 0, finalizadas: 0, fin_agendadas: 0, no_realizadas: 0, sin_cierre: 0, estados: {} });
    d.total++; d.estados[e] = (d.estados[e] ?? 0) + 1;
    const ag = !o.retirada && (agendadas.has(o.estado_coord) || esAgendada(o.estado_coord));
    if (ag) d.agendadas++; else d.no_agendadas++;
    if (esFinalizada(o.estado_final)) { d.finalizadas++; if (ag) d.fin_agendadas++; }
    else if (esCerrada(o.estado_final)) d.no_realizadas++;
    else d.sin_cierre++;
  }
  return { desde, hasta, zona, total, porEstado, porTipo, porFecha, despachos: desp };
}
app.get('/api/dashboard', requiere('SUPERVISOR'), async c => {
  const u = c.get('u');
  const desde = c.req.query('desde') || manana(), hasta = c.req.query('hasta') || desde;
  if (!rangoValido(desde, hasta)) return c.json({ error: `Rango de fechas no válido (máximo ${MAX_DIAS_RANGO} días)` }, 400);
  return c.json(await resumen(c.env, desde, hasta, u.zona || c.req.query('zona') || ''));
});

// Monitor: estado de la descarga WFM y cifras clave (mañana y cierre de ayer)
app.get('/api/monitor', requiere('SUPERVISOR'), async c => {
  const u = c.get('u'), zona = u.zona || c.req.query('zona') || '';
  const hoy = ahoraChile(), ayer = sumarDias(hoy.fecha, -1);
  const [rob, err, man, ay] = await Promise.all([
    c.env.DB.prepare(`SELECT * FROM cargas WHERE origen='ROBOT' AND estado='OK' ORDER BY id DESC LIMIT 1`).first(),
    c.env.DB.prepare(`SELECT * FROM cargas WHERE estado='ERROR' ORDER BY id DESC LIMIT 1`).first(),
    resumen(c.env, manana(), manana(), zona), resumen(c.env, ayer, ayer, zona),
  ]);
  const tot = (r: Awaited<ReturnType<typeof resumen>>) => Object.values(r.despachos).reduce((t, x) => {
    for (const k of Object.keys(x) as (keyof typeof x)[]) if (typeof x[k] === 'number') (t as any)[k] = ((t as any)[k] || 0) + (x[k] as number);
    return t;
  }, {} as Record<string, number>);
  const horas = [8, 10, 12, 14, 16, 18];
  const h = Math.floor(hoy.minutos / 60);
  const prox = horas.find(x => x > h || (x === h && hoy.minutos % 60 < 30));
  // Mismas tarjetas que la Bandeja: Instalaciones = Por gestionar + Ya gestionadas + Sin contacto + Adelantadas
  const pe = man.porEstado, pg = pe['PENDIENTE'] || 0, sc = pe['SIN CONTACTO'] || 0, ad = pe['ADELANTA'] || 0;
  const tarjetas = { instalaciones: man.total, por_gestionar: pg, ya_gestionadas: man.total - pg - sc - ad, sin_contacto: sc, adelantadas: ad, sin_despacho: man.despachos['Sin despacho']?.total || 0 };
  const mismoDia = await c.env.DB.prepare(`SELECT COUNT(*) n FROM ordenes WHERE fecha_agenda=? AND tipo_carga='MISMO DIA' AND estado_coord='PENDIENTE' AND en_wfm=1 AND retirada=0 AND ${SQL_INSTALACION} ${zona ? 'AND zona=?' : ''}`)
    .bind(...(zona ? [hoy.fecha, zona] : [hoy.fecha])).first<{ n: number }>();
  return c.json({
    tarjetas, mismoDia: mismoDia?.n || 0,
    ahora: hoy, zona, zonaFija: u.zona || '', robot: !!(c.env.WFM_USUARIO && c.env.WFM_CLAVE), ultima: rob, error: err,
    proxima: prox !== undefined ? `hoy ${String(prox).padStart(2, '0')}:00` : 'mañana 08:00',
    manana: { fecha: manana(), ...tot(man), porEstado: man.porEstado },
    ayer: { fecha: ayer, ...tot(ay) },
    despachosAyer: Object.entries(ay.despachos).map(([n, x]) => ({ n, ...x, estados: undefined })),
  });
});

app.post('/api/robot/cierre', requiere('ADMIN'), async c => {
  const { fecha } = await c.req.json<{ fecha?: string }>().catch(() => ({ fecha: undefined }));
  const f = fecha || sumarDias(ahoraChile().fecha, -1);
  try {
    let n = 0;
    for (const a of await descargarWFM(c.env, f)) n += await registrarCierre(c.env, leerEstados(a.filas));
    return c.json({ fecha: f, cierres: n });
  } catch (e) { return c.json({ error: String((e as Error).message || e) }, 500); }
});

// Ejecutar a mano el borrado por retención (además corre solo cada día a las 03:00)
app.post('/api/retencion', requiere('ADMIN'), async c => c.json(await purgarDatosPersonales(c.env)));
app.get('/api/auditoria', requiere('ADMIN'), async c =>
  c.json((await c.env.DB.prepare('SELECT * FROM auditoria ORDER BY id DESC LIMIT 200').all()).results));

// ---------- Robot WFM ----------
async function correrRobot(env: Env, quien: string) {
  const fecha = manana();
  try {
    const hoy = ahoraChile().fecha, ayer = sumarDias(hoy, -1);
    const futuras = Array.from({ length: DIAS_FUTURO }, (_, i) => sumarDias(fecha, i + 1));
    // agenda de mañana + carga futura (una semana) + cierre de ayer, en una sola sesión
    // + órdenes que caen para HOY (la agenda sigue abierta): se reparten y se avisan al despacho
    const todos = await descargarWFM(env, hoy, fecha, ...futuras, ayer);
    const archivos = todos.filter(a => a.fecha === fecha);
    let leidas = 0, desc = 0; const acts = [];
    for (const a of todos.filter(x => x.fecha !== ayer)) {
      const r = leerExport(a.filas); leidas += r.filas; desc += r.descartadas;
      const zona = /NORTE/i.test(a.nombre) ? 'NORTE' as const : 'RM' as const;  // la zona la define el grupo WFM del archivo
      acts.push(...r.actividades.filter(x => x.fecha_agenda === a.fecha).map(x => ({ ...x, zona })));
    }
    const res = await ingresarCarga(env, 'ROBOT', archivos.length, leidas, desc, acts, quien);
    await guardarColumnas(env, archivos).catch(() => undefined);
    let cierres = 0;
    for (const a of todos.filter(x => x.fecha === fecha || x.fecha === hoy)) cierres += await registrarCierre(env, leerEstados(a.filas));
    // Cierre del día anterior (finalizadas / no realizadas) para medir efectividad
    for (const a of todos.filter(x => x.fecha === ayer)) cierres += await registrarCierre(env, leerEstados(a.filas));
    await env.DB.prepare('UPDATE cargas SET detalle=? WHERE id=?').bind(`Cierres WFM registrados: ${cierres}`, res.id).run();
    return { ...res, cierres };
  } catch (e) {
    await registrarError(env, 'ROBOT', String((e as Error).stack || e));
    throw e;
  }
}

/** Guarda los encabezados del export WFM (para mapear ubicación, duración y horarios). */
async function guardarColumnas(env: Env, archivos: { nombre: string; filas: Celda[][] }[]) {
  const VER = /coord|latit|longit|geo|duraci|inicio|fin|hora|ventana|viaje|recurso|tecnico|técnico|secuen|posici/i;
  const lote: D1PreparedStatement[] = [];
  for (const a of archivos) {
    const grupo = a.nombre.replace(/_\d{4}-\d{2}-\d{2}.*$/, '');
    lote.push(env.DB.prepare('DELETE FROM wfm_columnas WHERE archivo=?').bind(grupo));
    const [cab = [], ...filas] = a.filas;
    cab.forEach((h, i) => {
      const nombre = String(h ?? '').trim(); if (!nombre) return;
      const llenas = filas.filter(f => f[i] != null && String(f[i]).trim() !== '').length;
      const ej = VER.test(nombre) ? String(filas.find(f => f[i] != null && String(f[i]).trim() !== '')?.[i] ?? '').substring(0, 60) : null;
      lote.push(env.DB.prepare('INSERT INTO wfm_columnas (archivo,idx,nombre,llenas,ejemplo) VALUES (?,?,?,?,?)').bind(grupo, i, nombre, llenas, ej));
    });
  }
  for (let i = 0; i < lote.length; i += 80) await env.DB.batch(lote.slice(i, i + 80));
}

/** Descarga programada: si falla reintenta una vez a los 2 minutos y, si vuelve a fallar, avisa por correo a los administradores. */
async function robotProgramado(env: Env) {
  if (!env.WFM_USUARIO || !env.WFM_CLAVE) { await registrarError(env, 'ROBOT', 'Faltan los secretos WFM_USUARIO y WFM_CLAVE'); return; }
  let ultimo: unknown;
  for (let intento = 1; intento <= 2; intento++) {
    try { await correrRobot(env, 'robot'); return; }
    catch (e) { ultimo = e; if (intento === 1) await new Promise(r => setTimeout(r, 120_000)); }
  }
  if (!correoListo(env)) return;
  const admins = (await env.DB.prepare(`SELECT email FROM usuarios WHERE rol='ADMIN' AND activo=1`).all<{ email: string }>()).results.map(r => r.email);
  if (admins.length) await enviarCorreo(env, admins, '⚠ Falló la descarga automática de WFM',
    `<p>La descarga de la agenda de mañana desde WFM falló dos veces seguidas (${ahoraChile().hora} hora Chile).</p><p>Error: ${String((ultimo as Error)?.message ?? ultimo).replace(/</g, '&lt;')}</p><p>Puedes subir el export a mano en <a href="${env.APP_URL}/#cargas">Cargas WFM</a>. El robot volverá a intentar en la próxima hora programada.</p>`).catch(() => undefined);
}

export default {
  fetch: app.fetch,
  // Cron cada hora en UTC; aquí se filtra a 08, 10, 12, 14, 16 y 18 h de Chile (cubre horario de verano e invierno).
  async scheduled(_ev: ScheduledController, env: Env, ctx: ExecutionContext) {
    // 03:00 hora Chile: borrado de datos personales con más de 120 días (retención)
    if (tocaDescarga(new Date(), [3])) { ctx.waitUntil(purgarDatosPersonales(env).catch(e => registrarError(env, 'RETENCION', String((e as Error).stack || e)))); return; }
    if (!tocaDescarga()) return;
    ctx.waitUntil(robotProgramado(env));
  },
} satisfies ExportedHandler<Env>;
