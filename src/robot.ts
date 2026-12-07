// Robot WFM: entra a Oracle Field Service con el usuario dedicado de BIO usando el navegador
// en la nube de Cloudflare (Browser Rendering) y descarga las actividades de mañana de cada grupo.
//
// Calibrado el 07-12-2026 contra la consola real de ericssonchile: login #username/#password/#sign-in
// y descarga directa del CSV de la Consola de despacho (vista lista, jerárquica) por grupo.
import puppeteer, { type Page } from '@cloudflare/puppeteer';
import type { Env } from './env';
import type { Celda } from './logic';

export interface ArchivoWFM { nombre: string; fecha: string; filas: Celda[][] }

/** CSV → matriz (soporta comillas, ; o , como separador). */
export function leerCSV(txt: string): Celda[][] {
  const t = txt.replace(/^﻿/, '');
  const primera = t.split(/\r?\n/, 1)[0] ?? '';
  const sep = (primera.match(/;/g)?.length ?? 0) > (primera.match(/,/g)?.length ?? 0) ? ';' : ',';
  const filas: Celda[][] = []; let fila: string[] = []; let celda = ''; let q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"') { if (t[i + 1] === '"') { celda += '"'; i++; } else q = false; }
      else celda += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { fila.push(celda); celda = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      fila.push(celda); filas.push(fila); fila = []; celda = '';
    } else celda += ch;
  }
  if (celda !== '' || fila.length) { fila.push(celda); filas.push(fila); }
  return filas.filter(f => f.some(c => c !== ''));
}

async function login(page: Page, env: Env) {
  await page.goto(env.WFM_URL, { waitUntil: 'networkidle2', timeout: 60_000 });
  await page.waitForSelector('#username', { timeout: 30_000 });
  await page.type('#username', env.WFM_USUARIO!, { delay: 15 });
  await page.type('#password', env.WFM_CLAVE!, { delay: 15 });
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60_000 }).catch(() => undefined),
    page.click('#sign-in'),
  ]);
  // Si WFM avisa que se alcanzó el máximo de sesiones, marca "cerrar la sesión más antigua" y reintenta.
  if (await page.$('#password')) {
    const cerrar = await page.$('input[type="checkbox"][id*="del"], input[type="checkbox"][name*="del"]');
    if (cerrar) {
      await cerrar.click();
      await page.type('#password', env.WFM_CLAVE!, { delay: 15 });
      await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60_000 }).catch(() => undefined), page.click('#sign-in')]);
    }
  }
  if (await page.$('#password')) throw new Error('WFM rechazó el login (revisa WFM_USUARIO y WFM_CLAVE)');
}

/** Grupos BIO en WFM: nombre → providerId (se leen de la consola; si no, se usan los conocidos). */
const GRUPOS_CONOCIDOS: Record<string, string> = { BIO_ZONA_RM_B2C: '6957', BIO_ZONA_NORTE_B2C: '6936' };

async function grupos(page: Page, nombres: string[]): Promise<Record<string, string>> {
  await page.waitForSelector('button[data-label-pid]', { timeout: 60_000 }).catch(() => undefined);
  const enPantalla = await page.evaluate(() => {
    const m: Record<string, string> = {};
    document.querySelectorAll('button[data-label-pid]').forEach(b => { m[(b.textContent || '').trim()] = b.getAttribute('data-label-pid') || ''; });
    return m;
  });
  const out: Record<string, string> = {};
  for (const n of nombres) {
    const id = enPantalla[n] || GRUPOS_CONOCIDOS[n];
    if (!id) throw new Error(`No encontré el grupo ${n} en WFM`);
    out[n] = id;
  }
  return out;
}

/**
 * Descarga la exportación CSV de la lista de actividades (misma que Acciones → Exportar en la
 * Consola de despacho, vista lista, aplicada jerárquicamente) para un grupo y fecha.
 */
async function exportarGrupo(page: Page, grupo: string, providerId: string, fecha: string): Promise<ArchivoWFM> {
  const r = await page.evaluate(async (pid: string, f: string) => {
    const t = Date.now();
    const u = `/?m=gridexport&a=download&itype=manage&providerId=${pid}&date=${f}&panel=top&view=list&downloadId=bio${t}&dates=${f}&recursively=1&${t}`;
    const res = await fetch(u, { credentials: 'include' });
    return { status: res.status, tipo: res.headers.get('content-type') || '', texto: await res.text() };
  }, providerId, fecha);
  if (r.status !== 200 || !/csv|comma/i.test(r.tipo)) throw new Error(`WFM no entregó el CSV de ${grupo} (HTTP ${r.status}, ${r.tipo})`);
  return { nombre: `Actividades-${grupo}_${fecha}.csv`, fecha, filas: leerCSV(r.texto) };
}

/** Descarga, en una sola sesión de WFM, los exports de todos los grupos para cada fecha pedida. */
export async function descargarWFM(env: Env, ...fechas: string[]): Promise<ArchivoWFM[]> {
  if (!env.WFM_USUARIO || !env.WFM_CLAVE) throw new Error('Faltan los secretos WFM_USUARIO y WFM_CLAVE');
  const browser = await puppeteer.launch(env.BROWSER);
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    await login(page, env);
    const nombres = env.WFM_GRUPOS.split(',').map(s => s.trim()).filter(Boolean);
    const ids = await grupos(page, nombres);
    const out: ArchivoWFM[] = [];
    for (const f of fechas) for (const g of nombres) out.push(await exportarGrupo(page, g, ids[g], f));
    return out;
  } finally {
    await browser.close();
  }
}
