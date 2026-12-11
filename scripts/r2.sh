#!/usr/bin/env bash
# Crea (si no existe) el bucket R2 de adjuntos y lo conecta al Worker como ADJUNTOS.
# Si R2 no está activado en la cuenta o el token no tiene permiso, sigue sin R2 (los adjuntos quedan en D1) y avisa.
set -uo pipefail
BUCKET="despacho-bio-adjuntos"
if ! LISTA=$(npx wrangler r2 bucket list 2>&1); then
  echo "::warning::R2 no disponible (actívalo en Cloudflare › R2 y da permiso R2 al token). Los adjuntos siguen en D1."; exit 0
fi
if ! grep -q "$BUCKET" <<<"$LISTA"; then
  if ! npx wrangler r2 bucket create "$BUCKET"; then
    echo "::warning::No pude crear el bucket R2 $BUCKET. Los adjuntos siguen en D1."; exit 0
  fi
fi
sed -i "s|\"browser\": { \"binding\": \"BROWSER\" },|\"r2_buckets\": [{ \"binding\": \"ADJUNTOS\", \"bucket_name\": \"$BUCKET\" }],\n  \"browser\": { \"binding\": \"BROWSER\" },|" wrangler.jsonc
echo "R2 conectado: $BUCKET (los adjuntos nuevos se guardan ahí)"
