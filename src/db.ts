// Operaciones sobre D1: ingreso de cargas WFM y reparto.
import type { Env } from './env';
import { ahoraChile, esCerrada, repartir, sumarDias, type Actividad, type ConfigTurno, type Despacho, type EstadoWFM, type Grupo, type OrdenReparto } from './logic';

const CAMPOS_WFM = ['id_externo', 'tipo_actividad', 'fecha_agenda', 'rut', 'trabajo', 'estado_wfm', 'tipo_vivienda',
  'cliente', 'direccion', 'bloque', 'plan', 'zona_trabajo', 'comuna', 'propietario_red', 'telefono', 'correo',
  'recurso', 'tecnico', 'zona', 'lat', 'lng', 'duracion_min', 'recurso_id', 'obs_wfm'] as const;

export interface ResultadoCarga { id: number; leidas: number; nuevas: number; actualizadas: number; descartadas: number; asignadas: number; fechas: string[] }

async function idsExistentes(db: D1Database, ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 90) {
    const parte = ids.slice(i, i + 90);
    const r = await db.prepare(`SELECT id_ofsc FROM ordenes WHERE id_ofsc IN (${parte.map(() => '?').join(',')})`).bind(...parte).all<{ id_ofsc: string }>();
    r.results.forEach(x => out.add(x.id_ofsc));
  }
  return out;
}

/**
 * Crea las actividades nuevas y actualiza en las existentes SOLO los campos que vienen de WFM.
 * Nunca pisa despacho, estado de coordinación, observaciones ni retiro (los trabaja el despacho).
 * Las órdenes de las mismas fechas y zonas que ya no vienen en la descarga quedan con en_wfm=0.
 */
export async function ingresarCarga(env: Env, origen: 'ROBOT' | 'MANUAL', archivos: number, leidas: number,
  descartadas: number, acts: Actividad[], usuario: string): Promise<ResultadoCarga> {
  const db = env.DB;
  const hoy = ahoraChile().fecha;
  const existentes = await idsExistentes(db, acts.map(a => a.id_ofsc));
  const ins = await db.prepare(`INSERT INTO cargas (origen,archivos,leidas,descartadas,estado) VALUES (?,?,?,?, 'EN CURSO') RETURNING id`)
    .bind(origen, archivos, leidas, descartadas).first<{ id: number }>();
  const cargaId = ins!.id;

  const aisladas = new Set((await db.prepare('SELECT comuna FROM reglas_zona WHERE aislada=1').all<{ comuna: string }>()).results.map(r => r.comuna));
  const cols = [...CAMPOS_WFM];
  const sql = `INSERT INTO ordenes (id_ofsc,${cols.join(',')},tipo_carga,aislada,en_wfm,carga_id)
    VALUES (?,${cols.map(() => '?').join(',')},?,?,1,?)
    ON CONFLICT(id_ofsc) DO UPDATE SET ${cols.map(c => `${c}=excluded.${c}`).join(',')},
      en_wfm=1, carga_id=excluded.carga_id, actualizado=datetime('now')`;
  const stmt = db.prepare(sql);
  const lote: D1PreparedStatement[] = acts.map(a => stmt.bind(a.id_ofsc, ...cols.map(c => a[c] ?? (c === 'lat' || c === 'lng' || c === 'duracion_min' ? null : '')),
    a.fecha_agenda > sumarDias(hoy, 1) ? 'FUTURA' : a.fecha_agenda > hoy ? 'DIA SIGUIENTE' : 'MISMO DIA', aisladas.has(a.comuna) ? 1 : 0, cargaId));
  for (let i = 0; i < lote.length; i += 50) await db.batch(lote.slice(i, i + 50));

  // Marcar las que desaparecieron de WFM (mismas fechas y zonas presentes en esta carga)
  const pares = [...new Set(acts.map(a => `${a.fecha_agenda}|${a.zona}`))];
  for (const p of pares) {
    const [f, z] = p.split('|');
    if (f <= hoy) continue;   // las de hoy que ya se iniciaron o cerraron no vienen como pendientes: no se marcan como desaparecidas
    await db.prepare('UPDATE ordenes SET en_wfm=0 WHERE fecha_agenda=? AND zona=? AND (carga_id IS NULL OR carga_id<>?)').bind(f, z, cargaId).run();
  }

  const fechas = [...new Set(acts.map(a => a.fecha_agenda))].filter(Boolean).sort();
  let asignadas = 0;
  // La carga futura (pasado mañana en adelante) no se reparte: queda en Carga futura para adelantar actividades
  for (const f of fechas) if (f <= sumarDias(hoy, 1)) asignadas += await distribuir(env, f, `sistema (carga ${cargaId})`);

  const nuevas = acts.filter(a => !existentes.has(a.id_ofsc)).length;
  const res = { id: cargaId, leidas, nuevas, actualizadas: acts.length - nuevas, descartadas, asignadas, fechas };
  await db.batch([
    db.prepare(`UPDATE cargas SET fecha_agenda=?, nuevas=?, actualizadas=?, asignadas=?, estado='OK' WHERE id=?`)
      .bind(fechas.join(', '), res.nuevas, res.actualizadas, asignadas, cargaId),
    db.prepare('INSERT INTO auditoria (usuario,accion,detalle) VALUES (?,?,?)')
      .bind(usuario, 'CARGA_WFM', JSON.stringify(res)),
  ]);
  return res;
}

