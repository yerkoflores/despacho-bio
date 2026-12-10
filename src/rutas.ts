// Ciudades, distancias y propuesta de rutas por técnico (lógica pura, probada en test/rutas.test.ts).
import { norm } from './logic';

/** Ciudades donde trabaja BIO y sus comunas. RM agrupa todas las comunas de la zona RM. */
export const CIUDADES: { id: string; nombre: string; comunas: string[]; centro: [number, number]; zoom: number }[] = [
  { id: 'ARICA', nombre: 'Arica', comunas: ['ARICA'], centro: [-18.478, -70.304], zoom: 13 },
  { id: 'IQUIQUE', nombre: 'Iquique', comunas: ['IQUIQUE'], centro: [-20.235, -70.137], zoom: 13 },
  { id: 'ALTO HOSPICIO', nombre: 'Alto Hospicio', comunas: ['ALTO HOSPICIO'], centro: [-20.27, -70.1], zoom: 13 },
  { id: 'POZO ALMONTE', nombre: 'Pozo Almonte', comunas: ['POZO ALMONTE'], centro: [-20.256, -69.786], zoom: 14 },
  { id: 'ANTOFAGASTA', nombre: 'Antofagasta', comunas: ['ANTOFAGASTA'], centro: [-23.63, -70.395], zoom: 12 },
  { id: 'CALAMA', nombre: 'Calama', comunas: ['CALAMA'], centro: [-22.457, -68.925], zoom: 13 },
  { id: 'MEJILLONES', nombre: 'Mejillones', comunas: ['MEJILLONES'], centro: [-23.1, -70.45], zoom: 14 },
  { id: 'TOCOPILLA', nombre: 'Tocopilla', comunas: ['TOCOPILLA'], centro: [-22.09, -70.198], zoom: 14 },
  { id: 'COPIAPO', nombre: 'Copiapó', comunas: ['COPIAPO'], centro: [-27.366, -70.332], zoom: 13 },
  { id: 'VALLENAR', nombre: 'Vallenar', comunas: ['VALLENAR'], centro: [-28.576, -70.759], zoom: 14 },
  { id: 'RM', nombre: 'Región Metropolitana', comunas: [], centro: [-33.45, -70.65], zoom: 11 },
];

/** Ciudad de una orden (por su comuna; las órdenes de zona RM van a RM). */
export function ciudadDe(zona: string, comuna: string): string | null {
  if (zona === 'RM') return 'RM';
  const c = norm(comuna || '');
  return CIUDADES.find(x => x.comunas.includes(c))?.id ?? null;
}

/** Lee una coordenada WFM: acepta "-70.65", "-70,65" o enteros escalados (-70650000). */
export function leerCoord(v: unknown, tipo: 'lat' | 'lng'): number | null {
  let s = String(v ?? '').trim().replace(',', '.');
  if (!s) return null;
  let n = Number(s);
  if (!Number.isFinite(n) || n === 0) return null;
  const max = tipo === 'lat' ? 90 : 180;
  while (Math.abs(n) > max) n /= 10;
  // Chile continental: lat -17 a -56, lng -66 a -76
  if (tipo === 'lat' ? n > -17 || n < -56 : n > -66 || n < -76) return null;
  return Math.round(n * 1e6) / 1e6;
}

