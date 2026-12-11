{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MOTIVOS = ['Cliente rechaza', 'Cliente cancela', 'Dirección errada', 'Duplicada', 'Sin factibilidad', 'Cliente reagenda', 'Otro'];
const TURNOS = ['APERTURA', 'CIERRE', 'COMPLETO', 'LIBRE', 'VAC', 'DSO'];
const NIVEL = { DESPACHADOR: 1, SUPERVISOR: 2, ADMIN: 3 };
const S = { me: null, ord: [], desp: [], vista: '', f: 'TODOS', q: '', fd: '', z: '' };

async function api(path, opt = {}) {
  const r = await fetch('/api' + path, { ...opt, headers: { 'Content-Type': 'application/json', ...(opt.headers || {}) }, body: opt.body && typeof opt.body !== 'string' ? JSON.stringify(opt.body) : opt.body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
  return j;
}
function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 2800); }
const fail = e => toast('⚠ ' + e.message);
const hCL = ts => ts ? new Date(ts.replace(' ', 'T') + 'Z').toLocaleString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
const fmtF = f => f ? f.split('-').reverse().join('-') : '';
// Opciones de estado de una orden (si tiene un estado antiguo, se muestra para no perderlo)
const opcEstado = o => [...(S.me.estados.includes(o.estado_coord) ? [] : [o.estado_coord]), ...S.me.estados].map(e => `<option ${e === o.estado_coord ? 'selected' : ''}>${esc(e)}</option>`).join('');
const tag = e => `<span class="tag ${/^CONFIRMADA/.test(e || '') ? 'CONFIRMADA' : e === 'SIN CONTACTO' ? 'SIN' : ''}">${esc(e)}</span>`;
const nivel = () => NIVEL[S.me.rol];

const VISTAS = [
  ['bandeja', 'Bandeja', 1], ['futura', 'Carga futura', 1], ['mapa', 'Mapa', 1], ['rutas', 'Rutas', 2], ['supervision', 'Supervisión', 2], ['dashboard', 'Dashboard', 2],
  ['historial', 'Historial estados', 2], ['config', 'Configuración', 2],
];

async function cargarOrdenes() {
  S.ord = await api('/ordenes?fecha=' + $('fecha').value);
  if (nivel() >= 2 && !S.desp.length) S.desp = await api('/m/despachos');
}
async function sync() {
  try {
    const c = (await api('/cargas'))[0];
    if (c) {
      $('sync').textContent = c.estado === 'OK'
        ? `Última carga ${c.origen === 'ROBOT' ? 'automática' : 'manual'}: ${hCL(c.fecha_hora)} · ${c.nuevas} nuevas, ${c.actualizadas} actualizadas`
        : `Última descarga con error (${hCL(c.fecha_hora)}). Revisa Cargas WFM.`;
      $('dot').style.background = c.estado === 'OK' ? '' : 'var(--red)';
    } else $('sync').textContent = 'Aún no hay cargas.';
  } catch { /* despachador sin acceso a cargas: ok */ }
}

// Tarjetas de resumen (iguales en Bandeja, Supervisión y Monitor):
// Instalaciones = Por gestionar + Ya gestionadas + Sin contacto + Adelantadas (órdenes vigentes en WFM)
const esAgendadaE = e => (S.me?.estados_info || []).some(x => x.nombre === e && +x.agendada);
function kpis(L, sup = nivel() >= 2, rotulo = 'Instalaciones') {
  const A = L.filter(o => o.en_wfm && !o.retirada), n = f => A.filter(f).length;
  const pg = n(o => o.estado_coord === 'PENDIENTE'), sc = n(o => o.estado_coord === 'SIN CONTACTO'), ad = n(o => o.estado_coord === 'ADELANTA'), ag = n(o => esAgendadaE(o.estado_coord)), fuera = L.length - A.length;
  return `<div class="kpis">
  <div class="kpi"><b class="big">${A.length}</b><span>${rotulo}</span></div>
  <div class="kpi hl"><b class="big">${pg}</b><span>Por gestionar</span></div>
  <div class="kpi" title="Con otro estado: confirmadas, reagendadas, rechazadas, etc."><b class="big">${A.length - pg - sc - ad}</b><span>Ya gestionadas</span></div>
  <div class="kpi"><b class="big">${sc}</b><span>Sin contacto</span></div>
  <div class="kpi"><b class="big">${ad}</b><span>Adelantadas</span></div>
  ${sup ? `<div class="kpi"><b class="big">${A.length ? Math.round(ag / A.length * 100) : 0}%</b><span>Agendadas (${ag})</span></div>
  <div class="kpi"><b class="big">${n(o => !o.despacho)}</b><span>Sin despacho</span></div>` : ''}
  ${fuera ? `<div class="kpi" title="Filas atenuadas: ya no aparecen en WFM y no se cuentan arriba"><b class="big" style="color:var(--mut)">${fuera}</b><span>Ya no en WFM</span></div>` : ''}</div>`;
}

// ---------- Bandeja ----------
function vBandeja() {
  const sup = nivel() >= 2, ft = S.ft || 'INST';
  const B = sup && ft === 'TODAS' ? S.ord : S.ord.filter(o => /instal/i.test(o.tipo_actividad || '') && !ocultoDesp(o.estado_coord));
  const L = B.filter(o => (!S.fd || (S.fd === '-' ? !o.despacho : o.despacho === S.fd)) &&
    (S.f === 'TODOS' || o.estado_coord === S.f) &&
    (!S.fg || (S.fg === 'GEST' ? (o.gestionada || o.retirada) : !(o.gestionada || o.retirada))) &&
    (!S.q || `${o.id_ofsc} ${o.id_externo} ${o.comuna} ${o.cliente} ${o.rut} ${o.direccion} ${o.telefono}`.toLowerCase().includes(S.q.toLowerCase())));
  return `${kpis(B, sup, sup && ft === 'TODAS' ? 'Órdenes' : 'Instalaciones')}
  <div class="row"><h2>${sup ? 'Bandeja general' : 'Mi bandeja · ' + esc(S.me.despacho || '')}</h2>
  ${sup ? `<select id="ft" aria-label="Tipo de actividad"><option value="INST">Solo instalaciones</option><option value="TODAS" ${ft === 'TODAS' ? 'selected' : ''}>Todas las actividades</option></select>` : ''}
  ${sup ? `<select id="fg" aria-label="Gestión"><option value="">Todas</option><option value="POR" ${S.fg === 'POR' ? 'selected' : ''}>Por gestionar</option><option value="GEST" ${S.fg === 'GEST' ? 'selected' : ''}>Gestionadas</option></select>` : ''}
  ${sup ? `<select id="fd" aria-label="Despacho"><option value="">Todos los despachos</option><option value="-" ${S.fd === '-' ? 'selected' : ''}>Sin despacho</option>${S.desp.map(d => `<option ${d.nombre === S.fd ? 'selected' : ''}>${esc(d.nombre)}</option>`).join('')}</select>` : ''}
  <select id="f" aria-label="Estado">${['TODOS', ...S.me.estados_todos].map(e => `<option ${e === S.f ? 'selected' : ''}>${e}</option>`).join('')}</select>
  <input id="q" placeholder="Buscar ID, comuna, cliente, RUT o teléfono" value="${esc(S.q)}" aria-label="Buscar" style="width:19em"></div>
  <div class="panel scroll"><table class="stack bandeja"><thead><tr><th>ID OFSC</th><th>ID Externo</th><th>Comuna</th><th>Bloque</th><th>Cliente</th><th>Dirección</th><th>Teléfono</th><th>Plan</th>${sup ? '<th>Despacho</th>' : ''}<th>Estado coordinación</th><th>Observaciones</th>${sup ? '<th>Gestión</th>' : ''}</tr></thead><tbody>
  ${L.map(o => `<tr class="${o.en_wfm ? '' : 'wfm0'}${o.tipo_carga === 'MISMO DIA' && o.fecha_agenda === S.me.hoy && o.estado_coord === 'PENDIENTE' ? ' mdia' : ''}" title="${o.en_wfm ? (o.tipo_carga === 'MISMO DIA' ? 'Cayó para hoy: gestiónala hoy' : '') : 'Ya no aparece en WFM'}">
   <td><a href="#" data-hist="${esc(o.id_ofsc)}">${esc(o.id_ofsc)}</a>${o.tipo_carga === 'MISMO DIA' ? ' <span class="tag">Mismo día</span>' : ''}${o.tecnico ? `<span class="tec">${esc(o.tecnico)}</span>` : ''}</td>
   <td style="white-space:nowrap">${esc(o.id_externo || '')}</td>
   <td>${esc(o.comuna)}${o.aislada ? ' <span class="ais" title="Comuna aislada">⚠</span>' : ''}</td>
   <td style="white-space:nowrap">${esc((o.bloque || '').substring(0, 2))}</td>
   <td class="cli">${esc(o.cliente)}${o.rut ? `<span class="tec">${esc(o.rut)}</span>` : ''}</td>
   <td class="dir">${esc(o.direccion)}</td>
   <td style="white-space:nowrap">${o.telefono ? `<a href="tel:+${esc(o.telefono)}">${esc(o.telefono)}</a>` : ''}</td>
   <td>${esc(o.plan)}${o.trabajo === 'TRASLADO' ? ' <span class="tag">Traslado</span>' : ''}</td>
   ${sup ? `<td><select data-id="${esc(o.id_ofsc)}" data-k="despacho" aria-label="Despacho"><option value="">Sin asignar</option>${S.desp.filter(d => d.zona === o.zona && d.activo).map(d => `<option ${d.nombre === o.despacho ? 'selected' : ''}>${esc(d.nombre)}</option>`).join('')}</select></td>` : ''}
   <td><select data-id="${esc(o.id_ofsc)}" data-k="estado_coord" aria-label="Estado">${opcEstado(o)}</select>${adel(o, 'ord')}${clip(o)}</td>
   <td><input data-id="${esc(o.id_ofsc)}" data-k="observaciones" value="${esc(o.observaciones)}" placeholder="Nota de la llamada" aria-label="Observaciones"></td>
   ${sup ? `<td style="white-space:nowrap">${o.gestionada || o.retirada ? `<span class="note">${o.retirada ? 'Retirada' : 'Gestionada'} ${esc(hCL(o.gestion_ts))}</span>${/instal/i.test(o.tipo_actividad || '') ? '' : `<br><span class="note">${esc(o.tipo_actividad)} (solo ruta)</span>`}` : `<span class="note">${/instal/i.test(o.tipo_actividad || '') ? 'Por gestionar' : esc(o.tipo_actividad) + ' (solo ruta)'}</span>`}</td>` : ''}</tr>`).join('')
   || `<tr><td colspan="12" class="note">${B.length ? 'No hay órdenes con ese filtro.' : 'No hay órdenes para esta fecha.'}</td></tr>`}
  </tbody></table></div>
  <p class="note">${sup ? 'El despacho gestiona solo instalaciones; reparaciones, postventas, retiros y mantenciones no se reparten a los despachadores pero sí entran en las Rutas. Una orden queda gestionada cuando tiene un estado distinto de PENDIENTE; sigue visible y cada cambio queda en Historial estados.' : 'Aquí ves tus instalaciones. Escribe la observación y elige el estado: la orden queda gestionada pero sigue en tu bandeja, y cada cambio queda en el historial. Puedes corregirla cuando quieras.'} Las filas atenuadas ya no aparecen en WFM.</p>`;
}

// ---------- Supervisión ----------
const COLS = [['CONFIRMADA', 'var(--ok)'], ['SIN CONTACTO', 'var(--warn)'], ['PENDIENTE', '#7d8aa8'], ['OTROS', '#9b6bd1'], ['RETIRADA', 'var(--red)']];
const bucket = o => o.retirada ? 'RETIRADA' : /^CONFIRMADA/.test(o.estado_coord) ? 'CONFIRMADA' : ['SIN CONTACTO', 'PENDIENTE'].includes(o.estado_coord) ? o.estado_coord : 'OTROS';
function vSupervision() {
  const L = S.ord.filter(o => (!S.z || o.zona === S.z) && /instal/i.test(o.tipo_actividad || ''));   // el despacho gestiona instalaciones
  const ds = S.desp.filter(d => (!S.z || d.zona === S.z) && (d.activo || L.some(o => o.despacho === d.nombre)));
  const max = Math.max(1, ...ds.map(d => L.filter(o => o.despacho === d.nombre).length));
  const sin = L.filter(o => !o.despacho && !o.retirada).length;
  return `${kpis(L)}
  <div class="row"><h2>Balance por despacho</h2>
  <select id="z" aria-label="Zona"><option value="">Todas las zonas</option>${['RM', 'NORTE'].map(z => `<option ${z === S.z ? 'selected' : ''}>${z}</option>`).join('')}</select>
  <button class="btn" id="dist">Repartir sin asignar${sin ? ` (${sin})` : ''}</button>
  <button class="btn alt" id="xls">Descargar Excel CARGA</button>
  <button class="btn alt" id="drive">Retiradas para drive (${L.filter(o => o.retirada).length})</button></div>
  <div class="panel"><div class="bars">${ds.map(d => {
    const m = L.filter(o => o.despacho === d.nombre), t = m.length;
    return `<div class="bar"><span class="lbl">${esc(d.nombre)}<small>${esc(d.grupo)}${d.activo ? '' : ' · inactivo'}</small></span><span class="t" style="width:${Math.max(t / max * 100, 2)}%">${COLS.map(([k, c]) => { const v = m.filter(o => bucket(o) === k).length; return v ? `<i style="width:${v / t * 100}%;background:${c}" title="${k}: ${v}"></i>` : ''; }).join('')}</span><b class="big" style="font-size:24px;text-align:right">${t}</b></div>`;
  }).join('') || '<p class="note">No hay despachos configurados.</p>'}</div>
  <div class="leg">${COLS.map(([k, c]) => `<span><i style="background:${c}"></i>${k.toLowerCase()}</span>`).join('')}</div></div>
  <p class="note">El reparto asigna cada orden sin despacho al despacho de su grupo en turno con menos órdenes. Para reasignar una orden puntual usa la columna Despacho en Bandeja.</p>`;
}
const COLS_XLS = [['Tecnico asignado', o => o.tecnico || o.recurso], ['ID OFSC', 'id_ofsc'], ['ID externo', 'id_externo'], ['Tipo de actividad', 'tipo_actividad'], ['Fecha Agendamiento', o => fmtF(o.fecha_agenda).replace(/-/g, '/')], ['Rut Cliente', 'rut'], ['Trabajo Solicitado', 'trabajo'], ['Estado en WFM', 'estado_wfm'], ['Tipo de Vivienda', 'tipo_vivienda'], ['Nombre Cliente', 'cliente'], ['Dirección', 'direccion'], ['Bloque horario', 'bloque'], ['Producto/Plan contratado', 'plan'], ['Zona de Trabajo', 'zona_trabajo'], ['Comuna', 'comuna'], ['Propietario de Red', 'propietario_red'], ['ESTADO COORDINACIÓN', o => o.retirada ? 'RETIRADA DE BANDEJA' : o.estado_coord], ['Observaciones', o => [o.observaciones, o.retirada ? 'Motivo retiro: ' + o.motivo_retiro : ''].filter(Boolean).join(' - ')], ['Despacho que realiza el agendamiento', 'despacho'], ['Fecha adelanto', o => o.fecha_adelanto ? fmtF(o.fecha_adelanto).replace(/-/g, '/') : '']];
const fila = o => COLS_XLS.map(([, k]) => typeof k === 'function' ? k(o) : o[k] ?? '');
function excel(nombre, hojas) {
  const wb = XLSX.utils.book_new();
  for (const [h, L] of hojas) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([COLS_XLS.map(c => c[0]), ...L.map(fila)]), h);
  XLSX.writeFile(wb, nombre);
}

