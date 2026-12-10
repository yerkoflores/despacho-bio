// Lógica pura (sin Cloudflare) para poder probarla: lectura del export WFM,
// zonas, fechas en hora Chile y reparto de órdenes entre despachos.

export type Celda = string | number | boolean | null | undefined;

export interface Actividad {
  id_ofsc: string; id_externo: string; tipo_actividad: string; fecha_agenda: string;
  rut: string; trabajo: string; estado_wfm: string; tipo_vivienda: string; cliente: string;
  direccion: string; bloque: string; plan: string; zona_trabajo: string; comuna: string;
  propietario_red: string; telefono: string; correo: string; recurso: string; tecnico: string;
  zona: 'RM' | 'NORTE';
  lat?: number | null; lng?: number | null; duracion_min?: number | null; recurso_id?: string; obs_wfm?: string;
}

/** "02:04" → 124 minutos. */
export function aMinutos(v: string): number | null {
  const m = String(v || '').match(/^(\d{1,2}):(\d{2})/);
  return m ? +m[1] * 60 + +m[2] : null;
}
/** Coordenada WFM ("-70.38807") → número si está dentro de Chile continental. */
function coord(v: string, tipo: 'lat' | 'lng'): number | null {
  const n = Number(String(v || '').replace(',', '.'));
  if (!v || !Number.isFinite(n) || n === 0) return null;
  return (tipo === 'lat' ? n <= -17 && n >= -56 : n <= -66 && n >= -76) ? n : null;
}

export interface Lectura { filas: number; descartadas: number; actividades: Actividad[] }

const COMUNAS_NORTE = new Set([
  'ARICA', 'IQUIQUE', 'ALTO HOSPICIO', 'POZO ALMONTE', 'TOCOPILLA', 'CALAMA', 'ANTOFAGASTA',
  'MEJILLONES', 'TALTAL', 'MARIA ELENA', 'SAN PEDRO DE ATACAMA', 'COPIAPO', 'CALDERA',
  'CHANARAL', 'DIEGO DE ALMAGRO', 'TIERRA AMARILLA', 'VALLENAR', 'HUASCO', 'FREIRINA',
]);

/** Quita tildes y espacios dobles, mayúsculas. */
export const norm = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

