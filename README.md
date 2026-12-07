# Despacho BIO (Cloudflare)

Plataforma de despacho para instalaciones Entel. Worker + D1 + Browser Rendering + Cloudflare Access.

- `src/logic.ts`: lectura del export WFM (mismas reglas que el Office Script LeerCargaWFM), zonas, hora Chile, reparto.
- `src/db.ts`: ingreso de cargas (crea nuevas y actualiza solo campos WFM, nunca pisa lo que trabaja el despacho) y reparto en D1.
- `src/robot.ts`: robot que entra a WFM y exporta la agenda de mañana (selectores por calibrar).
- `src/index.ts`: API y cron (cada hora UTC, filtra 08–18 h Chile cada 2 h).
- `public/`: interfaz (Bandeja, Supervisión, Cargas WFM, Horarios, Administración).

## Desplegar
```
npx wrangler d1 create despacho-bio      # copiar database_id a wrangler.jsonc
npm run db:migrate
npx wrangler secret put WFM_USUARIO
npx wrangler secret put WFM_CLAVE
npx wrangler deploy
```
Luego proteger el dominio con Cloudflare Access (login Microsoft) y definir `ACCESS_AUD` y `ACCESS_TEAM_DOMAIN`.

## Local
`npm run db:migrate:local && npm run dev` (usa `DEV_EMAIL` de `.dev.vars`).