// ---------- Cargas ----------
async function vCargas() {
  const c = await api('/cargas');
  return `<div class="row"><h2>Cargas WFM</h2>${nivel() >= 3 ? '<button class="btn" id="robot">Descargar ahora desde WFM</button>' : ''}</div>
  <div class="grid2"><div class="panel"><h2 style="margin:0 0 6px;font-size:24px">Carga manual</h2>
  <p class="note" style="margin-top:0">Respaldo si el robot falla: sube los exports de WFM (xlsx o csv, uno o varios). Se crean las nuevas, se actualizan solo los campos de WFM y se reparten las nuevas automáticamente.</p>
  <label class="drop" id="drop" for="file">Arrastra aquí los archivos o haz clic para elegirlos<input type="file" id="file" accept=".xlsx,.xls,.csv" multiple hidden></label></div>
  <div class="panel"><h2 style="margin:0 0 6px;font-size:24px">Descarga automática</h2>
  <p class="note" style="margin-top:0">El robot entra a WFM con el usuario dedicado de BIO y baja la agenda de <b>mañana</b> a las 08, 10, 12, 14, 16 y 18 h (hora Chile), todos los días, también en feriados. No requiere ningún PC encendido.</p></div></div>
  <div class="panel scroll"><table><thead><tr><th>Fecha y hora</th><th>Origen</th><th>Agenda</th><th class="n">Leídas</th><th class="n">Nuevas</th><th class="n">Actualizadas</th><th class="n">Descartadas</th><th class="n">Repartidas</th><th>Estado</th></tr></thead><tbody>
  ${c.map(x => `<tr><td style="white-space:nowrap">${esc(hCL(x.fecha_hora))}</td><td>${esc(x.origen)}</td><td>${esc(x.fecha_agenda || '')}</td><td class="n">${x.leidas ?? ''}</td><td class="n">${x.nuevas ?? ''}</td><td class="n">${x.actualizadas ?? ''}</td><td class="n">${x.descartadas ?? ''}</td><td class="n">${x.asignadas ?? ''}</td><td>${x.estado === 'OK' ? '<span class="tag CONFIRMADA">OK</span>' : `<span class="tag RET" title="${esc(x.detalle)}">${esc(x.estado)}</span>`}</td></tr>`).join('') || '<tr><td colspan="9" class="note">Sin cargas todavía.</td></tr>'}
  </tbody></table></div>`;
}
async function subir(files) {
  const archivos = [];
  for (const f of files) {
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: false, raw: f.name.toLowerCase().endsWith('.csv') });
    for (const h of wb.SheetNames) {
      const filas = XLSX.utils.sheet_to_json(wb.Sheets[h], { header: 1, raw: true, defval: '' });
      if (filas.length > 1) archivos.push({ nombre: `${f.name}:${h}`, filas });
    }
  }
  toast('Procesando carga…');
  const r = await api('/cargas', { method: 'POST', body: { archivos } });
  toast(`Carga lista: ${r.nuevas} nuevas, ${r.actualizadas} actualizadas, ${r.asignadas} repartidas${r.cierres ? `, ${r.cierres} cierres` : ''}`);
  render();
}

// ---------- Horarios ----------
async function vHorarios() {
  const base = S.semana || S.me.hoy;
  const d0 = new Date(base + 'T12:00:00Z'); d0.setUTCDate(d0.getUTCDate() - ((d0.getUTCDay() + 6) % 7));
  const dias = [...Array(7)].map((_, i) => { const d = new Date(d0); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().substring(0, 10); });
  const [h, desp] = await Promise.all([api(`/horarios?desde=${dias[0]}&hasta=${dias[6]}`), S.desp.length ? S.desp : api('/m/despachos')]);
  S.desp = desp;
  const t = Object.fromEntries(h.map(x => [x.despacho + '|' + x.fecha, x.turno]));
  const N = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  return `<div class="row"><h2>Horarios de despacho</h2>
  <button class="btn alt" data-sem="-7">← Semana anterior</button><button class="btn alt" data-sem="7">Semana siguiente →</button></div>
  <div class="panel"><h2 class="ph">Carga masiva de horarios</h2>
  <p class="note">1) Descarga la plantilla: trae 4 semanas desde la semana que estás viendo, con los despachos activos y los turnos ya cargados. 2) Complétala en Excel con APERTURA, CIERRE, COMPLETO, LIBRE, VAC o DSO (deja en blanco lo que no quieras cambiar). 3) Súbela: verás un resumen antes de guardar.</p>
  <div class="row"><button class="btn alt" id="hplant" data-desde="${dias[0]}">Descargar plantilla</button>
  <label class="btn">Cargar horarios (Excel)<input type="file" id="hfile" accept=".xlsx,.xls,.csv" hidden></label></div></div>
  <div class="panel scroll hgrid"><table><thead><tr><th>Despacho</th>${dias.map((d, i) => `<th>${N[i]} ${fmtF(d).substring(0, 5)}</th>`).join('')}</tr></thead><tbody>
  ${desp.filter(d => d.activo).map(d => `<tr><td>${esc(d.nombre)}<br><span class="note">${esc(d.grupo)}</span></td>${dias.map(f => `<td><select data-hd="${esc(d.nombre)}" data-hf="${f}" aria-label="Turno ${esc(d.nombre)} ${f}"><option value="">—</option>${TURNOS.map(x => `<option ${t[d.nombre + '|' + f] === x ? 'selected' : ''}>${x}</option>`).join('')}</select></td>`).join('')}</tr>`).join('')}
  </tbody></table></div>
  <p class="note">Región Metropolitana: la agenda de mañana se reparte entre quienes trabajan hoy, 40 % y 40 % para la apertura y 20 % para el turno de cierre (entra a las 11:00). Las órdenes que caen para el mismo día van a quien está en turno en ese momento. Norte: se equilibra entre quienes están en turno. Quien está LIBRE, VAC o DSO no recibe carga.</p>`;
}
// ---------- Carga masiva de horarios ----------
const sumarF = (f, n) => (d => (d.setUTCDate(d.getUTCDate() + n), d.toISOString().substring(0, 10)))(new Date(f + 'T12:00:00Z'));
async function plantillaHorarios(desde) {
  const dias = [...Array(28)].map((_, i) => sumarF(desde, i));
  const h = await api(`/horarios?desde=${dias[0]}&hasta=${dias[27]}`), t = Object.fromEntries(h.map(x => [x.despacho + '|' + x.fecha, x.turno]));
  const filas = [['Despacho', ...dias.map(fmtF)], ...S.desp.filter(d => d.activo).map(d => [d.nombre, ...dias.map(f => t[d.nombre + '|' + f] || '')])];
  const wb = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet(filas); ws['!cols'] = [{ wch: 34 }, ...dias.map(() => ({ wch: 11 }))];
  XLSX.utils.book_append_sheet(wb, ws, 'HORARIOS'); XLSX.writeFile(wb, `Horarios despacho desde ${fmtF(desde)}.xlsx`);
}
function fechaCelda(v) {
  if (typeof v === 'number') { const d = new Date(Math.round((v - 25569) * 864e5)); return d.toISOString().substring(0, 10); }
  const s = String(v ?? '').trim(); let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/))) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}
async function leerHorarios(file) {
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const filas = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
  const cab = filas[0] || [], fechas = cab.map((c, i) => i ? fechaCelda(c) : null);
  const nombres = new Map(S.desp.map(d => [d.nombre.toUpperCase(), d.nombre]));
  const ok = [], sinDesp = new Set(), malos = new Set();
  for (const f of filas.slice(1)) {
    const n = String(f[0] ?? '').trim().toUpperCase(); if (!n) continue;
    const d = nombres.get(n); if (!d) { sinDesp.add(f[0]); continue; }
    f.forEach((v, i) => { const tv = String(v ?? '').trim().toUpperCase(); if (!i || !tv || !fechas[i]) return; if (!TURNOS.includes(tv)) { malos.add(tv); return; } ok.push({ despacho: d, fecha: fechas[i], turno: tv }); });
  }
  S.hcarga = ok;
  const rango = ok.length ? `${fmtF(ok.reduce((a, x) => x.fecha < a ? x.fecha : a, ok[0].fecha))} al ${fmtF(ok.reduce((a, x) => x.fecha > a ? x.fecha : a, ok[0].fecha))}` : '';
  $('dlgc').innerHTML = `<h2 style="margin:0 0 8px">Cargar horarios</h2>
    <p><b>${ok.length}</b> turnos para guardar${rango ? ` (${rango})` : ''}, de ${new Set(ok.map(x => x.despacho)).size} despachos.</p>
    ${sinDesp.size ? `<p class="err">Despachos que no existen (se ignoran): ${[...sinDesp].map(esc).join(', ')}</p>` : ''}
    ${malos.size ? `<p class="err">Turnos no válidos (se ignoran): ${[...malos].map(esc).join(', ')}. Usa ${TURNOS.join(', ')}.</p>` : ''}
    ${fechas.filter(Boolean).length ? '' : '<p class="err">No encontré fechas en la primera fila. Usa la plantilla.</p>'}
    <p style="margin-top:12px"><button class="btn" id="hok" ${ok.length ? '' : 'disabled'}>Guardar ${ok.length} turnos</button></p>`;
  $('dlg').showModal();
}

