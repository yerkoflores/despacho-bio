import { Hono } from 'hono';
import type { Env } from './env';
import { usuarioDe, type Usuario } from './auth';
import { distribuir, ingresarCarga, manana, registrarError } from './db';
import { ahoraChile, leerExport, tocaDescarga, type Celda } from './logic';
import { descargarWFM } from './robot';

type Ctx = { Bindings: Env; Variables: { u: Usuario } };
const app = new Hono<Ctx>();

const ESTADOS = ['PENDIENTE', 'CONFIRMADA', 'SIN CONTACTO', 'REAGENDA', 'ADELANTA', 'RECHAZA', 'CANCELADA',
  'DIRECCION ERRADA', 'DUPLICADA', 'SIN AGENDA'];
const NIVEL = { DESPACHADOR: 1, SUPERVISOR: 2, ADMIN: 3 } as const;

app.use('/api/*', async (c, next) => {
  const u = await usuarioDe(c.req.raw, c.env);
  if (!u) return c.json({ error: 'Tu correo no tiene acceso. Pide a un administrador que te agregue.' }, 403);
  c.set('u', u);
  await next();
});
const requiere = (rol: keyof typeof NIVEL) => async (c: any, next: () => Promise<void>) => {
  if (NIVEL[(c.get('u') as Usuario).rol] < NIVEL[rol]) return c.json({ error: 'No tienes permiso para esta acción.' }, 403);
  await next();
};
const audit = (env: Env, u: Usuario, accion: string, id: string | null, detalle: unknown) =>
  env.DB.prepare('INSERT INTO auditoria (usuario,accion,id_ofsc,detalle) VALUES (?,?,?,?)').bind(u.email, accion, id, JSON.stringify(detalle)).run();

app.get('/api/me', c => c.json({ ...c.get('u'), hoy: ahoraChile().fecha, manana: manana(), estados: ESTADOS }));

// ---------- Órdenes ----------
app.get('/api/ordenes', async c => {
  const u = c.get('u');
  const fecha = c.req.query('fecha') || manana();
  let sql = 'SELECT * FROM ordenes WHERE fecha_agenda=?';
  const args: unknown[] = [fecha];
  if (u.rol === 'DESPACHADOR') { sql += ' AND despacho=?'; args.push(u.despacho ?? '-'); }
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
  if (u.rol === 'DESPACHADOR' && o.despacho !== u.despacho) return c.json({ error: 'La orden no está en tu bandeja' }, 403);
  if (u.rol === 'SUPERVISOR' && u.zona && o.zona !== u.zona) return c.json({ error: 'La orden es de otra zona' }, 403);
  const set: string[] = [], args: unknown[] = [];
  if (typeof b.estado_coord === 'string' && ESTADOS.includes(b.estado_coord)) { set.push('estado_coord=?'); args.push(b.estado_coord); }
  if (typeof b.observaciones === 'string') { set.push('observaciones=?'); args.push(b.observaciones.substring(0, 1000)); }
  if (b.retirada !== undefined) {
    if (b.retirada && o.tipo_carga !== 'DIA SIGUIENTE') return c.json({ error: 'Solo se retiran de bandeja órdenes de día siguiente' }, 400);
    set.push('retirada=?', 'motivo_retiro=?'); args.push(b.retirada ? 1 : 0, b.retirada ? String(b.motivo_retiro || '') : null);
  }
  if (b.despacho !== undefined) {
    if (NIVEL[u.rol] < 2) return c.json({ error: 'Solo un supervisor puede reasignar' }, 403);
    set.push('despacho=?'); args.push(b.despacho || null);
  }
  if (!set.length) return c.json({ error: 'Nada que actualizar' }, 400);
  await c.env.DB.prepare(`UPDATE ordenes SET ${set.join(',')}, actualizado=datetime('now') WHERE id_ofsc=?`).bind(...args, id).run();
  await audit(c.env, u, 'EDITAR_ORDEN', id, b);
  return c.json(await c.env.DB.prepare('SELECT * FROM ordenes WHERE id_ofsc=?').bind(id).first());
});

app.get('/api/ordenes/:id/historial', async c => {
  const r = await c.env.DB.prepare('SELECT ts,usuario,accion,detalle FROM auditoria WHERE id_ofsc=? ORDER BY id DESC LIMIT 50').bind(c.req.param('id')).all();
  return c.json(r.results);
});

app.post('/api/distribuir', requiere('SUPERVISOR'), async c => {
  const { fecha } = await c.req.json<{ fecha?: string }>().catch(() => ({ fecha: undefined }));
  const n = await distribuir(c.env, fecha || manana(), c.get('u').email);
  return c.json({ asignadas: n });
});