/** Fecha WFM (dd/mm/aa, dd/mm/aaaa, serial Excel o ISO) → YYYY-MM-DD. */
export function aFecha(v: Celda): string {
  if (typeof v === 'number' && v > 20000) {
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return d.toISOString().substring(0, 10);
  }
  const s = String(v ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.substring(0, 10);
  const p = s.split(/[\/\-.]/);
  if (p.length === 3) {
    const yy = p[2].length === 2 ? '20' + p[2] : p[2].substring(0, 4);
    return `${yy}-${p[1].padStart(2, '0')}-${p[0].padStart(2, '0')}`;
  }
  return '';
}

export function zonaDe(recurso: string, comuna: string): 'RM' | 'NORTE' {
  const r = recurso.toUpperCase();
  if (r.startsWith('BIO_ZRM') || r.includes('_RM')) return 'RM';
  if (r.startsWith('BIO_ZN') || r.includes('NORTE')) return 'NORTE';
  return COMUNAS_NORTE.has(norm(comuna)) ? 'NORTE' : 'RM';
}

/**
 * Lee una hoja exportada desde WFM (primera fila = encabezados).
 * Mismas reglas que el Office Script LeerCargaWFM: descarta almuerzos, filas sin ID,
 * IDs negativos, sin comuna y actividades que no estén "pendiente".
 */
export function leerExport(valores: Celda[][]): Lectura {
  if (valores.length < 2) return { filas: 0, descartadas: 0, actividades: [] };
  const cab = valores[0].map(c => norm(String(c ?? '')));
  // primera columna con ese nombre (WFM repite algunas)
  const col = (...nombres: string[]) => {
    for (const n of nombres) { const i = cab.indexOf(norm(n)); if (i >= 0) return i; }
    return -1;
  };
  const C = {
    id: col('ID OFSC'), ext: col('ID externo'), tipo: col('Tipo de actividad'),
    fec: col('Fecha Agendamiento', 'Fecha'), rut: col('Rut Cliente'), trab: col('Trabajo Solicitado'),
    est: col('Estado de actividad', 'Estado en WFM'), viv: col('Tipo de Vivienda'), nom: col('Nombre Cliente'),
    dir: col('Dirección'), blq: col('Bloque horario'), prod: col('Producto/Plan contratado'),
    zt: col('Zona de trabajo'), com: col('Comuna'), red: col('Propietario de Red'),
    tm: col('Teléfono móvil'), tf: col('Teléfono fijo'),
    tc: col('Teléfono de Contacto (ej.: 56912345678)'), mail: col('Correo electrónico'),
    rec: col('Recurso', 'Tecnico asignado'),
    cx: col('Coordenada X'), cy: col('Coordenada Y'), dur: col('Duración'), rid: col('ID de recurso'), obs: col('Observaciones'),
  };
  const g = (f: Celda[], i: number) => (i >= 0 && f[i] != null ? String(f[i]).trim() : '');
  const actividades: Actividad[] = [];
  const vistos = new Set<string>();
  let descartadas = 0, filas = 0;
  for (let r = 1; r < valores.length; r++) {
    const f = valores[r] ?? [];
    const id = g(f, C.id).replace(/\.0$/, '');
    if (id === '') continue;
    filas++;
    const tipo = g(f, C.tipo), bloque = g(f, C.blq), comuna = g(f, C.com);
    const estado = g(f, C.est).toLowerCase();
    if (id.startsWith('-') || tipo === 'Almuerzo' || bloque === 'Almuerzo' || comuna === '' ||
        (estado !== '' && estado !== 'pendiente') || vistos.has(id)) {
      descartadas++;
      continue;
    }
    vistos.add(id);
    const recurso = g(f, C.rec);
    actividades.push({
      id_ofsc: id, id_externo: g(f, C.ext).replace(/\.0$/, ''), tipo_actividad: tipo,
      fecha_agenda: aFecha(C.fec >= 0 ? f[C.fec] : ''), rut: g(f, C.rut), trabajo: g(f, C.trab),
      estado_wfm: (estado || 'pendiente').toUpperCase(), tipo_vivienda: g(f, C.viv), cliente: g(f, C.nom),
      direccion: g(f, C.dir), bloque, plan: g(f, C.prod), zona_trabajo: g(f, C.zt), comuna: norm(comuna),
      propietario_red: g(f, C.red), telefono: g(f, C.tm) || g(f, C.tf) || g(f, C.tc),
      correo: g(f, C.mail), recurso,
      tecnico: recurso.toUpperCase().startsWith('BIO_') ? '' : recurso,
      zona: zonaDe(recurso, comuna),
      lat: coord(g(f, C.cy), 'lat'), lng: coord(g(f, C.cx), 'lng'), duracion_min: aMinutos(g(f, C.dur)),
      recurso_id: g(f, C.rid).replace(/\.0$/, ''), obs_wfm: g(f, C.obs).substring(0, 2000),
    });
  }
  return { filas, descartadas, actividades };
}

/** Fecha y hora actual en Chile continental. */
export function ahoraChile(d = new Date()): { fecha: string; hora: string; minutos: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map(x => [x.type, x.value]));
  const hora = `${p.hour}:${p.minute}`;
  return { fecha: `${p.year}-${p.month}-${p.day}`, hora, minutos: +p.hour * 60 + +p.minute };
}