// ---------- Maestros de Configuración ----------
const MAESTROS = {
  usuarios: { t: 'Usuarios y roles', pk: 'email', cols: [['email', 'Correo'], ['nombre', 'Nombre'], ['rol', 'Rol', ['DESPACHADOR', 'SUPERVISOR', 'ADMIN']], ['despacho', 'Despacho (si es despachador)', () => ['', ...S.despAdm.map(d => d.nombre)]], ['zona', 'Zona (supervisor)', ['', 'RM', 'NORTE']], ['activo', 'Activo', ['1', '0']]] },
  grupos: { t: 'Grupos de reparto', pk: 'nombre', cols: [['nombre', 'Grupo'], ['zona', 'Zona', ['RM', 'NORTE']], ['por_defecto', 'Por defecto de la zona', ['0', '1']], ['descripcion', 'Descripción'], ['activo', 'Activo', ['1', '0']]] },
  despachos: { t: 'Despachos', pk: 'nombre', cols: [['nombre', 'Nombre'], ['grupo', 'Grupo', () => S.grupos.map(g => g.nombre)], ['zona', 'Zona (la define el grupo)', null, true], ['supervisor', 'Supervisor'], ['activo', 'Activo', ['1', '0']]] },
  reglas: { t: 'Reglas de zona (comuna → grupo)', pk: 'comuna', cols: [['comuna', 'Comuna'], ['grupo', 'Grupo', () => S.grupos.map(g => g.nombre)], ['aislada', 'Comuna aislada', ['0', '1']]] },
  estados: { t: 'Estados coordinación', pk: 'nombre', cols: [['nombre', 'Estado'], ['orden', 'Orden en la lista'], ['agendada', 'Cuenta como agendada', ['0', '1']], ['respaldo', 'Respaldo (si es obligatorio)', ['', 'IMAGEN', 'AUDIO']], ['ocultar_despachador', 'Oculta al despachador', ['0', '1']], ['fuera_ruta', 'Fuera de rutas', ['0', '1']], ['activo', 'Activo', ['1', '0']]] },
  tecnicos: { t: 'Técnicos (domicilio para rutas)', pk: 'nombre', cols: [['nombre', 'Nombre'], ['recurso_id', 'ID Recurso WFM'], ['ciudad', 'Ciudad', () => CIUDADES.map(c => c[0])], ['direccion', 'Dirección del domicilio'], ['comuna', 'Comuna'], ['lat', 'Latitud'], ['lng', 'Longitud'], ['solo_reparaciones', 'Solo reparaciones', ['0', '1']], ['activo', 'Activo', ['1', '0']]] },
  turnos: { t: 'Horas de cada turno', pk: 'turno', cols: [['turno', 'Turno'], ['hora_inicio', 'Inicio'], ['hora_fin', 'Fin']] },
};
const campo = (c, v, id) => {
  if (c[3]) return `<span class="note">${esc(v)}</span>`;
  let ops = typeof c[2] === 'function' ? c[2]() : c[2];
  if (!ops) return `<input id="${id}" value="${esc(v)}">`;
  if (v && !ops.includes(String(v))) ops = [String(v), ...ops];
  const sino = ops.length === 2 && ops.includes('0') && ops.includes('1');   // campos Sí/No: se guardan como 1/0
  return `<select id="${id}">${ops.map(o => `<option value="${esc(o)}" ${String(v ?? '') === o ? 'selected' : ''}>${sino ? (o === '1' ? 'Sí' : 'No') : esc(o)}</option>`).join('')}</select>`;
};
// ---------- Configuración (supervisores y administradores) ----------
const CONFIG = [
  ['Reparto de la carga', [['horarios', 'Horarios', 2], ['despachos', 'Despachos', 2], ['grupos', 'Grupos de reparto', 2], ['reglas', 'Reglas de zona', 2], ['turnos', 'Horas de cada turno', 2]]],
  ['Gestión de órdenes', [['estados', 'Estados coordinación', 2], ['ajustes', 'Ajustes', 3]]],
  ['Rutas y técnicos', [['tecnicos', 'Técnicos', 2], ['traslados', 'Traslados', 2]]],
  ['Datos y acceso', [['cargas', 'Cargas WFM', 2], ['usuarios', 'Usuarios y roles', 3], ['auditoria', 'Auditoría', 3]]],
];
const cfgOk = k => CONFIG.some(([, L]) => L.some(x => x[0] === k && nivel() >= x[2]));
async function vConfig() {
  const k = cfgOk(S.cfg) ? S.cfg : 'horarios'; S.cfg = k;
  const nav = `<div class="row"><h2>Configuración</h2></div><nav class="cfgnav" aria-label="Configuración">${CONFIG.map(([g, L]) => { const v = L.filter(x => nivel() >= x[2]); return v.length ? `<div><small>${g}</small>${v.map(x => `<a href="#config/${x[0]}" class="${x[0] === k ? 'on' : ''}">${x[1]}</a>`).join('')}</div>` : ''; }).join('')}</nav>`;
  let cuerpo;
  if (k === 'horarios') cuerpo = await vHorarios();
  else if (k === 'traslados') cuerpo = await vTraslados();
  else if (k === 'cargas') cuerpo = await vCargas();
  else if (k === 'ajustes') cuerpo = await vAjustes();
  else if (k === 'auditoria') { const a = await api('/auditoria'); cuerpo = `<div class="panel scroll"><h2 class="ph">Auditoría (últimos 200 cambios)</h2><table><thead><tr><th>Fecha y hora</th><th>Usuario</th><th>Acción</th><th>Orden</th><th>Detalle</th></tr></thead><tbody>${a.map(x => `<tr><td style="white-space:nowrap">${esc(hCL(x.ts))}</td><td>${esc(x.usuario)}</td><td>${esc(x.accion)}</td><td>${esc(x.id_ofsc || '')}</td><td class="note" style="max-width:40em;word-break:break-word">${esc(x.detalle)}</td></tr>`).join('')}</tbody></table></div>`; }
  else { S.maestro = k; cuerpo = await vMaestro(k); }
  return nav + cuerpo;
}
async function vAjustes() {
  const est = await api('/estado').catch(() => ({}));
  return `<div class="panel"><h2 class="ph">Ajustes</h2><label style="display:flex;gap:10px;align-items:center"><select id="ajresp" aria-label="Respaldo obligatorio"><option value="0">No</option><option value="1" ${S.me.respaldo_obligatorio ? 'selected' : ''}>Sí</option></select>
  <span><b>Respaldo obligatorio al confirmar</b>: pide el respaldo que indica cada estado en Estados coordinación (hoy imagen en CONFIRMADA WHATSAPP y audio en CONFIRMADA DIAL). Con "No" se confirma sin adjuntar nada.</span></label></div>
  <div class="panel"><h2 class="ph">Estado de las conexiones</h2><table><tbody>
  <tr><td>Robot WFM (usuario y clave)</td><td>${est.robot ? '<span class="tag CONFIRMADA">Configurado</span>' : '<span class="tag RET">Falta configurar</span>'}</td></tr>
  <tr><td>Correo de invitaciones (Microsoft 365)</td><td>${est.correo ? '<span class="tag CONFIRMADA">Configurado</span>' : '<span class="tag RET">Falta configurar</span>'}</td></tr></tbody></table></div>`;
}
async function vMaestro(m) {
  const def = MAESTROS[m];
  const [rows, est, grupos] = await Promise.all([api('/m/' + m), api('/estado').catch(() => ({})), api('/m/grupos')]);
  S.grupos = grupos;
  if (m === 'usuarios' || m === 'despachos') S.despAdm = await api('/m/despachos');
  const sinDef = ['RM', 'NORTE'].filter(z => !grupos.some(g => g.zona === z && +g.por_defecto && +g.activo));
  const admin = nivel() >= 3;
  return `${m === 'usuarios' && !est.correo ? '<div class="err">El envío de invitaciones por correo aún no está configurado. Mientras tanto, envía el enlace de la plataforma a cada persona.</div>' : ''}
  ${['grupos', 'reglas', 'despachos'].includes(m) && sinDef.length ? `<div class="err">La zona ${sinDef.join(' y ')} no tiene grupo por defecto: las comunas sin regla de esa zona no se repartirán. Marca uno en Grupos de reparto.</div>` : ''}
  <div class="panel scroll"><h2 style="margin:0 0 8px;font-size:24px">${def.t}</h2>${AYUDA[m] ? `<p class="note" style="margin-top:0">${AYUDA[m]}</p>` : ''}<table class="stack"><thead><tr>${def.cols.map(c => `<th>${c[1]}</th>`).join('')}<th></th></tr></thead><tbody>
  ${rows.map((r, i) => `<tr>${def.cols.map((c, j) => `<td class="edit">${campo(c, r[c[0]], `m${i}_${j}`)}</td>`).join('')}<td style="white-space:nowrap"><button class="btn" data-save="${i}">Guardar</button> ${m === 'usuarios' ? `<button class="btn alt" data-inv="${esc(r.email)}">Invitar</button> ` : ''}${m === 'estados' && r.nombre !== 'PENDIENTE' ? `<button class="btn alt" data-eren="${esc(r.nombre)}">Renombrar</button> ` : ''}${m === 'despachos' ? `${admin ? `<button class="btn alt" data-unif="${esc(r.nombre)}">Unificar en…</button> ` : ''}${+r.activo ? `<button class="btn alt" data-lib="${esc(r.nombre)}">Sacar del reparto</button> ` : ''}` : ''}<button class="btn alt" data-del="${esc(r[def.pk])}">Borrar</button></td></tr>`).join('')}
  <tr>${def.cols.map((c, j) => `<td class="edit">${campo(c, '', `mN_${j}`)}</td>`).join('')}<td><button class="btn" data-save="N">Agregar</button></td></tr>
  </tbody></table></div>`;
}
const AYUDA = {
  despachos: 'Personas que reciben órdenes. Su zona la define el grupo. La columna Supervisor es solo informativa.',
  grupos: 'Cada orden va al grupo de la regla de su comuna; si su comuna no tiene regla, al grupo marcado como por defecto de su zona.',
  reglas: 'Comuna → grupo de reparto. "Comuna aislada" muestra el triángulo ⚠ en la Bandeja.',
  turnos: 'Horario de cada turno. El reparto mira el turno de cada despachador en Horarios.',
  estados: 'Estados que se pueden elegir en Estado coordinación. Un estado en uso no se borra: desactívalo o renómbralo. PENDIENTE es fijo.',
  tecnicos: 'Domicilio de cada técnico para proponer rutas. Al guardar una dirección se ubica en el mapa.',
  usuarios: 'Quién entra a la plataforma y con qué rol. Solo entra quien está activo.',
};