export async function registrarError(env: Env, origen: string, detalle: string) {
  await env.DB.prepare(`INSERT INTO cargas (origen,estado,detalle) VALUES (?, 'ERROR', ?)`).bind(origen, detalle.substring(0, 2000)).run();
}

/** Reparte las órdenes sin despacho de una fecha. Devuelve cuántas asignó. */
export async function distribuir(env: Env, fecha: string, usuario: string, zona: string | null = null): Promise<number> {
  const db = env.DB;
  const ahora = ahoraChile();
  // El despacho trabaja HOY la agenda de mañana: los turnos que cuentan son los de hoy.
  const diaTurno = fecha > ahora.fecha ? ahora.fecha : fecha;
  const [ord, desp, tur, cfg, reg, gru] = await db.batch([
    // zona: un supervisor con zona fija reparte solo su zona
    db.prepare('SELECT id_ofsc,zona,comuna,despacho,retirada,tipo_actividad FROM ordenes WHERE fecha_agenda=?1 AND en_wfm=1 AND (?2 IS NULL OR zona=?2)').bind(fecha, zona),
    db.prepare('SELECT nombre,zona,grupo,activo FROM despachos'),
    db.prepare('SELECT despacho,turno FROM horarios WHERE fecha=?').bind(diaTurno),
    db.prepare('SELECT turno,hora_inicio,hora_fin FROM config_turnos'),
    db.prepare('SELECT comuna,grupo FROM reglas_zona'),
    db.prepare('SELECT nombre,zona,por_defecto,activo FROM grupos'),
  ]);
  const turnos = Object.fromEntries((tur.results as { despacho: string; turno: string }[]).map(t => [t.despacho, t.turno]));
  const grupos = Object.fromEntries((reg.results as { comuna: string; grupo: string }[]).map(r => [r.comuna, r.grupo]));
  const asign = repartir(ord.results as unknown as OrdenReparto[], desp.results as unknown as Despacho[], turnos,
    cfg.results as unknown as ConfigTurno[], grupos, ahora.minutos, gru.results as unknown as Grupo[], fecha <= ahora.fecha);
  if (!asign.size) return 0;
  const up = db.prepare(`UPDATE ordenes SET despacho=?, actualizado=datetime('now') WHERE id_ofsc=? AND despacho IS NULL`);
  const lote = [...asign].map(([id, d]) => up.bind(d, id));
  for (let i = 0; i < lote.length; i += 50) await db.batch(lote.slice(i, i + 50));
  await db.prepare('INSERT INTO auditoria (usuario,accion,detalle) VALUES (?,?,?)')
    .bind(usuario, 'DISTRIBUIR', JSON.stringify({ fecha, zona, asignadas: asign.size })).run();
  return asign.size;
}

export const manana = () => sumarDias(ahoraChile().fecha, 1);

/** Guarda el resultado final de WFM (completada, no realizada, cancelada...) en las órdenes que ya existen. */
export async function registrarCierre(env: Env, estados: EstadoWFM[]): Promise<number> {
  const cerr = estados.filter(e => esCerrada(e.estado) && e.fecha);
  if (!cerr.length) return 0;
  const st = env.DB.prepare(`UPDATE ordenes SET estado_final=?, cierre_ts=datetime('now') WHERE id_ofsc=? AND fecha_agenda=?`);
  const lote = cerr.map(e => st.bind(e.estado.toUpperCase(), e.id_ofsc, e.fecha));
  let n = 0;
  for (let i = 0; i < lote.length; i += 50) (await env.DB.batch(lote.slice(i, i + 50))).forEach(r => { n += r.meta.changes ?? 0; });
  return n;
}
