// Envío de correos desde un buzón de BIO usando Microsoft Graph (app registrada en Entra ID
// con permiso de aplicación Mail.Send). Así los correos salen de @biospa.cl.
import type { Env } from './env';

let tok: { v: string; exp: number } | null = null;

export const correoListo = (env: Env) => !!(env.MS_TENANT_ID && env.MS_CLIENT_ID && env.MS_CLIENT_SECRET && env.MAIL_FROM);

async function token(env: Env): Promise<string> {
  if (tok && tok.exp > Date.now() + 60_000) return tok.v;
  const r = await fetch(`https://login.microsoftonline.com/${env.MS_TENANT_ID}/oauth2/v2.0/token`, {
    method: 'POST',
    body: new URLSearchParams({ client_id: env.MS_CLIENT_ID!, client_secret: env.MS_CLIENT_SECRET!, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }),
  });
  const j = await r.json<{ access_token?: string; expires_in?: number; error_description?: string }>();
  if (!j.access_token) throw new Error('Microsoft rechazó las credenciales de correo: ' + (j.error_description ?? r.status));
  tok = { v: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return tok.v;
}

export async function enviarCorreo(env: Env, para: string[], asunto: string, html: string) {
  if (!correoListo(env)) throw new Error('El envío de correos aún no está configurado (faltan credenciales de Microsoft).');
  const r = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(env.MAIL_FROM!)}/sendMail`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await token(env)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { subject: asunto, body: { contentType: 'HTML', content: html }, toRecipients: para.map(a => ({ emailAddress: { address: a } })) }, saveToSentItems: true }),
  });
  if (r.status !== 202) throw new Error(`No se pudo enviar el correo (${r.status}): ${(await r.text()).substring(0, 300)}`);
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const ROL: Record<string, string> = {
  DESPACHADOR: 'Despachador: verás tu bandeja con las órdenes de mañana, registrarás el resultado de cada llamada y podrás retirar órdenes de bandeja.',
  SUPERVISOR: 'Supervisor: verás la carga de tu zona, el balance entre despachos y podrás reasignar y repartir órdenes.',
  ADMIN: 'Administrador: además de todo lo anterior, gestionarás usuarios, despachos, turnos, reglas de zona y la descarga desde WFM.',
};

export function htmlInvitacion(nombre: string, rol: string, url: string, invita: string): string {
  return `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;color:#1B2C4C">
  <div style="background:#173D6B;color:#fff;padding:18px 24px;font-size:22px;font-weight:700">Despacho BIO · Entel</div>
  <div style="padding:20px 24px;background:#FAF8F3;line-height:1.5">
  <p>Hola ${esc(nombre)},</p>
  <p>${esc(invita)} te dio acceso a la <b>Plataforma de Despacho BIO</b>, donde se coordina la agenda diaria de instalaciones Entel.</p>
  <p><b>Tu rol:</b> ${esc(ROL[rol] ?? rol)}</p>
  <p style="margin:24px 0"><a href="${url}" style="background:#CC263B;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:700">Entrar a la plataforma</a></p>
  <p><b>Cómo entrar:</b> abre el enlace, escribe tu correo @biospa.cl y pulsa enviar. Te llegará un código de 6 dígitos a este mismo correo; pégalo y listo. La sesión dura 24 horas.</p>
  <p style="color:#5b6378;font-size:13px">Enlace: ${url}<br>Si no esperabas este correo, ignóralo.</p></div></div>`;
}