// ---------- Historial de Estado coordinación ----------
const hCLs = ts => ts ? new Date(ts.replace(' ', 'T') + 'Z').toLocaleString('es-CL', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
async function vHistorial() {
  S.hd ??= S.me.hoy; S.hh ??= S.me.hoy;
  if (!S.desp.length) S.desp = await api('/m/despachos');
  const p = new URLSearchParams({ desde: S.hd, hasta: S.hh, zona: S.hz || '', despacho: S.hdp || '', estado: S.hes || '', id: S.hid || '', accion: S.hac || '' });
  const L = S.hist = await api('/historial?' + p);
  const porEst = {}; for (const x of L.filter(x => x.accion !== 'DEVUELTA')) porEst[x.estado_nuevo] = (porEst[x.estado_nuevo] || 0) + 1;
  const sel = (id, lbl, ops, v) => `<select id="${id}" aria-label="${lbl}"><option value="">${lbl}</option>${ops.map(o => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  return `<div class="row"><h2>Historial de Estado coordinación</h2>
  <label class="note">Desde <input type="date" id="hd" value="${S.hd}"></label><label class="note">Hasta <input type="date" id="hh" value="${S.hh}"></label>
  ${S.me.zona ? '' : sel('hz', 'Todas las zonas', ['RM', 'NORTE'], S.hz)}
  ${sel('hdp', 'Todos los despachos', S.desp.map(d => d.nombre), S.hdp)}
  ${sel('hes', 'Todos los estados', S.me.estados_todos, S.hes)}
  <select id="hac" aria-label="Acción"><option value="">Todas las acciones</option><option value="CAMBIO_ESTADO" ${S.hac === 'CAMBIO_ESTADO' ? 'selected' : ''}>Cambios de estado</option><option value="DEVUELTA" ${S.hac === 'DEVUELTA' ? 'selected' : ''}>Devoluciones</option></select>
  <input id="hid" placeholder="ID OFSC" value="${esc(S.hid || '')}" style="width:130px">
  <button class="btn alt" id="hxls">Exportar a Excel</button></div>
  <div class="kpis"><div class="kpi"><b class="big">${L.filter(x => x.accion !== 'DEVUELTA').length}</b><span>Cambios de estado</span></div>
  <div class="kpi"><b class="big">${L.filter(x => x.accion === 'DEVUELTA').length}</b><span>Devoluciones</span></div>
  <div class="kpi"><b class="big">${new Set(L.map(x => x.id_ofsc)).size}</b><span>Órdenes distintas</span></div>
  ${Object.entries(porEst).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([e, v]) => `<div class="kpi"><b class="big">${v}</b><span>${esc(e.toLowerCase())}</span></div>`).join('')}</div>
  <div class="panel scroll"><table class="stack"><thead><tr><th>Fecha y hora</th><th>Acción</th><th>ID OFSC</th><th>Fecha agenda</th><th>Zona</th><th>Despacho</th><th>Estado anterior</th><th>Estado nuevo</th><th>Hecho por</th><th>Observaciones / motivo</th></tr></thead><tbody>
  ${L.slice(0, 1000).map(x => `<tr><td style="white-space:nowrap">${esc(hCLs(x.ts))}</td><td>${x.accion === 'DEVUELTA' ? '<span class="tag RET">Devuelta al despachador</span>' : 'Cambio de estado'}</td><td><a href="#" data-hist="${esc(x.id_ofsc)}">${esc(x.id_ofsc)}</a></td><td>${esc(fmtF(x.fecha_agenda))}</td><td>${esc(x.zona)}</td><td>${esc(x.despacho)}</td><td>${x.estado_anterior ? tag(x.estado_anterior) : '<span class="note">—</span>'}</td><td>${tag(x.estado_nuevo)}${x.fecha_adelanto ? `<span class="tec">al ${esc(fmtF(x.fecha_adelanto))}</span>` : ''}</td><td>${esc(x.usuario_nombre || x.usuario)}</td><td>${esc(x.observaciones)}</td></tr>`).join('') || '<tr><td colspan="10" class="note">Sin cambios de estado en el período.</td></tr>'}
  </tbody></table>${L.length > 1000 ? `<p class="note">Se muestran los 1.000 más recientes de ${L.length}. Exporta a Excel para verlos todos.</p>` : ''}</div>
  <p class="note">Cada cambio de Estado coordinación y cada devolución de una orden al despachador queda registrado con fecha y hora de Chile y quién lo hizo. Los cambios hechos antes del 09-12-2026 aparecen sin estado anterior.</p>`;
}
function excelHistorial() {
  const cab = ['Fecha y hora', 'Acción', 'ID OFSC', 'Fecha agenda', 'Zona', 'Despacho', 'Tipo de actividad', 'Comuna', 'Estado anterior', 'Estado nuevo', 'Adelantada al', 'Cambiado por', 'Correo', 'Observaciones'];
  const filas = (S.hist || []).map(x => [hCLs(x.ts), x.accion === 'DEVUELTA' ? 'Devuelta al despachador' : 'Cambio de estado', x.id_ofsc, fmtF(x.fecha_agenda), x.zona, x.despacho, x.tipo_actividad, x.comuna, x.estado_anterior || '', x.estado_nuevo, x.fecha_adelanto ? fmtF(x.fecha_adelanto) : '', x.usuario_nombre || '', x.usuario, x.observaciones || '']);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cab, ...filas]), 'HISTORIAL ESTADOS');
  XLSX.writeFile(wb, `HISTORIAL ESTADOS ${fmtF(S.hd)}${S.hd !== S.hh ? ' a ' + fmtF(S.hh) : ''}.xlsx`);
}

// ---------- Mapa, distancias y rutas ----------
const CIUDADES = [['ARICA', 'Arica'], ['IQUIQUE', 'Iquique'], ['ALTO HOSPICIO', 'Alto Hospicio'], ['POZO ALMONTE', 'Pozo Almonte'], ['ANTOFAGASTA', 'Antofagasta'], ['CALAMA', 'Calama'], ['MEJILLONES', 'Mejillones'], ['TOCOPILLA', 'Tocopilla'], ['COPIAPO', 'Copiapó'], ['VALLENAR', 'Vallenar'], ['RM', 'Región Metropolitana']];
const PALETA = ['#173D6B', '#CC263B', '#1f7a4d', '#a86a00', '#6b3fa0', '#0f7c8a', '#b0418e', '#4d6b17', '#8a4b0f', '#3b5bdb', '#c2410c', '#0e7490'];
const COLOR_TIPO = t => /instal/i.test(t) ? '#3b82c4' : /repar/i.test(t) ? '#d97706' : /retiro/i.test(t) ? '#7c3aed' : '#0f9d76';
const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;
let leafletListo;
function cargarLeaflet() {
  return leafletListo ??= new Promise((ok, err) => {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'; document.head.appendChild(l);
    const sc = document.createElement('script'); sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js'; sc.onload = ok; sc.onerror = () => err(new Error('No se pudo cargar el mapa')); document.head.appendChild(sc);
  });
}
function nuevoMapa(id, centro, zoom) {
  const m = L.map(id, { scrollWheelZoom: true }).setView(centro, zoom);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(m);
  return m;
}
const pin = (color, txt = '') => L.divIcon({ className: 'pin', html: `<span style="background:${color}">${esc(txt)}</span>`, iconSize: [22, 22], iconAnchor: [11, 11] });
const casa = color => L.divIcon({ className: 'pin casa', html: `<span style="background:${color}">⌂</span>`, iconSize: [26, 26], iconAnchor: [13, 13] });
const selCiudad = (id, v) => `<select id="${id}" aria-label="Ciudad">${CIUDADES.map(([k, n]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${n}</option>`).join('')}</select>`;

async function vMapa() {
  S.ciudad ??= S.me.zona === 'NORTE' ? 'ANTOFAGASTA' : 'RM';
  const d = await api(`/mapa?fecha=${$('fecha').value}&ciudad=${encodeURIComponent(S.ciudad)}`);
  S.mapaData = d;
  const con = d.ordenes.filter(o => o.lat != null), sin = d.ordenes.length - con.length;
  setTimeout(() => dibujarMapa(d), 0);
  return `<div class="row"><h2>Mapa de órdenes</h2>${selCiudad('ciudad', S.ciudad)}
  <span class="note">${con.length} órdenes en el mapa${sin ? ` · ${sin} sin ubicación en WFM` : ''}</span>
  <span class="leg">${[['Instalación', '#3b82c4'], ['Reparación', '#d97706'], ['Postventa', '#0f9d76'], ['Retiro', '#7c3aed']].map(([k, c]) => `<span><i style="background:${c}"></i>${k}</span>`).join('')}${nivel() >= 2 ? '<span><i style="background:#173D6B"></i>Domicilio técnico</span>' : ''}</span></div>
  <div class="mapgrid"><div id="mapa" class="mapa"></div>
  <div class="panel"><h2 class="ph">Contador de distancias</h2>
  <p class="note" style="margin-top:0">Escribe los ID OFSC en el orden del recorrido (uno por línea o separados por coma), o haz clic en los puntos del mapa para agregarlos.</p>
  <textarea id="dids" rows="5" style="width:100%" placeholder="128500670&#10;128721310">${esc(S.dids || '')}</textarea>
  <p><button class="btn" id="dcalc">Calcular distancia</button> <button class="btn alt" id="dlimp">Limpiar</button></p>
  <div id="dres"></div></div></div>`;
}
function dibujarMapa(d) {
  cargarLeaflet().then(() => {
    const c = d.ciudades.find(x => x.id === d.ciudad);
    if (S.map) S.map.remove();
    const m = S.map = nuevoMapa('mapa', c.centro, c.zoom);
    const pts = [];
    for (const o of d.ordenes.filter(o => o.lat != null)) {
      pts.push([o.lat, o.lng]);
      L.marker([o.lat, o.lng], { icon: pin(COLOR_TIPO(o.tipo_actividad)) }).addTo(m)
        .bindTooltip(`<b>${esc(o.id_ofsc)}</b> · ${esc(o.tipo_actividad)}<br>${esc(o.direccion)}, ${esc(o.comuna)}<br>Bloque ${esc(o.bloque)} · ${esc(o.estado_coord)}<br>Despacho: ${esc(o.despacho || '—')}${o.tecnico ? '<br>Técnico WFM: ' + esc(o.tecnico) : ''}`)
        .on('click', () => { const t = $('dids'); if (t) { t.value = (t.value.trim() ? t.value.trim() + '\n' : '') + o.id_ofsc; S.dids = t.value; } });
    }
    for (const t of d.tecnicos) L.marker([t.lat, t.lng], { icon: casa('#173D6B') }).addTo(m).bindTooltip(`Domicilio de ${esc(t.nombre)}${t.solo_reparaciones ? ' (solo reparaciones)' : ''}`);
    if (pts.length > 1) m.fitBounds(pts, { padding: [30, 30], maxZoom: 15 });
  }).catch(fail);
}
async function calcularDistancia() {
  const ids = $('dids').value.split(/[\s,;]+/).filter(Boolean); S.dids = $('dids').value;
  const r = await api('/distancias', { method: 'POST', body: { ids } });
  $('dres').innerHTML = `<table><thead><tr><th>Tramo</th><th class="n">km</th><th class="n">min</th></tr></thead><tbody>
  ${r.tramos.map((t, i) => `<tr><td>${esc(r.puntos[i].id_ofsc)} → ${esc(r.puntos[i + 1].id_ofsc)}</td><td class="n">${t.km}</td><td class="n">${t.min}</td></tr>`).join('')}
  <tr style="font-weight:700"><td>Total</td><td class="n">${r.total_km}</td><td class="n">${r.total_min}</td></tr></tbody></table>
  <p class="note">${r.fuente === 'calles' ? 'Distancia por calles; el tiempo incluye 15 % por tráfico.' : 'Estimación en línea recta (el servicio de calles no respondió).'}</p>`;
  if (S.map) { S.ruta?.remove(); S.ruta = L.polyline(r.trazado, { color: '#CC263B', weight: 4 }).addTo(S.map); S.map.fitBounds(S.ruta.getBounds(), { padding: [30, 30] }); }
}

async function vRutas() {
  S.rciudad ??= S.me.zona === 'NORTE' ? 'ANTOFAGASTA' : 'RM';
  const d = S.rdata && S.rdata.ciudad === S.rciudad && S.rdata.fecha === $('fecha').value ? S.rdata : null;
  const cab = `<div class="row"><h2>Rutas propuestas por técnico</h2>${selCiudad('rciudad', S.rciudad)}
  <button class="btn" id="rprop">${d ? 'Recalcular' : 'Proponer rutas'}</button>${d ? '<button class="btn alt" id="rxls">Exportar a Excel</button>' : ''}</div>`;
  if (!d) return cab + `<p class="note">Elige la ciudad y presiona Proponer rutas. Se usan las órdenes de la fecha de agenda con ubicación en WFM (sin las rechazadas, canceladas, duplicadas, reagendadas ni con dirección errada) y los técnicos con domicilio cargado en Configuración › Técnicos. Cada técnico sale de su casa a las 08:00 y recibe al menos 4 actividades; los de solo reparaciones reciben solo reparaciones.</p>`;
  const ini = 7 * 60, finD = Math.max(21 * 60, ...d.rutas.map(r => r.fin + 30)), w = finD - ini;
  const x = m => `${(m - ini) / w * 100}%`, ancho = (a, b) => `${Math.max((b - a) / w * 100, .4)}%`;
  const ords = Object.fromEntries(d.ordenes.map(o => [o.id_ofsc, o]));
  const horas = []; for (let h = 7; h * 60 <= finD; h++) horas.push(h);
  setTimeout(() => dibujarRutas(d), 0);
  return cab + `<div class="kpis"><div class="kpi"><b class="big">${d.rutas.length}</b><span>Técnicos en ruta</span></div>
  <div class="kpi"><b class="big">${d.rutas.reduce((t, r) => t + r.paradas.length, 0)}</b><span>Actividades asignadas</span></div>
  <div class="kpi ${d.sin_asignar.length ? 'hl' : ''}"><b class="big">${d.sin_asignar.length}</b><span>Sin asignar</span></div>
  <div class="kpi"><b class="big">${Math.round(d.rutas.reduce((t, r) => t + r.km, 0))}</b><span>km totales</span></div></div>
  ${d.tecnicos_sin_domicilio.length ? `<div class="err">Técnicos sin domicilio ubicado (no entran en la propuesta): ${d.tecnicos_sin_domicilio.map(esc).join(', ')}. Corrige su dirección en Configuración › Técnicos.</div>` : ''}
  ${!d.tecnicos.length ? '<div class="err">No hay técnicos con domicilio en esta ciudad. Cárgalos en Configuración › Técnicos.</div>' : ''}
  ${d.sin_ubicacion.length ? `<p class="note">${d.sin_ubicacion.length} órdenes sin coordenadas en WFM quedaron fuera: ${d.sin_ubicacion.map(esc).join(', ')}</p>` : ''}
  <div class="panel scroll gantt"><div class="gh"><div class="gl">Técnico</div><div class="gt">${horas.map(h => `<span style="left:${x(h * 60)}">${h}</span>`).join('')}</div></div>
  ${d.rutas.map((r, i) => `<div class="gr"><div class="gl"><i style="background:${PALETA[i % PALETA.length]}"></i>${esc(r.tecnico)} <small>(${r.paradas.length}${r.solo_reparaciones ? ' · rep.' : ''} · ${r.km} km)</small></div><div class="gt">${horas.map(h => `<b style="left:${x(h * 60)}"></b>`).join('')}
    ${r.paradas.map(p => { const o = ords[p.id_ofsc] || {}; return `<span class="via" style="left:${x(p.llegada - p.viaje_min)};width:${ancho(p.llegada - p.viaje_min, p.llegada)}" title="Viaje ${p.viaje_km} km · ${p.viaje_min} min"></span>${p.inicio > p.llegada ? `<span class="esp" style="left:${x(p.llegada)};width:${ancho(p.llegada, p.inicio)}" title="Espera hasta el bloque"></span>` : ''}<span class="act" style="left:${x(p.inicio)};width:${ancho(p.inicio, p.fin)};background:${COLOR_TIPO(o.tipo_actividad)}" title="${esc(p.id_ofsc)} · ${esc(o.tipo_actividad)}\n${esc(o.direccion)}, ${esc(o.comuna)}\nBloque ${esc(o.bloque)} · ${hhmm(p.inicio)}–${hhmm(p.fin)}\nViaje ${p.viaje_km} km, ${p.viaje_min} min">${esc(p.id_ofsc)}, ${esc((o.tipo_actividad || '').substring(0, 5))}</span>`; }).join('')}</div></div>`).join('')}
  </div>
  <p class="note">Gris: viaje · rayado: espera hasta el inicio del bloque · color: actividad (${[['Instalación', '#3b82c4'], ['Reparación', '#d97706'], ['Postventa', '#0f9d76'], ['Retiro', '#7c3aed']].map(([k, c]) => `<b style="color:${c}">${k}</b>`).join(', ')}). ${d.fuente === 'calles' ? 'Tiempos por calles con 15 % extra por tráfico.' : 'Tiempos estimados en línea recta (el servicio de calles no respondió).'} Es una propuesta: no cambia nada en WFM.</p>
  <div class="panel scroll"><h2 class="ph">Kilómetros por técnico con la ruta propuesta</h2><table><thead><tr><th>Técnico</th><th>Sale desde</th><th class="n">Actividades</th><th class="n">km a recorrer</th><th class="n">Tiempo de viaje</th><th>Salida</th><th>Termina</th></tr></thead><tbody>
  ${[...d.rutas].sort((a, b) => b.km - a.km).map(r => { const t = d.tecnicos.find(x => x.nombre === r.tecnico) || {}; return `<tr><td>${esc(r.tecnico)}${r.solo_reparaciones ? ' <span class="tag">Solo reparaciones</span>' : ''}</td><td>${t.traslado ? '<span class="tag RET">Traslado</span> domicilio temporal' : 'Su domicilio'}</td><td class="n">${r.paradas.length}</td><td class="n"><b>${r.km}</b></td><td class="n">${hhmm(r.viaje_min)}</td><td>${hhmm(r.salida)}</td><td>${hhmm(r.fin)}</td></tr>`; }).join('')}
  <tr style="font-weight:700"><td>Total</td><td></td><td class="n">${d.rutas.reduce((t, r) => t + r.paradas.length, 0)}</td><td class="n">${Math.round(d.rutas.reduce((t, r) => t + r.km, 0) * 10) / 10}</td><td class="n">${hhmm(d.rutas.reduce((t, r) => t + r.viaje_min, 0))}</td><td></td><td></td></tr></tbody></table>
  <p class="note">km desde el domicilio (o domicilio temporal, si está trasladado) hasta la última actividad, por calles.</p></div>
  <div id="rmapa" class="mapa" style="height:460px"></div>
  ${d.sin_asignar.length ? `<div class="panel scroll"><h2 class="ph">Sin asignar</h2><table><thead><tr><th>ID OFSC</th><th>Tipo</th><th>Bloque</th><th>Dirección</th><th>Motivo</th></tr></thead><tbody>${d.sin_asignar.map(s => { const o = ords[s.id_ofsc] || {}; return `<tr><td>${esc(s.id_ofsc)}</td><td>${esc(o.tipo_actividad)}</td><td>${esc(o.bloque)}</td><td>${esc(o.direccion)}, ${esc(o.comuna)}</td><td>${esc(s.motivo)}</td></tr>`; }).join('')}</tbody></table></div>` : ''}
  <div class="panel scroll"><h2 class="ph">Detalle de rutas</h2><table><thead><tr><th>Técnico</th><th class="n">#</th><th>ID OFSC</th><th>Tipo</th><th>Bloque</th><th>Dirección</th><th>Llegada</th><th>Inicio</th><th>Fin</th><th class="n">Viaje km</th><th class="n">Viaje min</th><th>Técnico hoy en WFM</th></tr></thead><tbody>
  ${d.rutas.flatMap(r => r.paradas.map((p, k) => { const o = ords[p.id_ofsc] || {}; return `<tr><td>${k ? '' : esc(r.tecnico)}</td><td class="n">${k + 1}</td><td>${esc(p.id_ofsc)}</td><td>${esc(o.tipo_actividad)}</td><td>${esc(o.bloque)}</td><td>${esc(o.direccion)}, ${esc(o.comuna)}</td><td>${hhmm(p.llegada)}</td><td>${hhmm(p.inicio)}</td><td>${hhmm(p.fin)}</td><td class="n">${p.viaje_km}</td><td class="n">${p.viaje_min}</td><td>${esc(o.tecnico || '')}</td></tr>`; })).join('')}</tbody></table></div>`;
}
// Fecha de adelanto (estado ADELANTA): se elige en un cuadro al marcar ADELANTA y se puede corregir en la fila
const diaAntes = f => (d => (d.setUTCDate(d.getUTCDate() - 1), d.toISOString().substring(0, 10)))(new Date(f + 'T12:00:00Z'));
const adel = (o, src) => o.estado_coord === 'ADELANTA' ? `<span class="tec adel${o.fecha_adelanto ? '' : ' falta'}">Adelantada al <input type="date" data-adel="${esc(o.id_ofsc)}" data-src="${src}" value="${esc(o.fecha_adelanto || '')}" min="${S.me.hoy}" max="${diaAntes(o.fecha_agenda)}" aria-label="Fecha de adelanto"></span>` : '';
function pedirAdelanto(id, src) {
  const o = (src === 'fut' ? S.fut : S.ord).find(x => x.id_ofsc === id); if (!o) return;
  S.adelPend = id;
  $('dlgc').innerHTML = `<h2 style="margin:0 0 8px">Adelantar orden ${esc(id)}</h2><p>Agendada para el <b>${fmtF(o.fecha_agenda)}</b>. ¿A qué día se adelanta?</p>
    <p><input type="date" id="adf" min="${S.me.hoy}" max="${diaAntes(o.fecha_agenda)}" value="${S.me.hoy <= diaAntes(o.fecha_agenda) ? (S.me.manana <= diaAntes(o.fecha_agenda) ? S.me.manana : S.me.hoy) : ''}"></p>
    <p style="margin-top:12px"><button class="btn" data-adok="${esc(id)}" data-src="${src}">Guardar como ADELANTA</button></p>`;
  $('dlg').showModal();
}
async function guardarOrden(id, src, body) {
  const o = await api('/ordenes/' + encodeURIComponent(id), { method: 'PATCH', body });
  const m = L => L.map(x => x.id_ofsc === id ? { ...x, ...o } : x);
  if (src === 'fut') S.fut = m(S.fut); else S.ord = m(S.ord);
  return (src === 'fut' ? S.fut : S.ord).find(x => x.id_ofsc === id) || o;
}

// ---------- Respaldo de confirmación: imagen (WhatsApp) o audio (llamada) ----------
const RESPALDO = new Proxy({}, { get: (_, e) => (S.me?.estados_info || []).find(x => x.nombre === e)?.respaldo || undefined });
const ocultoDesp = e => nivel() < 2 && (S.me?.estados_info || []).some(x => x.nombre === e && +x.ocultar_despachador);
const clip = (o, src) => o.adjuntos ? `<a href="#" class="tec clip" data-adjs="${esc(o.id_ofsc)}">📎 ${o.adjuntos} respaldo${o.adjuntos > 1 ? 's' : ''}</a>` : '';
function pedirRespaldo(id, src, estado) {
  const tipo = RESPALDO[estado], img = tipo === 'IMAGEN';
  S.adelPend = id; S.resp = { id, src, estado, tipo, archivo: null };
  $('dlgc').innerHTML = `<h2 style="margin:0 0 8px">${esc(estado)} · orden ${esc(id)}</h2>
    <p>${img ? 'Adjunta la <b>imagen de la conversación de WhatsApp</b> con el cliente. Puedes elegir el archivo o pegar una captura con Ctrl+V.' : 'Adjunta el <b>archivo de audio del Dial</b> con el cliente (mp3, m4a, wav, ogg…).'}</p>
    <p><input type="file" id="respf" accept="${img ? 'image/*' : 'audio/*,.m4a,.amr,.3gp,.opus'}"></p>
    <div id="respv" class="respv"></div>
    <p style="margin-top:12px"><button class="btn" id="respok" disabled>Subir y confirmar</button></p>`;
  $('dlg').showModal();
}
async function comprimir(file) {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.size < 400 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file), k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.82));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}
async function elegirRespaldo(file) {
  if (!S.resp || !file) return;
  S.resp.archivo = S.resp.tipo === 'IMAGEN' ? await comprimir(file) : file;
  const url = URL.createObjectURL(S.resp.archivo);
  $('respv').innerHTML = S.resp.tipo === 'IMAGEN' ? `<img src="${url}" alt="Vista previa">` : `<audio controls src="${url}"></audio>`;
  $('respv').insertAdjacentHTML('beforeend', `<p class="note">${esc(S.resp.archivo.name || 'captura')} · ${(S.resp.archivo.size / 1048576).toFixed(2)} MB</p>`);
  $('respok').disabled = false;
}
async function subirRespaldo() {
  const r = S.resp; if (!r?.archivo) return;
  $('respok').disabled = true; $('respok').textContent = 'Subiendo…';
  const fd = new FormData(); fd.append('tipo', r.tipo); fd.append('archivo', r.archivo, r.archivo.name || (r.tipo === 'IMAGEN' ? 'captura.png' : 'audio'));
  const res = await fetch('/api/ordenes/' + encodeURIComponent(r.id) + '/adjuntos', { method: 'POST', body: fd });
  const j = await res.json().catch(() => ({})); if (!res.ok) { $('respok').disabled = false; $('respok').textContent = 'Subir y confirmar'; throw new Error(j.error || 'No se pudo subir el archivo'); }
  const sel = r.src === 'fut' ? 'fid' : 'id', obs = document.querySelector(`input[data-${r.src === 'fut' ? 'fk' : 'k'}="observaciones"][data-${sel}="${CSS.escape(r.id)}"]`);
  const prev = (r.src === 'fut' ? S.fut : S.ord).find(x => x.id_ofsc === r.id);
  const o = await guardarOrden(r.id, r.src, { estado_coord: r.estado, observaciones: obs ? obs.value : undefined });
  o.adjuntos = (prev?.adjuntos || 0) + 1;
  S.adelPend = null; S.resp = null; $('dlg').close(); toast(`Orden ${r.id}: ${r.estado} con respaldo adjunto. Quedó registrado en el historial.`); return render();
}
async function verRespaldos(id) {
  const L = await api('/ordenes/' + encodeURIComponent(id) + '/adjuntos');
  $('dlgc').innerHTML = `<h2 style="margin:0 0 8px">Respaldos de la orden ${esc(id)}</h2>` + (L.map(a => `<div class="respv"><p class="note">${a.tipo === 'IMAGEN' ? 'Imagen WhatsApp' : 'Audio Dial'} · ${esc(hCL(a.creado))} · ${esc(a.usuario)} · <a href="/api/adjuntos/${a.id}" target="_blank" rel="noopener">abrir</a></p>${a.tipo === 'IMAGEN' ? `<img src="/api/adjuntos/${a.id}" alt="Conversación">` : `<audio controls preload="none" src="/api/adjuntos/${a.id}"></audio>`}</div>`).join('') || '<p class="note">Sin respaldos.</p>');
  $('dlg').showModal();
}

// ---------- Carga futura: adelantar actividades de los próximos días ----------
async function vFutura() {
  const sup = nivel() >= 2, r = await api('/futura/resumen');
  if (!S.ffut || S.ffut < r.desde || S.ffut > r.hasta) S.ffut = r.desde;
  if (sup && !S.desp.length) S.desp = await api('/m/despachos');
  S.fut = await api('/futura?fecha=' + S.ffut);
  const dias = []; for (let f = r.desde; f <= r.hasta; f = (d => (d.setUTCDate(d.getUTCDate() + 1), d.toISOString().substring(0, 10)))(new Date(f + 'T12:00:00Z'))) dias.push(f);
  const porDia = Object.fromEntries(r.dias.map(d => [d.fecha, d]));
  const L = S.fut.filter(o => (S.ff === 'TODOS' || !S.ff || o.estado_coord === S.ff) && (!S.fq || `${o.id_ofsc} ${o.id_externo} ${o.comuna} ${o.cliente} ${o.rut} ${o.direccion} ${o.telefono}`.toLowerCase().includes(S.fq.toLowerCase())));
  return `<div class="row"><h2>Carga futura</h2><input type="date" id="ffut" min="${r.desde}" max="${r.hasta}" value="${S.ffut}" aria-label="Fecha"></div>
  <p class="note">Instalaciones de los próximos días, bajadas de WFM por el robot. No entran en la Bandeja ni se reparten: sirven para adelantar actividades cuando hay poca carga. ${sup ? 'Cuando un despachador gestiona una orden, queda a su nombre.' : 'Al cambiar el estado o escribir una observación, la orden queda a tu nombre y deja de verse para los demás despachadores.'}</p>
  <div class="cal">${dias.map(f => { const d = porDia[f] || { total: 0, pendientes: 0, gestionadas: 0 }; const dt = new Date(f + 'T12:00:00Z');
    return `<button class="dia ${f === S.ffut ? 'on' : ''}" data-ffut="${f}"><small>${dt.toLocaleDateString('es-CL', { weekday: 'long', timeZone: 'UTC' })}</small><b>${dt.getUTCDate()}</b><small>${dt.toLocaleDateString('es-CL', { month: 'short', timeZone: 'UTC' }).replace('.', '')}</small><span>${d.total} inst. · ${d.gestionadas} gest.</span></button>`; }).join('')}</div>
  <div class="row"><select id="ff" aria-label="Estado">${['TODOS', ...S.me.estados_todos].map(e => `<option ${e === (S.ff || 'TODOS') ? 'selected' : ''}>${e}</option>`).join('')}</select>
  <input id="fq" placeholder="Buscar ID, comuna, cliente, RUT o teléfono" value="${esc(S.fq || '')}" aria-label="Buscar" style="width:19em"></div>
  <div class="panel scroll xlsw" data-xls="Carga futura"><table class="stack bandeja"><thead><tr><th>ID OFSC</th><th>ID Externo</th><th>Comuna</th><th>Bloque</th><th>Cliente</th><th>Dirección</th><th>Teléfono</th><th>Plan</th>${sup ? '<th>Despacho</th>' : ''}<th>Estado coordinación</th><th>Observaciones</th></tr></thead><tbody>
  ${L.map(o => `<tr class="${o.en_wfm ? '' : 'wfm0'}">
   <td><a href="#" data-hist="${esc(o.id_ofsc)}">${esc(o.id_ofsc)}</a>${o.tecnico ? `<span class="tec">${esc(o.tecnico)}</span>` : ''}</td>
   <td style="white-space:nowrap">${esc(o.id_externo || '')}</td>
   <td>${esc(o.comuna)}${o.aislada ? ' <span class="ais" title="Comuna aislada">⚠</span>' : ''}</td>
   <td style="white-space:nowrap">${esc((o.bloque || '').substring(0, 2))}</td>
   <td class="cli">${esc(o.cliente)}${o.rut ? `<span class="tec">${esc(o.rut)}</span>` : ''}</td>
   <td class="dir">${esc(o.direccion)}</td>
   <td style="white-space:nowrap">${o.telefono ? `<a href="tel:+${esc(o.telefono)}">${esc(o.telefono)}</a>` : ''}</td>
   <td>${esc(o.plan)}</td>
   ${sup ? `<td><select data-fid="${esc(o.id_ofsc)}" data-fk="despacho" aria-label="Despacho"><option value="">Sin asignar</option>${S.desp.filter(d => d.zona === o.zona && d.activo).map(d => `<option ${d.nombre === o.despacho ? 'selected' : ''}>${esc(d.nombre)}</option>`).join('')}</select></td>` : ''}
   <td><select data-fid="${esc(o.id_ofsc)}" data-fk="estado_coord" aria-label="Estado">${opcEstado(o)}</select>${adel(o, 'fut')}${clip(o)}</td>
   <td><input data-fid="${esc(o.id_ofsc)}" data-fk="observaciones" value="${esc(o.observaciones)}" placeholder="Nota de la llamada" aria-label="Observaciones"></td></tr>`).join('')
   || `<tr><td colspan="11" class="note">${S.fut.length ? 'No hay órdenes con ese filtro.' : 'No hay instalaciones descargadas para este día.'}</td></tr>`}
  </tbody></table></div>`;
}

async function vTraslados() {
  const [L, sug, tec] = await Promise.all([api('/traslados'), api('/traslados/sugeridos'), S.tecs ? S.tecs : api('/m/tecnicos')]);
  S.tecs = tec; S.tras = L;
  const hoy = S.me.hoy, vig = t => t.desde <= hoy && (!t.hasta || t.hasta >= hoy);
  const ed = S.trasEd ? L.find(x => x.id === S.trasEd) || {} : {};
  return `<div class="row"><h2>Traslados de técnicos</h2></div>
  <p class="note" style="margin-top:0">Técnicos que viven en una ciudad pero apoyan en otra. Mientras el traslado está vigente, la ruta propuesta parte desde el domicilio temporal y el técnico aparece en la ciudad de apoyo.</p>
  <div class="panel"><h2 class="ph">${ed.id ? 'Editar traslado' : 'Nuevo traslado'}</h2>
  <div class="tform">
   <label>Técnico<input id="tr_tec" list="tr_tecs" value="${esc(ed.tecnico || '')}" placeholder="Nombre del técnico"><datalist id="tr_tecs">${tec.map(t => `<option value="${esc(t.nombre)}">${esc(t.ciudad || 'sin ciudad')}</option>`).join('')}</datalist></label>
   <label>Ciudad de apoyo<select id="tr_ciu">${CIUDADES.map(([k, n]) => `<option value="${k}" ${k === ed.ciudad ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
   <label class="w2">Domicilio temporal (alojamiento)<input id="tr_dir" value="${esc(ed.direccion || '')}" placeholder="Calle y número"></label>
   <label>Comuna<input id="tr_com" value="${esc(ed.comuna || '')}"></label>
   <label>Desde<input type="date" id="tr_des" value="${esc(ed.desde || hoy)}"></label>
   <label>Hasta<input type="date" id="tr_has" value="${esc(ed.hasta || '')}"></label>
   <label class="w2">Motivo<input id="tr_mot" value="${esc(ed.motivo || '')}" placeholder="Ej: apoyo por alta demanda"></label>
  </div>
  <p><button class="btn" id="tr_ok">${ed.id ? 'Guardar cambios' : 'Agregar traslado'}</button>${ed.id ? ' <button class="btn alt" id="tr_can">Cancelar</button>' : ''}</p></div>
  ${sug.length ? `<div class="panel scroll"><h2 class="ph">Posibles traslados detectados en WFM (últimos 14 días)</h2><table><thead><tr><th>Técnico</th><th>Domicilio en</th><th>Trabajando en</th><th class="n">Órdenes</th><th>Última</th><th></th></tr></thead><tbody>
  ${sug.map(x => `<tr><td>${esc(x.tecnico)}</td><td>${esc(x.domicilio)}</td><td><b>${esc(x.ciudad)}</b></td><td class="n">${x.ordenes}</td><td>${esc(fmtF(x.ultima))}</td><td><button class="btn alt" data-trsug="${esc(x.tecnico)}|${esc(x.ciudad)}">Registrar traslado</button></td></tr>`).join('')}</tbody></table></div>` : ''}
  <div class="panel scroll"><h2 class="ph">Traslados registrados</h2><table><thead><tr><th>Técnico</th><th>Estado</th><th>Ciudad de apoyo</th><th>Domicilio temporal</th><th>Desde</th><th>Hasta</th><th>Motivo</th><th></th></tr></thead><tbody>
  ${L.map(t => `<tr><td>${esc(t.tecnico)}</td><td>${vig(t) ? '<span class="tag CONFIRMADA">Vigente</span>' : t.desde > hoy ? '<span class="tag">Programado</span>' : '<span class="note">Terminado</span>'}</td><td>${esc((CIUDADES.find(c => c[0] === t.ciudad) || [, t.ciudad])[1])}</td><td>${esc(t.direccion)}${t.comuna ? ', ' + esc(t.comuna) : ''}</td><td>${esc(fmtF(t.desde))}</td><td>${t.hasta ? esc(fmtF(t.hasta)) : '<span class="note">sin término</span>'}</td><td>${esc(t.motivo || '')}</td><td style="white-space:nowrap"><button class="btn alt" data-tred="${t.id}">Editar</button> <button class="btn alt" data-trdel="${t.id}">Borrar</button></td></tr>`).join('') || '<tr><td colspan="8" class="note">Aún no hay traslados.</td></tr>'}
  </tbody></table></div>`;
}

function dibujarRutas(d) {
  if (!$('rmapa')) return;
  cargarLeaflet().then(() => {
    const c = CIUDADES.find(x => x[0] === d.ciudad);
    if (S.rmap) S.rmap.remove();
    const m = S.rmap = nuevoMapa('rmapa', [-33.45, -70.65], 11);
    const ords = Object.fromEntries(d.ordenes.map(o => [o.id_ofsc, o])), tec = Object.fromEntries(d.tecnicos.map(t => [t.nombre, t]));
    const todos = [];
    d.rutas.forEach((r, i) => {
      const col = PALETA[i % PALETA.length], t = tec[r.tecnico];
      const linea = [[t.lat, t.lng], ...r.paradas.map(p => [ords[p.id_ofsc].lat, ords[p.id_ofsc].lng])];
      todos.push(...linea);
      L.polyline(linea, { color: col, weight: 3, opacity: .85 }).addTo(m);
      L.marker([t.lat, t.lng], { icon: casa(col) }).addTo(m).bindTooltip(`Domicilio de ${esc(r.tecnico)}`);
      r.paradas.forEach((p, k) => { const o = ords[p.id_ofsc]; L.marker([o.lat, o.lng], { icon: pin(col, k + 1) }).addTo(m).bindTooltip(`<b>${esc(r.tecnico)}</b> · parada ${k + 1}<br>${esc(p.id_ofsc)} · ${esc(o.tipo_actividad)}<br>${esc(o.direccion)}<br>${hhmm(p.inicio)}–${hhmm(p.fin)}`); });
    });
    for (const s of d.sin_asignar) { const o = ords[s.id_ofsc]; if (o) L.marker([o.lat, o.lng], { icon: pin('#888', '?') }).addTo(m).bindTooltip(`${esc(s.id_ofsc)}: ${esc(s.motivo)}`); }
    if (todos.length) m.fitBounds(todos, { padding: [30, 30] });
  }).catch(fail);
}
function excelRutas() {
  const d = S.rdata, ords = Object.fromEntries(d.ordenes.map(o => [o.id_ofsc, o]));
  const filas = d.rutas.flatMap(r => r.paradas.map((p, k) => { const o = ords[p.id_ofsc] || {}; return [r.tecnico, k + 1, p.id_ofsc, o.tipo_actividad, o.bloque, o.direccion, o.comuna, hhmm(p.llegada), hhmm(p.inicio), hhmm(p.fin), p.viaje_km, p.viaje_min, o.tecnico || '']; }));
  for (const s of d.sin_asignar) { const o = ords[s.id_ofsc] || {}; filas.push(['SIN ASIGNAR', '', s.id_ofsc, o.tipo_actividad, o.bloque, o.direccion, o.comuna, '', '', '', '', '', s.motivo]); }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Técnico', 'Orden', 'ID OFSC', 'Tipo de actividad', 'Bloque', 'Dirección', 'Comuna', 'Llegada', 'Inicio', 'Fin', 'Viaje km', 'Viaje min', 'Técnico WFM / motivo'], ...filas]), 'RUTAS');
  XLSX.writeFile(wb, `RUTAS ${d.ciudad} ${fmtF(d.fecha)}.xlsx`);
}

// ---------- Dashboard ----------
const COLOR_EST = { CONFIRMADA: 'var(--ok)', 'CONFIRMADA WHATSAPP': '#25a35a', 'CONFIRMADA DIAL': '#1e8449', 'CONFIRMADA LLAMADA': '#58b368', 'SIN CONTACTO': 'var(--warn)', PENDIENTE: '#7d8aa8', REAGENDA: '#3b82c4', ADELANTA: '#2aa198', RECHAZA: 'var(--red)', CANCELADA: '#a33', 'DIRECCION ERRADA': '#b05cc8', DUPLICADA: '#8a6d3b', 'SIN AGENDA': '#555', 'RETIRADA DE BANDEJA': '#CC263B' };
const sumF = f => { const d = new Date(S.me.hoy + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + f); return d.toISOString().substring(0, 10); };
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
async function vDashboard() {
  S.dd ??= S.me.manana; S.dh ??= S.me.manana;
  const zs = S.me.zona ? '' : `<select id="dz" aria-label="Zona"><option value="">Todas las zonas</option>${['RM', 'NORTE'].map(z => `<option ${z === S.dz ? 'selected' : ''}>${z}</option>`).join('')}</select>`;
  const d = await api(`/dashboard?desde=${S.dd}&hasta=${S.dh}&zona=${S.dz || ''}`);
  const estados = [...S.me.estados_todos, 'RETIRADA DE BANDEJA'];
  const filas = Object.entries(d.despachos).sort((a, b) => b[1].total - a[1].total);
  const T = filas.reduce((t, [, x]) => { for (const k of ['total', 'agendadas', 'no_agendadas', 'finalizadas', 'fin_agendadas', 'no_realizadas', 'sin_cierre']) t[k] = (t[k] || 0) + x[k]; return t; }, {});
  const efc = v => `<span class="ef ${v >= 80 ? 'b' : v >= 60 ? 'm' : 'r'}">${v}%</span>`;
  const filaEf = (n, x) => `<tr><td>${esc(n)}</td><td class="n">${x.total}</td><td class="n">${x.agendadas}</td><td class="n">${x.no_agendadas}</td><td class="n">${efc(pct(x.agendadas, x.total))}</td><td class="n">${x.finalizadas}</td><td class="n">${x.fin_agendadas}</td><td class="n">${x.finalizadas - x.fin_agendadas}</td><td class="n">${x.no_realizadas}</td><td class="n">${x.sin_cierre}</td><td class="n">${x.agendadas && x.sin_cierre < x.total ? efc(pct(x.fin_agendadas, x.agendadas)) : '<span class="muted">—</span>'}</td></tr>`;
  return `<div class="row"><h2>Dashboard</h2>
  <span class="quick">${[['Mañana', 1, 1], ['Hoy', 0, 0], ['Ayer', -1, -1], ['Últimos 7 días', -7, -1], ['Últimos 30 días', -30, -1]].map(([l, a, b]) => `<button class="btn ${S.dd === sumF(a) && S.dh === sumF(b) ? '' : 'alt'}" data-rq="${a},${b}">${l}</button>`).join(' ')}</span>
  <label class="note">Desde <input type="date" id="dd" value="${S.dd}"></label><label class="note">Hasta <input type="date" id="dh" value="${S.dh}"></label>${zs}</div>
  <div class="est">${estados.map(e => { const v = d.porEstado[e] || 0; return `<div class="kpi" style="--c:${COLOR_EST[e] || '#7d8aa8'}"><b class="big">${v}</b><small>${esc(e.toLowerCase())}<span class="pct">${pct(v, d.total)}%</span></small></div>`; }).join('')}
  <div class="kpi" style="--c:var(--blue2)"><b class="big">${d.total}</b><small>total órdenes</small></div></div>
  <div class="grid2">
  <div class="panel"><h2 class="ph">Agendamiento por despacho</h2>
  <div class="leg" style="margin:0 0 10px">${[['Agendadas', 'var(--ok)'], ['No agendadas', 'var(--warn)'], ['Retiradas', 'var(--red)']].map(([k, c]) => `<span><i style="background:${c}"></i>${k}</span>`).join('')}</div>
  <div class="hb">${(() => { const mx = Math.max(1, ...filas.map(([, x]) => x.total)); return filas.map(([n, x]) => { const ret = x.estados['RETIRADA DE BANDEJA'] || 0, no = x.no_agendadas - ret; return `<div class="hbr"><div class="hbl"><span>${esc(n)}</span><b>${x.total}<span class="pct">${pct(x.agendadas, x.total)}% agend.</span></b></div><div class="hbt" style="width:${Math.max(x.total / mx * 100, 3)}%">${[[x.agendadas, 'var(--ok)', 'Agendadas'], [no, 'var(--warn)', 'No agendadas'], [ret, 'var(--red)', 'Retiradas']].map(([v, c, k]) => v ? `<i style="flex:${v};background:${c}" title="${k}: ${v}">${v / x.total > .12 ? v : ''}</i>` : '').join('')}</div></div>`; }).join('') || '<p class="note">Sin órdenes en el período.</p>'; })()}</div></div>
  <div class="panel"><h2 class="ph">Tipos de actividad</h2><div class="hb">${(() => { const tp = Object.entries(d.porTipo).sort((a, b) => b[1] - a[1]); const mx = Math.max(1, ...tp.map(x => x[1])); return tp.map(([t, v]) => `<div class="hbr"><div class="hbl"><span>${esc(t)}</span><b>${v}<span class="pct">${pct(v, d.total)}%</span></b></div><div class="hbt" style="width:${Math.max(v / mx * 100, 3)}%"><i style="flex:1;background:var(--blue2)"></i></div></div>`).join('') || '<p class="note">Sin datos.</p>'; })()}</div></div></div>
  <div class="panel scroll"><h2 class="ph">Estados por despacho</h2><table class="cen"><thead><tr><th>Despacho</th><th class="n">Total</th>${estados.map(e => `<th class="n">${esc(e.charAt(0) + e.slice(1).toLowerCase())}</th>`).join('')}</tr></thead><tbody>
  ${filas.map(([n, x]) => `<tr><td>${esc(n)}</td><td class="n"><b>${x.total}</b></td>${estados.map(e => `<td class="n">${x.estados[e] || ''}</td>`).join('')}</tr>`).join('') || '<tr><td class="note" colspan="13">Sin órdenes en el período.</td></tr>'}
  </tbody></table></div>
  <div class="panel scroll"><div class="row" style="margin-bottom:6px"><h2 style="margin:0;font-size:22px">Efectividad por despacho</h2>${nivel() >= 3 ? `<button class="btn alt" id="cierre">Actualizar cierre desde WFM (${fmtF(S.dd)}${S.dd !== S.dh ? ' a ' + fmtF(S.dh) : ''})</button>` : ''}</div>
  <table><thead><tr><th>Despacho</th><th class="n">Órdenes</th><th class="n">Agendadas</th><th class="n">No agendadas</th><th class="n">% agendamiento</th><th class="n">Finalizadas</th><th class="n">Finalizadas agendadas</th><th class="n">Finalizadas sin agendar</th><th class="n">No realizadas</th><th class="n">Sin cierre</th><th class="n">Efectividad</th></tr></thead><tbody>
  ${filas.map(([n, x]) => filaEf(n, x)).join('')}${filas.length ? filaEf('Total', T).replace('<tr>', '<tr style="font-weight:700">') : ''}</tbody></table>
  <p class="note">Agendadas = confirmadas o adelantadas. No agendadas = el resto, incluidas las retiradas de bandeja. Finalizadas = completadas en WFM; no realizadas = cerradas sin completar (no realizada, cancelada, suspendida). Efectividad = finalizadas agendadas / agendadas. El cierre se baja solo de WFM cada mañana para el día anterior; las fechas futuras aparecen "sin cierre".</p></div>`;
}

// ---------- Exportar cualquier tabla a Excel ----------
function exportarTabla(btn) {
  const tabla = btn.closest('.xlsw').querySelector('table'); if (!tabla) return;
  const filas = [...tabla.rows].map(tr => [...tr.cells].map(td => {
    const c = td.querySelector('select,input,textarea');
    if (c) return c.tagName === 'SELECT' ? c.options[c.selectedIndex]?.text ?? '' : c.value;
    const v = td.innerText.replace(/\s*\n\s*/g, ' ').trim(); return /^-?\d+([.,]\d+)?$/.test(v) ? Number(v.replace(',', '.')) : v;
  })).filter(f => f.some(v => v !== ''));
  const nombre = (btn.dataset.xls || document.querySelector('#app h2')?.innerText || 'tabla').replace(/[\\/:*?"<>|]/g, '').substring(0, 60);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filas), nombre.substring(0, 31));
  XLSX.writeFile(wb, `${nombre} ${fmtF($('fecha').value)}.xlsx`);
}
function botonesExcel() {
  for (const tb of $('app').querySelectorAll('table')) {
    if (tb.closest('.xlsw') || tb.closest('.gantt')) continue;
    const titulo = tb.closest('.panel')?.querySelector('h2')?.innerText || '';
    const w = document.createElement('div'); w.className = 'xlsw';
    tb.parentNode.insertBefore(w, tb);
    w.innerHTML = `<div class="xlsb"><button class="btn alt xs" data-xls="${esc(titulo)}" title="Descargar esta tabla en Excel">Exportar a Excel</button></div>`;
    w.appendChild(tb);
  }
}

// ---------- Clima ----------
const CLIMA_CIUDADES = { 'Santiago': [-33.45, -70.65], 'Arica': [-18.478, -70.304], 'Iquique': [-20.235, -70.137], 'Alto Hospicio': [-20.27, -70.1], 'Pozo Almonte': [-20.256, -69.786], 'Antofagasta': [-23.63, -70.395], 'Calama': [-22.457, -68.925], 'Mejillones': [-23.1, -70.45], 'Tocopilla': [-22.09, -70.198], 'Copiapó': [-27.366, -70.332], 'Vallenar': [-28.576, -70.759] };
const WMO = c => c === 0 ? ['☀️', 'Despejado'] : c <= 2 ? ['🌤️', 'Parcialmente nublado'] : c === 3 ? ['☁️', 'Nublado'] : c <= 48 ? ['🌫️', 'Neblina'] : c <= 57 ? ['🌦️', 'Llovizna'] : c <= 67 ? ['🌧️', 'Lluvia'] : c <= 77 ? ['🌨️', 'Nieve'] : c <= 82 ? ['🌧️', 'Chubascos'] : ['⛈️', 'Tormenta'];
async function clima() {
  const el = $('clima'); if (!el) return;
  let ciudad; try { ciudad = localStorage.getItem('clima') } catch { }
  ciudad = CLIMA_CIUDADES[ciudad] ? ciudad : (S.me.zona === 'NORTE' ? 'Antofagasta' : 'Santiago');
  const ahora = new Date(), h = +ahora.toLocaleString('es-CL', { timeZone: 'America/Santiago', hour: 'numeric', hour12: false });
  const saludo = h < 12 ? 'Buenos días' : h < 20 ? 'Buenas tardes' : 'Buenas noches';
  const fechaTxt = ahora.toLocaleDateString('es-CL', { timeZone: 'America/Santiago', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const izq = `<div><div class="cf">${esc(fechaTxt.charAt(0).toUpperCase() + fechaTxt.slice(1))}</div><div class="cs">${saludo}, ${esc(S.me.nombre.split(' ')[0])}</div></div>`;
  el.innerHTML = izq + '<div class="cw note">Cargando clima…</div>';
  try {
    const [la, lo] = CLIMA_CIUDADES[ciudad];
    const d = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${la}&longitude=${lo}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=America%2FSantiago&forecast_days=5`).then(r => r.json());
    const [ic, tx] = WMO(d.current.weather_code);
    const dias = d.daily.time.map((f, i) => { const [di] = WMO(d.daily.weather_code[i]); const n = i ? new Date(f + 'T12:00:00').toLocaleDateString('es-CL', { weekday: 'short' }).replace('.', '') : 'Hoy';
      return `<div class="cd"><b>${esc(n.charAt(0).toUpperCase() + n.slice(1, 3))}</b><span class="ci">${di}</span><span>${Math.round(d.daily.temperature_2m_max[i])}° <small>${Math.round(d.daily.temperature_2m_min[i])}°</small></span><small>💧${d.daily.precipitation_probability_max[i] ?? 0}%</small></div>`; }).join('');
    el.innerHTML = izq + `<div class="cw"><select id="climac" aria-label="Ciudad del clima">${Object.keys(CLIMA_CIUDADES).map(c => `<option ${c === ciudad ? 'selected' : ''}>${c}</option>`).join('')}</select>
      <span class="cig">${ic}</span><div><b class="ct">${Math.round(d.current.temperature_2m)}°</b><div class="cx">${tx} · sensación ${Math.round(d.current.apparent_temperature)}°<br>Humedad ${d.current.relative_humidity_2m}% · Viento ${Math.round(d.current.wind_speed_10m)} km/h</div></div><div class="cds">${dias}</div></div>`;
  } catch { el.innerHTML = izq + '<div class="cw note">No se pudo cargar el clima.</div>'; }
}

