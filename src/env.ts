export interface Env {
  DB: D1Database;
  ADJUNTOS?: R2Bucket;            // opcional: si existe, los adjuntos van a R2; si no, a D1 en partes
  ASSETS: Fetcher;
  BROWSER: Fetcher;
  ACCESS_AUD?: string;
  ACCESS_TEAM_DOMAIN?: string;    // p. ej. bio.cloudflareaccess.com
  DEV_EMAIL?: string;
  WFM_URL: string;
  WFM_USUARIO?: string;           // secreto
  WFM_CLAVE?: string;             // secreto
  WFM_GRUPOS: string;             // grupos BIO separados por coma
  APP_URL: string;
  MS_TENANT_ID?: string;          // correo vía Microsoft Graph (secretos)
  MS_CLIENT_ID?: string;
  MS_CLIENT_SECRET?: string;
  MAIL_FROM?: string;             // buzón remitente: plataforma.despacho@biospa.cl (buzón compartido)
}
