// Robot WFM: entra a Oracle Field Service con el usuario dedicado de BIO usando el navegador
// en la nube de Cloudflare (Browser Rendering) y descarga las actividades de mañana de cada grupo.
//
// ESTADO: login y captura de la exportación escritos según la interfaz estándar de OFSC.
// Los selectores se calibran contra la pantalla real de ericssonchile antes de activarlo.
import puppeteer, { type Page } from '@cloudflare/puppeteer';
import type { Env } from './env';
import type { Celda } from './logic';

export interface ArchivoWFM { nombre: string; filas: Celda[][] }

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

async function escribir(page: Page, selectores: string[], valor: string) {
  for (const s of selectores) {
    const el = await page.$(s);
    if (el) { await el.click({ clickCount: 3 }); await el.type(valor, { delay: 20 }); return; }
  }
  throw new Error(`No encontré el campo (${selectores.join(' | ')}) en ${page.url()}`);
}

async function login(page: Page, env: Env) {
  await page.goto(env.WFM_URL, { waitUntil: 'networkidle2', timeout: 60_000 });
  await escribir(page, ['#username', 'input[name="username"]', 'input[type="email"]'], env.WFM_USUARIO!);
  await escribir(page, ['#password', 'input[name="password"]', 'input[type="password"]'], env.WFM_CLAVE!);
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60_000 }).catch(() => undefined),
    page.keyboard.press('Enter'),
  ]);
  if (await page.$('input[type="password"]')) throw new Error('WFM rechazó el login (revisa usuario y clave del robot)');
}

/**
 * Exporta la lista de actividades de un grupo para una fecha desde la Consola de despacho.
 * Captura la respuesta de la exportación (CSV) desde la red del navegador.
 */
async function exportarGrupo(page: Page, grupo: string, fecha: string): Promise<ArchivoWFM> {
  const csv = new Promise<string>((ok, mal) => {
    const t = setTimeout(() => mal(new Error(`WFM no entregó la exportación de ${grupo}`)), 90_000);
    page.on('response', async r => {
      const tipo = r.headers()['content-type'] ?? '';
      const disp = r.headers()['content-disposition'] ?? '';
      if (/csv|excel|spreadsheet|octet-stream/i.test(tipo) || /attachment/i.test(disp)) {
        clearTimeout(t); ok(await r.text());
      }
    });
  });
  // Pasos de la interfaz (a calibrar): grupo en el árbol de recursos → fecha → vista lista → Acciones → Exportar
  await page.evaluate((g: string) => {
    const el = [...document.querySelectorAll<HTMLElement>('[role="treeitem"], .resource-tree *')].find(e => e.textContent?.trim() === g);
    el?.click();
  }, grupo);
  await page.evaluate((f: string) => {
    const i = document.querySelector<HTMLInputElement>('input[type="date"], input.date-picker, input[aria-label*="Fecha"]');
    if (i) { i.value = f.split('-').reverse().join('/'); i.dispatchEvent(new Event('change', { bubbles: true })); }
  }, fecha);
  const clic = async (texto: string) => {
    const ok = await page.evaluate((t: string) => {
      const el = [...document.querySelectorAll<HTMLElement>('button, a, [role="menuitem"], [role="button"]')].find(e => e.textContent?.trim() === t);
      el?.click(); return !!el;
    }, texto);
    if (!ok) throw new Error(`No encontré "${texto}" en WFM`);
    await new Promise(r => setTimeout(r, 1500));
  };
  await clic('Acciones');
  await clic('Exportar');
  return { nombre: `${grupo}_${fecha}.csv`, filas: leerCSV(await csv) };
}

export async function descargarWFM(env: Env, fecha: string): Promise<ArchivoWFM[]> {
  if (!env.WFM_USUARIO || !env.WFM_CLAVE) throw new Error('Faltan los secretos WFM_USUARIO y WFM_CLAVE');
  const browser = await puppeteer.launch(env.BROWSER);
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    await login(page, env);
    const out: ArchivoWFM[] = [];
    for (const g of env.WFM_GRUPOS.split(',').map(s => s.trim()).filter(Boolean)) out.push(await exportarGrupo(page, g, fecha));
    return out;
  } finally {
    await browser.close();
  }
}
