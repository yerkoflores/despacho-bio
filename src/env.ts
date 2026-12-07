export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  BROWSER: Fetcher;
  ACCESS_AUD?: string;
  ACCESS_TEAM_DOMAIN?: string;    // p. ej. bio.cloudflareaccess.com
  DEV_EMAIL?: string;
  WFM_URL: string;
  WFM_USUARIO?: string;           // secreto
  WFM_CLAVE?: string;             // secreto
  WFM_GRUPOS: string;             // grupos BIO separados por coma
}