/** Distancia en línea recta (km). */
export function km(a: [number, number], b: [number, number]): number {
  const R = 6371, r = Math.PI / 180;
  const dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Matriz de viaje estimada cuando no hay ruteo por calles: línea recta × 1,35 a 28 km/h. */
export function matrizEstimada(p: [number, number][]): { km: number[][]; min: number[][] } {
  const K = p.map(a => p.map(b => km(a, b) * 1.35));
  return { km: K, min: K.map(f => f.map(d => (d / 28) * 60)) };
}

/** Bloque horario WFM ("09-13", "9:00 - 13:00", "AM") → minutos desde 00:00. */
export function ventana(bloque: string): [number, number] {
  const m = String(bloque || '').match(/(\d{1,2})(?::(\d{2}))?\s*(?:-|a|–)\s*(\d{1,2})(?::(\d{2}))?/i);
  if (m) return [+m[1] * 60 + +(m[2] || 0), +m[3] * 60 + +(m[4] || 0)];
  if (/AM/i.test(bloque)) return [9 * 60, 13 * 60];
  if (/PM/i.test(bloque)) return [14 * 60, 18 * 60];
  return [9 * 60, 18 * 60];
}

/** Duración estimada (min) por tipo de actividad, si WFM no la trae. */
export function duracionDe(tipo: string): number {
  const t = norm(tipo || '');
  if (t.includes('INSTAL')) return 120;
  if (t.includes('RETIRO')) return 30;
  return 60;   // reparación, postventa y otras
}
export const esReparacion = (tipo: string) => /REPAR/i.test(norm(tipo || ''));

export interface Tecnico { nombre: string; lat: number; lng: number; solo_reparaciones: number }
export interface OrdenRuta { id_ofsc: string; lat: number; lng: number; tipo_actividad: string; bloque: string; duracion?: number | null }
export interface Parada { id_ofsc: string; llegada: number; inicio: number; fin: number; viaje_min: number; viaje_km: number }
export interface Ruta { tecnico: string; solo_reparaciones: boolean; salida: number; paradas: Parada[]; km: number; viaje_min: number; fin: number }
export interface Propuesta { rutas: Ruta[]; sin_asignar: { id_ofsc: string; motivo: string }[]; minimo: number }

/**
 * Propone rutas: cada técnico parte de su domicilio a la hora de salida y recorre sus órdenes
 * respetando el bloque horario de cada una (puede llegar antes y esperar; no puede empezar
 * después del fin del bloque). Usa la cantidad de técnicos que permite darle a cada uno al menos
 * `minimo` actividades, prefiriendo a los que viven más cerca del trabajo. Los técnicos con
 * solo_reparaciones solo reciben reparaciones. Construcción voraz: en cada paso agrega la
 * orden que menos alarga una ruta, dando prioridad a las rutas que aún no llegan al mínimo.
 * `matriz` va en el orden [técnicos..., órdenes...].
 */
export function proponerRutas(tecnicos: Tecnico[], ordenes: OrdenRuta[], matriz: { km: number[][]; min: number[][] },
  opciones: { salida?: number; minimo?: number } = {}): Propuesta {
  const salida = opciones.salida ?? 8 * 60, minimo = opciones.minimo ?? 4;
  const T = tecnicos.length, N = ordenes.length;
  const sin_asignar: Propuesta['sin_asignar'] = [];
  if (!T || !N) return { rutas: [], sin_asignar: ordenes.map(o => ({ id_ofsc: o.id_ofsc, motivo: T ? '' : 'No hay técnicos con domicilio en esta ciudad' })), minimo };

  const win = ordenes.map(o => ventana(o.bloque));
  const dur = ordenes.map(o => o.duracion && o.duracion > 0 ? o.duracion : duracionDe(o.tipo_actividad));
  const rep = ordenes.map(o => esReparacion(o.tipo_actividad));
  const nRep = rep.filter(Boolean).length;

  // Cuántos técnicos usar: los que vivan más cerca del centro del trabajo, hasta que cada uno tenga el mínimo.
  const centro: [number, number] = [ordenes.reduce((s, o) => s + o.lat, 0) / N, ordenes.reduce((s, o) => s + o.lng, 0) / N];
  const orden = tecnicos.map((t, i) => ({ i, d: km([t.lat, t.lng], centro) })).sort((a, b) => a.d - b.d);
  const restr = orden.filter(x => tecnicos[x.i].solo_reparaciones), libres = orden.filter(x => !tecnicos[x.i].solo_reparaciones);
  const usarRestr = restr.slice(0, Math.max(0, Math.min(restr.length, Math.floor(nRep / minimo))));
  const restoN = N - Math.min(nRep, usarRestr.length * minimo);
  const usarLibres = libres.slice(0, Math.max(usarRestr.length ? 0 : 1, Math.min(libres.length, Math.floor(restoN / minimo))));
  const usados = [...usarRestr, ...usarLibres].map(x => x.i);
  if (!usados.length) usados.push(orden[0].i);

  const construir = (usar: number[]) => {
    const rutas = usar.map(i => ({ t: i, pos: i, hora: salida, km: 0, paradas: [] as Parada[] }));
    const libre = new Set(ordenes.map((_, j) => j));
    const puede = (r: typeof rutas[0], j: number) => !tecnicos[r.t].solo_reparaciones || rep[j];
    const hayRestr = rutas.some(r => tecnicos[r.t].solo_reparaciones);

    for (;;) {
      let mejor: { r: number; j: number; costo: number; llegada: number; inicio: number } | null = null;
      const faltan = rutas.some(r => r.paradas.length < minimo);
      for (let ri = 0; ri < rutas.length; ri++) {
        const r = rutas[ri];
        for (const j of libre) {
          if (!puede(r, j)) continue;
          const viaje = matriz.min[r.pos][T + j];
          const llegada = r.hora + viaje, inicio = Math.max(llegada, win[j][0]);
          if (inicio > win[j][1]) continue;
          // costo: tiempo que se alarga la ruta; prioridad a rutas bajo el mínimo y a ventanas que cierran antes
          let costo = inicio - r.hora + (win[j][1] - inicio) * 0.15;
          if (faltan && r.paradas.length >= minimo) costo += 240;
          costo += 40 * r.paradas.length;   // equilibra la carga entre técnicos
          if (rep[j] && hayRestr && !tecnicos[r.t].solo_reparaciones) costo += 90;   // las reparaciones van primero a quien solo hace reparaciones
          if (!mejor || costo < mejor.costo) mejor = { r: ri, j, costo, llegada, inicio };
        }
      }
      if (!mejor) break;
      const r = rutas[mejor.r], j = mejor.j;
      const vkm = matriz.km[r.pos][T + j], vmin = matriz.min[r.pos][T + j];
      r.paradas.push({ id_ofsc: ordenes[j].id_ofsc, llegada: Math.round(mejor.llegada), inicio: Math.round(mejor.inicio),
        fin: Math.round(mejor.inicio + dur[j]), viaje_min: Math.round(vmin), viaje_km: Math.round(vkm * 10) / 10 });
      r.km += vkm; r.hora = mejor.inicio + dur[j]; r.pos = T + j;
      libre.delete(j);
    }
    for (const j of libre) {
      const motivo = !rutas.some(r => puede(r, j)) ? 'Solo hay técnicos de reparaciones disponibles'
        : 'No alcanza a llegar dentro del bloque horario';
      sin_asignar.push({ id_ofsc: ordenes[j].id_ofsc, motivo });
    }
    return rutas;
  };
  // Si quedan órdenes sin asignar y hay técnicos sin usar, se suma el siguiente más cercano.
  let rutas = construir(usados);
  for (const x of orden) {
    if (!sin_asignar.length) break;
    if (usados.includes(x.i)) continue;
    const pendientes = sin_asignar.length;
    if (tecnicos[x.i].solo_reparaciones && !sin_asignar.some(s => rep[ordenes.findIndex(o => o.id_ofsc === s.id_ofsc)])) continue;
    sin_asignar.length = 0;
    const prueba = construir([...usados, x.i]);
    if (sin_asignar.length < pendientes) { usados.push(x.i); rutas = prueba; }
    else { sin_asignar.length = 0; rutas = construir(usados); }
  }
  return {
    rutas: rutas.map(r => ({ tecnico: tecnicos[r.t].nombre, solo_reparaciones: !!tecnicos[r.t].solo_reparaciones, salida,
      paradas: r.paradas, km: Math.round(r.km * 10) / 10, viaje_min: r.paradas.reduce((t, p) => t + p.viaje_min, 0), fin: Math.round(r.hora) })),
    sin_asignar, minimo,
  };
}
