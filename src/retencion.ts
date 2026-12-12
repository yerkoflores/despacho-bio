// Retención de datos personales (Ley 21.719): a los 120 días de la fecha de agenda se borran
// nombre, RUT, teléfono, correo, dirección, coordenadas, observaciones y respaldos (imagen/audio) de la orden.
// Se conserva lo necesario para indicadores: ID OFSC, tipo, comuna, zona, despacho, estados y fechas.
import type { Env } from './env';
import { ahoraChile, sumarDias } from './logic';

export const DIAS_RETENCION = 120;
const LOTE = 200;

export interface ResultadoPurga { limite: string; ordenes: number; adjuntos: number; historial: number; auditoria: number }

export async function purgarDatosPersonales(env: Env, hoy = ahoraChile().fecha): Promise<ResultadoPurga> {
  const db = env.DB, limite = sumarDias(hoy, -DIAS_RETENCION);   // se borra todo lo agendado ANTES de esta fecha
  const res: ResultadoPurga = { limite, ordenes: 0, adjuntos: 0, historial: 0, auditoria: 0 };

  // 1) Respaldos (imagen/audio) de órdenes vencidas, por lotes
  for (;;) {
    const adj = (await db.prepare(`SELECT a.id, a.almacen, a.clave FROM adjuntos a JOIN ordenes o ON o.id_ofsc=a.id_ofsc WHERE o.fecha_agenda < ? LIMIT ${LOTE}`)
      .bind(limite).all<{ id: number; almacen: string; clave: string | null }>()).results;
    if (!adj.length) break;
    const r2 = adj.filter(a => a.almacen === 'R2' && a.clave).map(a => a.clave!);
    if (r2.length && env.ADJUNTOS) await env.ADJUNTOS.delete(r2);
    const ids = adj.map(a => a.id), ph = ids.map(() => '?').join(',');
    await db.batch([
      db.prepare(`DELETE FROM adjuntos_partes WHERE adjunto_id IN (${ph})`).bind(...ids),
      db.prepare(`DELETE FROM adjuntos WHERE id IN (${ph})`).bind(...ids),
    ]);
    res.adjuntos += ids.length;
  }

  // 2) Datos del cliente en la orden
  const o = await db.prepare(`UPDATE ordenes SET cliente='', rut='', telefono='', correo='', direccion='', lat=NULL, lng=NULL,
      obs_wfm='', observaciones='', motivo_retiro=NULL, anonimizada=1 WHERE fecha_agenda < ? AND anonimizada=0`).bind(limite).run();
  res.ordenes = o.meta.changes ?? 0;

  // 3) Observaciones libres del historial de estados (pueden traer datos del cliente)
  const h = await db.prepare(`UPDATE cambios_estado SET observaciones=NULL WHERE fecha_agenda < ? AND observaciones IS NOT NULL`).bind(limite).run();
  res.historial = h.meta.changes ?? 0;

  // 4) Auditoría: el detalle de las ediciones de órdenes guarda lo que se escribió; se vacía pasado el plazo
  const a = await db.prepare(`UPDATE auditoria SET detalle=NULL WHERE ts < ? AND id_ofsc IS NOT NULL AND detalle IS NOT NULL`).bind(`${limite} 00:00:00`).run();
  res.auditoria = a.meta.changes ?? 0;

  if (res.ordenes || res.adjuntos || res.historial || res.auditoria)
    await db.prepare('INSERT INTO auditoria (usuario,accion,detalle) VALUES (?,?,?)').bind('sistema', 'RETENCION_DATOS', JSON.stringify(res)).run();
  return res;
}
