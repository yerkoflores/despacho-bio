#!/usr/bin/env bash
# Crea (si no existe) la aplicación de Cloudflare Access que protege la plataforma
# y exporta ACCESS_AUD para el despliegue. Login: PIN al correo @biospa.cl.
set -euo pipefail
API="https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/access"
H=(-H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H "Content-Type: application/json")
DOMINIO="despacho-bio.yflores.workers.dev"

# Proveedor de identidad: PIN por correo (one-time PIN)
IDPS=$(curl -sf "${H[@]}" "$API/identity_providers" || echo '{"result":[]}')
OTP=$(echo "$IDPS" | jq -r '.result[]? | select(.type=="onetimepin") | .id' | head -1)
if [ -z "$OTP" ]; then
  OTP=$(curl -s "${H[@]}" -X POST "$API/identity_providers" -d '{"type":"onetimepin","name":"PIN por correo","config":{}}' | jq -r '.result.id // empty')
  [ -z "$OTP" ] && echo "::warning::No pude crear el login por PIN (falta permiso de proveedores de identidad en el token)"
fi
echo "IdP PIN: ${OTP:-no disponible}"

APP=$(curl -sf "${H[@]}" "$API/apps" | jq -c --arg d "$DOMINIO" '[.result[]? | select(.domain==$d)][0] // empty')
if [ -z "$APP" ]; then
  BODY=$(jq -n --arg d "$DOMINIO" --arg otp "$OTP" '{
    name:"Despacho BIO", type:"self_hosted", domain:$d, session_duration:"24h",
    app_launcher_visible:true,
    allowed_idps:(if $otp=="" then [] else [$otp] end), auto_redirect_to_identity:false,
    policies:[{name:"Correos BIO", decision:"allow", include:[{email_domain:{domain:"biospa.cl"}}]}]
  }')
  APP=$(curl -s "${H[@]}" -X POST "$API/apps" -d "$BODY" | jq -c '.result // empty')
  [ -z "$APP" ] && { echo "::error::No pude crear la aplicación de Access"; exit 1; }
  echo "Aplicación de Access creada"
fi
AUD=$(echo "$APP" | jq -r '.aud')
echo "ACCESS_AUD=$AUD" >> "$GITHUB_ENV"
echo "Access AUD listo"
