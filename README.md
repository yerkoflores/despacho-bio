# Despacho BIO (Cloudflare)

Plataforma de despacho para instalaciones Entel. Worker + D1 + Browser Rendering + Cloudflare Access.

- `src/logic.ts`: lectura del export WFM (mismas reglas que el Office Script LeerCargaWFM), zonas, hora Chile, reparto.
- `src/db.ts`: ingreso de cargas (crea nuevas y actualiza solo campos WFM, nunca pisa lo que trabaja el despacho) y reparto en D1.
- `src/robot.ts`: robot que entra a WFM (calibrado 07-12-2026) y baja hoy, mañana, 6 días de carga futura y el cierre de ayer.
- `src/index.ts`: API y cron (cada hora UTC, filtra 08–18 h Chile cada 2 h).
- `public/`: interfaz (Bandeja, Supervisión, Dashboard, Carga futura, Mapa, Rutas, Historial, Configuración). Librerías externas copiadas en `public/vendor/` (Leaflet; SheetJS se actualiza a 0.20.3 en cada despliegue).
- `scripts/r2.sh`: crea y conecta el bucket R2 de adjuntos si la cuenta lo permite (si no, quedan en D1).

## Desplegar
```
npx wrangler d1 create despacho-bio      # copiar database_id a wrangler.jsonc
npm run db:migrate
npx wrangler secret put WFM_USUARIO
npx wrangler secret put WFM_CLAVE
npx wrangler deploy
```
Luego proteger el dominio con Cloudflare Access y definir `ACCESS_AUD` y `ACCESS_TEAM_DOMAIN`.

## Seguridad
- Toda `/api/*` exige usuario activo en `usuarios`; las acciones que cambian datos deben venir desde la propia plataforma (encabezado Origin).
- Supervisor con zona fija: solo su zona; estados y turnos (globales) solo admin o supervisor sin zona.
- Adjuntos: solo imágenes y audios de una lista cerrada, máximo 6 por orden; se sirven con `nosniff` y `sandbox`.
- `DEV_EMAIL` solo funciona en localhost.

## Local
`npm run db:migrate:local && npm run dev` (usa `DEV_EMAIL` de `.dev.vars`).

## Secretos (GitHub → Settings → Secrets → Actions)
El workflow los copia al Worker en cada despliegue.
- `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`: despliegue.
- `WFM_USUARIO`, `WFM_CLAVE`: usuario dedicado del robot WFM.
- `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`, `MAIL_FROM`: correo de invitaciones y alertas vía Microsoft Graph (app Entra con Mail.Send de aplicación; remitente buzón compartido).
Tras crear o cambiar un secreto hay que volver a desplegar (push a main o "Run workflow").