// ---------- Alerta de órdenes que caen para HOY ----------
async function alertas() {
  const el = $('alerta'); if (!el || !S.me) return;
  try {
    const a = await api('/alertas');
    if (!a.total) { el.hidden = true; el.innerHTML = ''; return; }
    const det = nivel() >= 2 ? ' · ' + a.porDespacho.map(x => `${esc(x.despacho || 'Sin despacho')}: ${x.n}`).join(' · ') : '';
    el.innerHTML = `<span class="ai">⚠</span><span><b>${a.total} ${a.total === 1 ? 'orden nueva cayó' : 'órdenes nuevas cayeron'} para HOY</b> y ${a.total === 1 ? 'está pendiente' : 'están pendientes'}. La agenda sigue abierta: ${nivel() >= 2 ? 'revisa que se gestionen hoy' : 'gestiónalas hoy'}.${det}</span><button class="btn" id="verhoy">Ver órdenes de hoy</button>`;
    el.hidden = false;
  } catch { /* sin alerta */ }
}

// ---------- Render y eventos ----------
async function render() {
  const v = S.vista; alertas();
  $('tabs').innerHTML = VISTAS.filter(x => nivel() >= x[2]).map(x => `<a href="#${x[0]}" class="${x[0] === v ? 'on' : ''}">${x[1]}</a>`).join('') + (nivel() >= 2 ? '<a href="/monitor" title="Monitor para celular y escritorio">Monitor</a>' : '');
  try {
    if (v === 'bandeja' || v === 'supervision') await cargarOrdenes();
    $('app').innerHTML = v === 'bandeja' ? vBandeja() : v === 'supervision' ? vSupervision() : v === 'dashboard' ? await vDashboard() : v === 'cargas' ? await vCargas() : v === 'horarios' ? await vHorarios() : v === 'historial' ? await vHistorial() : v === 'mapa' ? await vMapa() : v === 'rutas' ? await vRutas() : v === 'traslados' ? await vTraslados() : v === 'futura' ? await vFutura() : await vConfig();
    botonesExcel();
  } catch (e) { $('app').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
}
function ruta() {
  let h = location.hash.slice(1);
  // Secciones que ahora viven en Configuración (se mantienen los enlaces antiguos)
  const viejo = { horarios: 'horarios', traslados: 'traslados', cargas: 'cargas', admin: 'usuarios' };
  if (viejo[h]) { S.cfg = viejo[h]; h = 'config'; }
  if (h.startsWith('config/')) { S.cfg = h.slice(7); h = 'config'; }
  S.vista = VISTAS.some(x => x[0] === h && nivel() >= x[2]) ? h : 'bandeja';
  render();
}
async function patch(id, body) {
  const o = await api('/ordenes/' + encodeURIComponent(id), { method: 'PATCH', body });
  S.ord = S.ord.map(x => x.id_ofsc === id ? { ...x, ...o } : x);
}

document.addEventListener('change', async e => {
  const t = e.target;
  try {
    if (t.id === 'fecha') return render();
    if (t.id === 'f') { S.f = t.value; return render(); }
    if (t.id === 'fd') { S.fd = t.value; return render(); }
    if (t.id === 'fg') { S.fg = t.value; return render(); }
    if (t.id === 'ft') { S.ft = t.value; return render(); }
    if (t.id === 'ffut') { S.ffut = t.value; return render(); }
    if (t.id === 'ff') { S.ff = t.value; return render(); }
    if ((t.dataset.k === 'estado_coord' || t.dataset.fk === 'estado_coord') && S.me.respaldo_obligatorio && RESPALDO[t.value]) return pedirRespaldo(t.dataset.id || t.dataset.fid, t.dataset.fid ? 'fut' : 'ord', t.value);
    if (t.id === 'ajresp') { await api('/ajustes', { method: 'PUT', body: { respaldo_obligatorio: t.value === '1' } }); S.me.respaldo_obligatorio = t.value === '1'; toast(`Respaldo obligatorio ${S.me.respaldo_obligatorio ? 'activado' : 'desactivado'}`); return; }
    if (t.id === 'respf') return await elegirRespaldo(t.files[0]);
    if ((t.dataset.k === 'estado_coord' || t.dataset.fk === 'estado_coord') && t.value === 'ADELANTA') return pedirAdelanto(t.dataset.id || t.dataset.fid, t.dataset.fid ? 'fut' : 'ord');
    if (t.dataset.adel) { await guardarOrden(t.dataset.adel, t.dataset.src, { fecha_adelanto: t.value }); toast(`Orden ${t.dataset.adel} adelantada al ${fmtF(t.value)}`); return render(); }
    if (t.dataset.fk) {
      const id = t.dataset.fid, body = { [t.dataset.fk]: t.value };
      if (t.dataset.fk === 'estado_coord') { const obs = document.querySelector(`input[data-fk="observaciones"][data-fid="${CSS.escape(id)}"]`); if (obs) body.observaciones = obs.value; }
      const o = await api('/ordenes/' + encodeURIComponent(id), { method: 'PATCH', body });
      S.fut = S.fut.map(x => x.id_ofsc === id ? { ...x, ...o } : x);
      toast(t.dataset.fk === 'estado_coord' ? `Orden ${id}: ${t.value}. Quedó registrado en el historial.` : 'Guardado');
      if (t.dataset.fk !== 'observaciones') render(); return;
    }
    if (t.id === 'z') { S.z = t.value; return render(); }
    if (t.id === 'dd' || t.id === 'dh') { S[t.id] = t.value; if (S.dd > S.dh) S.dh = S.dd; return render(); }
    if (t.id === 'dz') { S.dz = t.value; return render(); }
    if (t.id === 'ciudad') { S.ciudad = t.value; return render(); }
    if (t.id === 'climac') { try { localStorage.setItem('clima', t.value); } catch { } return clima(); }
    if (t.id === 'rciudad') { S.rciudad = t.value; S.rdata = null; return render(); }
    if (['hd', 'hh', 'hz', 'hdp', 'hes', 'hid', 'hac'].includes(t.id)) { S[t.id] = t.value.trim(); if (S.hd > S.hh) S.hh = S.hd; return render(); }
    if (t.id === 'file') return await subir(t.files);
    if (t.dataset.k === 'estado_coord' && nivel() < 2) {
      const id = t.dataset.id, obs = document.querySelector(`input[data-k="observaciones"][data-id="${CSS.escape(id)}"]`);
      await patch(id, { estado_coord: t.value, observaciones: obs ? obs.value : undefined });
      const o = S.ord.find(x => x.id_ofsc === id); if (o) o.estado_coord = t.value;
      toast(`Orden ${id}: ${t.value}. Quedó registrado en el historial.${ocultoDesp(t.value) ? ' Ya no se muestra en tu bandeja.' : ''}`);
      return render();
    }
    if (t.dataset.k === 'observaciones' && !S.ord.some(x => x.id_ofsc === t.dataset.id)) return;   // ya gestionada (se envió con el estado)
    if (t.dataset.k) { await patch(t.dataset.id, { [t.dataset.k]: t.value }); toast('Guardado'); if (t.dataset.k !== 'observaciones') render(); return; }
    if (t.dataset.ret && t.value) { await patch(t.dataset.ret, { retirada: true, motivo_retiro: t.value }); toast(`Orden ${t.dataset.ret} retirada de bandeja`); return render(); }
    if (t.id === 'hfile' && t.files[0]) { const f = t.files[0]; t.value = ''; return await leerHorarios(f); }
    if (t.dataset.hd) { await api('/horarios', { method: 'PUT', body: [{ despacho: t.dataset.hd, fecha: t.dataset.hf, turno: t.value || 'LIBRE' }] }); toast('Turno guardado'); }
  } catch (err) { fail(err); }
});
document.addEventListener('click', async e => {
  const t = e.target.closest('button,a'); if (!t) return;
  try {
    if (t.id === 'recargar') { sync(); alertas(); return render(); }
    if (t.id === 'verhoy') { $('fecha').value = S.me.hoy; S.f = 'PENDIENTE'; S.ft = 'INST'; if (location.hash !== '#bandeja') { location.hash = '#bandeja'; return; } return render(); }
    if (t.dataset.ffut) { S.ffut = t.dataset.ffut; return render(); }
    if (t.id === 'dcalc') return await calcularDistancia();
    if (t.id === 'dlimp') { $('dids').value = ''; S.dids = ''; $('dres').innerHTML = ''; S.ruta?.remove(); return; }
    if (t.id === 'rprop') { t.disabled = true; toast('Calculando rutas…'); S.rdata = await api(`/rutas?fecha=${$('fecha').value}&ciudad=${encodeURIComponent(S.rciudad)}`).finally(() => { t.disabled = false; }); return render(); }
    if (t.id === 'rxls') return excelRutas();
    if (t.id === 'tr_ok') {
      const b = { id: S.trasEd || undefined, tecnico: $('tr_tec').value, ciudad: $('tr_ciu').value, direccion: $('tr_dir').value, comuna: $('tr_com').value, desde: $('tr_des').value, hasta: $('tr_has').value, motivo: $('tr_mot').value };
      t.disabled = true; await api('/traslados', { method: 'PUT', body: b }).finally(() => { t.disabled = false; });
      toast('Traslado guardado y domicilio temporal ubicado en el mapa'); S.trasEd = null; S.rdata = null; return render();
    }
    if (t.id === 'tr_can') { S.trasEd = null; return render(); }
    if (t.dataset.tred) { S.trasEd = +t.dataset.tred; render(); return window.scrollTo(0, 0); }
    if (t.dataset.trdel) { if (!confirm('¿Borrar este traslado?')) return; await api('/traslados/' + t.dataset.trdel, { method: 'DELETE' }); S.rdata = null; toast('Traslado borrado'); return render(); }
    if (t.dataset.trsug) { const [n, c] = t.dataset.trsug.split('|'); $('tr_tec').value = n; $('tr_ciu').value = c; $('tr_dir').focus(); window.scrollTo(0, 0); return toast('Completa el domicilio temporal y las fechas'); }
    if (t.id === 'hxls') { if (!S.hist?.length) return toast('No hay cambios para exportar'); return excelHistorial(); }
    if (t.id === 'dist') { const r = await api('/distribuir', { method: 'POST', body: { fecha: $('fecha').value } }); toast(`${r.asignadas} órdenes repartidas`); return render(); }
    if (t.id === 'xls') { const f = $('fecha').value; return excel(`CARGA ${fmtF(f).substring(0, 5).replace('-', '.')}.xlsx`, [['CARGA RM', S.ord.filter(o => o.zona === 'RM')], ['CARGA NORTE', S.ord.filter(o => o.zona === 'NORTE')]]); }
    if (t.id === 'drive') { const L = S.ord.filter(o => o.retirada && (!S.z || o.zona === S.z)); if (!L.length) return toast('No hay retiradas'); return excel(`RETIRADAS ${fmtF($('fecha').value)}.xlsx`, [['RETIRADAS', L]]); }
    if (t.id === 'robot') { t.disabled = true; toast('Descargando desde WFM… puede tardar 1 o 2 minutos'); const r = await api('/robot', { method: 'POST' }).finally(() => { t.disabled = false; }); toast(`Listo: ${r.nuevas} nuevas, ${r.actualizadas} actualizadas`); return render(); }
    if (t.id === 'respok') return await subirRespaldo();
    if (t.dataset.eren) {
      const a = prompt(`Nuevo nombre para el estado ${t.dataset.eren} (se cambia también en las órdenes y el historial):`, t.dataset.eren); if (!a || a.trim().toUpperCase() === t.dataset.eren) return;
      const r = await api('/estados/renombrar', { method: 'POST', body: { de: t.dataset.eren, a } }); S.me = { ...S.me, ...(await api('/me')) }; toast(`Estado renombrado (${r.ordenes} órdenes actualizadas)`); return render();
    }
    if (t.dataset.adjs) { e.preventDefault(); return await verRespaldos(t.dataset.adjs); }
    if (t.id === 'hplant') return await plantillaHorarios(t.dataset.desde);
    if (t.id === 'hok') { const r = await api('/horarios', { method: 'PUT', body: S.hcarga }); $('dlg').close(); toast(`${r.guardados} turnos guardados`); return render(); }
    if (t.dataset.adok) {
      const id = t.dataset.adok, src = t.dataset.src, f = $('adf').value;
      if (!f) return toast('Elige la fecha a la que se adelanta');
      const sel = src === 'fut' ? 'fid' : 'id', obs = document.querySelector(`input[data-${src === 'fut' ? 'fk' : 'k'}="observaciones"][data-${sel}="${CSS.escape(id)}"]`);
      await guardarOrden(id, src, { estado_coord: 'ADELANTA', fecha_adelanto: f, observaciones: obs ? obs.value : undefined });
      S.adelPend = null; $('dlg').close(); toast(`Orden ${id}: ADELANTA al ${fmtF(f)}. Quedó registrado en el historial.`); return render();
    }
    if (t.dataset.dev) {
      const o = S.ord.find(x => x.id_ofsc === t.dataset.dev);
      $('dlgc').innerHTML = `<h2 style="margin:0 0 8px">Devolver orden ${esc(t.dataset.dev)}</h2><p>Vuelve a la bandeja de <b>${esc(o?.despacho)}</b> para que la vuelva a gestionar. Su estado actual (${esc(o?.estado_coord)}) queda en el historial y la orden vuelve a PENDIENTE.</p>
        <label class="note">Motivo de la devolución<br><input id="devm" style="width:100%" placeholder="Ej: estado mal marcado, era reagenda"></label>
        <p style="margin-top:12px"><button class="btn" data-devok="${esc(t.dataset.dev)}">Devolver al despachador</button></p>`;
      return $('dlg').showModal();
    }
    if (t.dataset.devok) {
      const o = await api(`/ordenes/${encodeURIComponent(t.dataset.devok)}/devolver`, { method: 'POST', body: { motivo: $('devm').value } });
      S.ord = S.ord.map(x => x.id_ofsc === o.id_ofsc ? o : x); $('dlg').close(); toast(`Orden ${o.id_ofsc} devuelta a ${o.despacho}`); return render();
    }
    if (t.dataset.undo) { await patch(t.dataset.undo, { retirada: false }); return render(); }
    if (t.dataset.sem) { e.preventDefault(); const d = new Date((S.semana || S.me.hoy) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + +t.dataset.sem); S.semana = d.toISOString().substring(0, 10); return render(); }
    if (t.dataset.rq) { const [a, b] = t.dataset.rq.split(',').map(Number); S.dd = sumF(a); S.dh = sumF(b); return render(); }
    if (t.id === 'cierre') { t.disabled = true; toast('Bajando el cierre desde WFM…'); let n = 0; for (let f = S.dd; f <= S.dh && f <= S.me.hoy; f = (d => (d.setUTCDate(d.getUTCDate() + 1), d.toISOString().substring(0, 10)))(new Date(f + 'T12:00:00Z'))) n += (await api('/robot/cierre', { method: 'POST', body: { fecha: f } })).cierres; toast(`${n} cierres registrados`); return render(); }
    if (t.dataset.save) {
      const m = S.maestro || 'usuarios', def = MAESTROS[m], i = t.dataset.save;
      const row = Object.fromEntries(def.cols.filter(c => !c[3]).map(c => [c[0], $(`m${i}_${def.cols.indexOf(c)}`).value.trim()]));
      ['activo', 'aislada', 'por_defecto', 'solo_reparaciones', 'agendada', 'ocultar_despachador', 'fuera_ruta', 'orden'].forEach(k => { if (k in row) row[k] = +row[k]; });
      ['lat', 'lng'].forEach(k => { if (k in row) row[k] = row[k] === '' ? null : +String(row[k]).replace(',', '.'); });
      for (const k of ['comuna', 'nombre', 'despacho', 'grupo']) if (row[k] && typeof row[k] === 'string' && !(m === 'usuarios' && k === 'nombre')) row[k] = row[k].toUpperCase();
      if (row.email) row.email = row.email.toLowerCase();
      const r = await api('/m/' + m, { method: 'PUT', body: row });
      toast(r.invitacion === 'enviada' ? `Usuario creado e invitación enviada a ${row.email}` : r.invitacion ? `Usuario creado. Invitación no enviada: ${r.invitacion}` : 'Guardado'); if (m === 'despachos' || m === 'grupos') S.desp = []; if (m === 'estados') S.me = { ...S.me, ...(await api('/me')) }; return render();
    }
    if (t.dataset.unif) {
      $('dlgc').innerHTML = `<h2 style="margin:0 0 8px">Unificar ${esc(t.dataset.unif)}</h2><p>Todas sus órdenes, horarios, usuarios e historial pasan al despacho que elijas, y ${esc(t.dataset.unif)} se borra.</p>
        <select id="unifa" style="width:100%">${S.despAdm.filter(d => d.nombre !== t.dataset.unif).map(d => `<option>${esc(d.nombre)}</option>`).join('')}</select>
        <p style="margin-top:12px"><button class="btn" data-unifok="${esc(t.dataset.unif)}">Unificar</button></p>`;
      return $('dlg').showModal();
    }
    if (t.dataset.unifok) { const r = await api('/despachos/fusionar', { method: 'POST', body: { de: t.dataset.unifok, a: $('unifa').value } }); $('dlg').close(); S.desp = []; toast(`Unificado: ${r.ordenes} órdenes pasaron a ${$('unifa').value}`); return render(); }
    if (t.dataset.lib) {
      if (!confirm(`¿Sacar a ${t.dataset.lib} del reparto? Queda inactivo y sus órdenes por gestionar se reparten entre los despachos de su grupo según turno.`)) return;
      const r = await api('/despachos/liberar', { method: 'POST', body: { nombre: t.dataset.lib } }); S.desp = []; toast(`${r.liberadas} órdenes liberadas, ${r.asignadas} repartidas`); return render();
    }
    if (t.dataset.xls !== undefined) return exportarTabla(t);
    if (t.dataset.inv) { await api(`/usuarios/${encodeURIComponent(t.dataset.inv)}/invitar`, { method: 'POST' }); return toast(`Invitación enviada a ${t.dataset.inv}`); }
    if (t.dataset.del) { const m = S.maestro || 'usuarios'; await api(`/m/${m}/${encodeURIComponent(t.dataset.del)}`, { method: 'DELETE' }); toast('Borrado'); if (m === 'estados') S.me = { ...S.me, ...(await api('/me')) }; return render(); }
    if (t.dataset.hist) {
      e.preventDefault();
      const h = await api(`/ordenes/${encodeURIComponent(t.dataset.hist)}/historial`);
      $('dlgc').innerHTML = `<h2 style="margin:0 0 8px">Historial orden ${esc(t.dataset.hist)}</h2>` + (h.map(x => `<p style="margin:4px 0"><b>${esc(hCL(x.ts))}</b> · ${esc(x.usuario)}<br><span class="note">${esc(x.detalle)}</span></p>`).join('') || '<p class="note">Sin cambios registrados.</p>');
      return $('dlg').showModal();
    }
    if (t.id === 'aud') {
      const a = await api('/auditoria');
      $('dlgc').innerHTML = '<h2 style="margin:0 0 8px">Auditoría (últimos 200)</h2>' + a.map(x => `<p style="margin:4px 0"><b>${esc(hCL(x.ts))}</b> · ${esc(x.usuario)} · ${esc(x.accion)} ${esc(x.id_ofsc || '')}<br><span class="note">${esc(x.detalle)}</span></p>`).join('');
      return $('dlg').showModal();
    }
    if (t.id === 'dlgx') $('dlg').close();
  } catch (err) { fail(err); }
});
let qt; document.addEventListener('input', e => {
  if (e.target.id === 'fq') { S.fq = e.target.value; clearTimeout(qt); qt = setTimeout(async () => { await render(); const q = $('fq'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 300); return; }
  if (e.target.id !== 'q') return;
  S.q = e.target.value; clearTimeout(qt);
  qt = setTimeout(() => { $('app').innerHTML = vBandeja(); botonesExcel(); const q = $('q'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 250);
});
document.addEventListener('dragover', e => { if (e.target.closest?.('#drop')) { e.preventDefault(); $('drop').classList.add('on'); } });
document.addEventListener('drop', e => { if (e.target.closest?.('#drop')) { e.preventDefault(); $('drop').classList.remove('on'); subir(e.dataTransfer.files).catch(fail); } });
window.addEventListener('hashchange', ruta);

(async () => {
  try { S.me = await api('/me'); }
  catch (e) { $('app').innerHTML = `<div class="err">${esc(e.message)}</div>`; $('who').textContent = ''; return; }
  $('who').textContent = `${S.me.nombre} · ${S.me.rol.toLowerCase()}`;
  $('fecha').value = S.me.manana;
  sync(); ruta(); clima(); alertas(); setInterval(clima, 30 * 60 * 1000); setInterval(alertas, 2 * 60 * 1000);
})();

// Si se cierra el cuadro de adelanto sin guardar, la fila vuelve a su estado anterior
document.getElementById('dlg')?.addEventListener('close', () => { if (S.adelPend) { S.adelPend = null; S.resp = null; render(); } });
// Pegar una captura (Ctrl+V) en el cuadro de respaldo de WhatsApp
document.addEventListener('paste', e => { if (!S.resp || S.resp.tipo !== 'IMAGEN') return; const f = [...(e.clipboardData?.files || [])].find(x => x.type.startsWith('image/')); if (f) { e.preventDefault(); elegirRespaldo(new File([f], 'captura-whatsapp.png', { type: f.type })).catch(fail); } });
}
