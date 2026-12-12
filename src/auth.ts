// Autenticación: Cloudflare Access (login con correo Microsoft de BIO) delante del Worker.
// Verificamos el JWT de Access y buscamos el usuario en la tabla usuarios.
import type { Env } from './env';

export interface Usuario { email: string; nombre: string; rol: 'DESPACHADOR' | 'SUPERVISOR' | 'ADMIN'; despacho: string | null; zona: string | null }

let jwks: { keys: JsonWebKey[]; at: number } | null = null;

const b64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), c => c.charCodeAt(0));

async function verificarAccess(token: string, env: Env): Promise<string | null> {
  const [h, p, s] = token.split('.');
  if (!h || !p || !s) return null;
  const header = JSON.parse(new TextDecoder().decode(b64url(h)));
  const payload = JSON.parse(new TextDecoder().decode(b64url(p)));
  if (!jwks || Date.now() - jwks.at > 3600_000) {
    const r = await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
    jwks = { keys: ((await r.json()) as { keys: JsonWebKey[] }).keys, at: Date.now() };
  }
  const jwk = jwks.keys.find(k => (k as JsonWebKey & { kid?: string }).kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(s), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) return null;
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(env.ACCESS_AUD)) return null;
  const ahora = Date.now() / 1000;
  if (!payload.exp || payload.exp < ahora) return null;
  if (payload.nbf && payload.nbf > ahora + 60) return null;
  if (payload.iss && payload.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`) return null;
  return String(payload.email || '').toLowerCase() || null;
}

export async function usuarioDe(req: Request, env: Env): Promise<Usuario | null> {
  let email: string | null = null;
  if (env.ACCESS_AUD && env.ACCESS_TEAM_DOMAIN) {
    const t = req.headers.get('Cf-Access-Jwt-Assertion');
    if (t) email = await verificarAccess(t, env).catch(() => null);
  } else if (env.DEV_EMAIL && ['localhost', '127.0.0.1'].includes(new URL(req.url).hostname)) {
    // Solo desarrollo local (wrangler dev): sin Access configurado. Nunca funciona en el dominio publicado.
    email = req.headers.get('X-Dev-Email') || env.DEV_EMAIL;
  }
  if (!email) return null;
  const u = await env.DB.prepare('SELECT email,nombre,rol,despacho,zona FROM usuarios WHERE lower(email)=? AND activo=1')
    .bind(email.toLowerCase()).first<Usuario>();
  if (u && u.rol === 'DESPACHADOR' && !u.despacho) {
    // Despachador sin despacho vinculado: se vincula solo con el despacho del mismo nombre
    u.despacho = await despachoPorNombre(env, u.nombre);
    if (u.despacho) await env.DB.prepare('UPDATE usuarios SET despacho=? WHERE lower(email)=?').bind(u.despacho, u.email.toLowerCase()).run();
  }
  return u;
}

const normN = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
export async function despachoPorNombre(env: Env, nombre: string): Promise<string | null> {
  const ds = (await env.DB.prepare('SELECT nombre FROM despachos WHERE activo=1').all<{ nombre: string }>()).results;
  const n = normN(nombre || '');
  return ds.find(d => normN(d.nombre) === n)?.nombre
    ?? ds.find(d => n.split(' ').length >= 2 && normN(d.nombre).split(' ').slice(0, 2).join(' ') === n.split(' ').slice(0, 2).join(' '))?.nombre ?? null;
}