export function sumarDias(fecha: string, n: number): string {
  const d = new Date(fecha + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().substring(0, 10);
}

/** ¿Toca descarga automática? Cada 2 h de 08:00 a 18:00 hora Chile. */
export function tocaDescarga(d = new Date(), horas = [8, 10, 12, 14, 16, 18]): boolean {
  const { minutos } = ahoraChile(d);
  return horas.includes(Math.floor(minutos / 60)) && minutos % 60 < 30;
}

// ---------- Reparto ----------

export interface Despacho { nombre: string; zona: string; grupo: string; activo: number }
export interface OrdenReparto { id_ofsc: string; zona: string; comuna: string; despacho: string | null; retirada: number; tipo_actividad?: string }
/** El despacho solo gestiona instalaciones; el resto (reparación, postventa, retiro, mantención) solo va a las rutas. */
export const esInstalacion = (tipo: string) => /instal/i.test(tipo || '');
export const SQL_INSTALACION = "tipo_actividad LIKE '%instal%'";
export interface Grupo { nombre: string; zona: string; por_defecto: number; activo?: number }
export const GRUPOS_BASE: Grupo[] = [
  { nombre: 'RM', zona: 'RM', por_defecto: 1 }, { nombre: 'NORTE-RESTO', zona: 'NORTE', por_defecto: 1 },
  { nombre: 'NORTE-IQQ-ARI', zona: 'NORTE', por_defecto: 0 },
];
export interface ConfigTurno { turno: string; hora_inicio: string; hora_fin: string }

const aMin = (h: string) => { const [a, b] = h.split(':').map(Number); return a * 60 + (b || 0); };
const NO_TRABAJA = new Set(['LIBRE', 'VAC', 'DSO', 'LICENCIA', 'PERMISO']);

/**
 * Asigna las órdenes sin despacho. Cada orden va al despacho de su grupo que está en turno
 * ahora y tiene menos órdenes (balance equitativo por cantidad). Si nadie de su grupo está en
 * turno a esta hora, se usa quien tenga turno hoy; si el grupo no tiene horarios cargados, todos
 * los activos del grupo. Devuelve id_ofsc → despacho para las órdenes asignadas.
 */
export function repartir(
  ordenes: OrdenReparto[], despachos: Despacho[], turnosHoy: Record<string, string>,
  config: ConfigTurno[], grupoComuna: Record<string, string>, minutosAhora: number,
  grupos: Grupo[] = GRUPOS_BASE, mismoDia = false,
): Map<string, string> {
  const zonaGrupo = new Map(grupos.map(g => [g.nombre, g.zona]));
  const defecto: Record<string, string> = { RM: 'RM', NORTE: 'NORTE-RESTO' };
  for (const g of grupos) if (g.por_defecto && g.activo !== 0) defecto[g.zona] = g.nombre;
  /** Grupo de la orden: la regla de su comuna si es un grupo de la misma zona; si no, el grupo por defecto de la zona. */
  const grupoDe = (o: OrdenReparto) => {
    const r = grupoComuna[o.comuna];
    return r && (zonaGrupo.get(r) ?? 'NORTE') === o.zona ? r : defecto[o.zona] ?? o.zona;
  };
  const cfg = new Map(config.map(c => [c.turno, c]));
  const activos = despachos.filter(d => d.activo);
  const carga = new Map<string, number>(activos.map(d => [d.nombre, 0]));
  const inst = ordenes.filter(o => o.tipo_actividad === undefined || esInstalacion(o.tipo_actividad));
  for (const o of inst) if (o.despacho && carga.has(o.despacho)) carga.set(o.despacho, carga.get(o.despacho)! + 1);

  const enTurnoAhora = (d: Despacho) => {
    const t = turnosHoy[d.nombre]; const c = t && cfg.get(t);
    return !!c && minutosAhora >= aMin(c.hora_inicio) && minutosAhora < aMin(c.hora_fin);
  };
  const trabajaHoy = (d: Despacho) => { const t = turnosHoy[d.nombre]; return !!t && !NO_TRABAJA.has(t); };
  const candidatos = (grupo: string) => {
    const g = activos.filter(d => d.grupo === grupo);
    const ahora = g.filter(enTurnoAhora); if (ahora.length) return ahora;
    const hoy = g.filter(trabajaHoy); if (hoy.length) return hoy;
    return g.some(d => turnosHoy[d.nombre]) ? [] : g;
  };
  const prioridad = (d: Despacho) => (turnosHoy[d.nombre] === 'APERTURA' ? 0 : turnosHoy[d.nombre] === 'COMPLETO' ? 1 : 2);

  /** RM: la agenda de mañana se reparte entre quienes trabajan hoy, 40 % / 40 % para apertura y 20 % para el turno de cierre (entra a las 11:00).
   *  Las órdenes del mismo día van a quien está en turno ahora, con los mismos pesos. */
  const candidatosRM = (grupo: string) => {
    if (mismoDia) return candidatos(grupo);
    const hoy = activos.filter(d => d.grupo === grupo && trabajaHoy(d));
    return hoy.length ? hoy : candidatos(grupo);
  };
  const pesos = (c: Despacho[], grupo: string) => {
    const p = new Map(c.map(d => [d.nombre, 1]));
    if ((zonaGrupo.get(grupo) ?? '') !== 'RM') return p;
    const cierre = c.filter(d => turnosHoy[d.nombre] === 'CIERRE'), otros = c.filter(d => turnosHoy[d.nombre] !== 'CIERRE');
    if (!cierre.length || !otros.length) return p;
    for (const d of cierre) p.set(d.nombre, 0.2 / cierre.length);
    for (const d of otros) p.set(d.nombre, 0.8 / otros.length);
    return p;
  };

  const res = new Map<string, string>();
  for (const o of inst) {
    if (o.despacho || o.retirada) continue;
    const grupo = grupoDe(o);
    const c = (zonaGrupo.get(grupo) ?? '') === 'RM' ? candidatosRM(grupo) : candidatos(grupo);
    if (!c.length) continue;
    const p = pesos(c, grupo), r = (d: Despacho) => (carga.get(d.nombre)! + 1) / p.get(d.nombre)!;
    c.sort((a, b) => r(a) - r(b) || prioridad(a) - prioridad(b) || a.nombre.localeCompare(b.nombre));
    const elegido = c[0].nombre;
    carga.set(elegido, carga.get(elegido)! + 1);
    res.set(o.id_ofsc, elegido);
  }
  return res;
}

// ---------- Cierre (resultado final en WFM) ----------

export interface EstadoWFM { id_ofsc: string; fecha: string; estado: string }

/** Lee de un export WFM el estado de cada actividad (todas, no solo pendientes; sin almuerzos). */
export function leerEstados(valores: Celda[][]): EstadoWFM[] {
  if (valores.length < 2) return [];
  const cab = valores[0].map(c => norm(String(c ?? '')));
  const i = (n: string) => cab.indexOf(norm(n));
  const id = i('ID OFSC'), est = i('Estado de actividad'), fec = i('Fecha Agendamiento'), tipo = i('Tipo de actividad');
  if (id < 0 || est < 0) return [];
  const out: EstadoWFM[] = [];
  for (const f of valores.slice(1)) {
    const v = String(f[id] ?? '').trim().replace(/\.0$/, '');
    if (!v || v.startsWith('-') || String(f[tipo] ?? '') === 'Almuerzo') continue;
    out.push({ id_ofsc: v, fecha: aFecha(fec >= 0 ? f[fec] : ''), estado: String(f[est] ?? '').trim().toLowerCase() });
  }
  return out;
}

/** Clasificación para efectividad. */
/** Agendada = cualquier confirmación (WhatsApp, Dial, Llamada o la antigua CONFIRMADA) o ADELANTA. */
export const esAgendada = (e: string | null | undefined) => !!e && (/^CONFIRMADA/.test(e) || e === 'ADELANTA');
export const esFinalizada = (e: string | null) => !!e && /complet/i.test(e);
export const esCerrada = (e: string | null) => !!e && !/pendiente|iniciad|en ruta/i.test(e);

/** Instante UTC ('YYYY-MM-DD HH:MM:SS') en que empieza un día en Chile; usado para filtrar timestamps guardados en UTC. */
export function inicioDiaChileUTC(fecha: string): string {
  const medioDia = new Date(fecha + 'T12:00:00Z');
  const h = +new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Santiago', hour: '2-digit', hourCycle: 'h23' }).format(medioDia);
  const offset = 12 - h;                           // horas que Chile va detrás de UTC (3 o 4)
  return new Date(Date.parse(fecha + 'T00:00:00Z') + offset * 3600e3).toISOString().replace('T', ' ').substring(0, 19);
}