// ---------- Cargas ----------
// Carga manual: la app lee el Excel/CSV en el navegador y envía las filas.
app.post('/api/cargas', requiere('SUPERVISOR'), async c => {
  const b = await c.req.json<{ archivos: { nombre: string; filas: Celda[][] }[] }>();
  let leidas = 0, desc = 0; const acts = [];
  for (const a of b.archivos ?? []) { const r = leerExport(a.filas); leidas += r.filas; desc += r.descartadas; acts.push(...r.actividades); }
  if (!acts.length) return c.json({ error: 'No se encontraron actividades pendientes en los archivos' }, 400);
  return c.json(await ingresarCarga(c.env, 'MANUAL', b.archivos.length, leidas, desc, acts, c.get('u').email));
});
app.get('/api/cargas', async c => c.json((await c.env.DB.prepare('SELECT * FROM cargas ORDER BY id DESC LIMIT 30').all()).results));
app.post('/api/robot', requiere('ADMIN'), async c => {
  try { return c.json(await correrRobot(c.env, c.get('u').email)); }
  catch (e) { return c.json({ error: String((e as Error).message || e) }, 500); }
});

// ---------- Maestros (admin) ----------
const tablas = {
  despachos: { pk: 'nombre', cols: ['nombre', 'zona', 'grupo', 'supervisor', 'activo'] },
  reglas: { tabla: 'reglas_zona', pk: 'comuna', cols: ['comuna', 'grupo', 'aislada'] },
  usuarios: { pk: 'email', cols: ['email', 'nombre', 'rol', 'despacho', 'zona', 'activo'] },
  turnos: { tabla: 'config_turnos', pk: 'turno', cols: ['turno', 'hora_inicio', 'hora_fin'] },
} as Record<string, { tabla?: string; pk: string; cols: string[] }>;

app.get('/api/m/:t', async c => {
  const t = tablas[c.req.param('t')]; if (!t) return c.notFound();
  return c.json((await c.env.DB.prepare(`SELECT * FROM ${t.tabla ?? c.req.param('t')} ORDER BY 1`).all()).results);
});
app.put('/api/m/:t', requiere('ADMIN'), async c => {
  const t = tablas[c.req.param('t')]; if (!t) return c.notFound();
  const row = await c.req.json<Record<string, unknown>>();
  if (!row[t.pk]) return c.json({ error: `Falta ${t.pk}` }, 400);
  const vals = t.cols.map(k => (row[k] === '' ? null : row[k] ?? null));
  await c.env.DB.prepare(`INSERT OR REPLACE INTO ${t.tabla ?? c.req.param('t')} (${t.cols.join(',')}) VALUES (${t.cols.map(() => '?').join(',')})`).bind(...vals).run();
  await audit(c.env, c.get('u'), 'MAESTRO_' + c.req.param('t').toUpperCase(), null, row);
  return c.json({ ok: true });
});
app.delete('/api/m/:t/:pk', requiere('ADMIN'), async c => {
  const t = tablas[c.req.param('t')]; if (!t) return c.notFound();
  await c.env.DB.prepare(`DELETE FROM ${t.tabla ?? c.req.param('t')} WHERE ${t.pk}=?`).bind(c.req.param('pk')).run();
  await audit(c.env, c.get('u'), 'BORRAR_' + c.req.param('t').toUpperCase(), null, { pk: c.req.param('pk') });
  return c.json({ ok: true });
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

app.get('/api/auditoria', requiere('ADMIN'), async c =>
  c.json((await c.env.DB.prepare('SELECT * FROM auditoria ORDER BY id DESC LIMIT 200').all()).results));

// ---------- Robot WFM ----------
async function correrRobot(env: Env, quien: string) {
  const fecha = manana();
  try {
    const archivos = await descargarWFM(env, fecha);
    let leidas = 0, desc = 0; const acts = [];
    for (const a of archivos) { const r = leerExport(a.filas); leidas += r.filas; desc += r.descartadas; acts.push(...r.actividades.filter(x => x.fecha_agenda === fecha)); }
    return await ingresarCarga(env, 'ROBOT', archivos.length, leidas, desc, acts, quien);
  } catch (e) {
    await registrarError(env, 'ROBOT', String((e as Error).stack || e));
    throw e;
  }
}

export default {
  fetch: app.fetch,
  // Cron cada hora en UTC; aquí se filtra a 08, 10, 12, 14, 16 y 18 h de Chile (cubre horario de verano e invierno).
  async scheduled(_ev: ScheduledController, env: Env, ctx: ExecutionContext) {
    if (!tocaDescarga()) return;
    ctx.waitUntil(correrRobot(env, 'robot').catch(() => undefined));
  },
} satisfies ExportedHandler<Env>;
