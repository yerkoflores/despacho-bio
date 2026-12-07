#!/usr/bin/env bash
# Busca (o crea) la base D1 "despacho-bio" y escribe su id en wrangler.jsonc.
set -euo pipefail
ID=$(npx wrangler d1 list --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const x=JSON.parse(s).find(d=>d.name==="despacho-bio");process.stdout.write(x?x.uuid:"")})')
if [ -z "$ID" ]; then
  npx wrangler d1 create despacho-bio >/dev/null
  ID=$(npx wrangler d1 list --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{process.stdout.write(JSON.parse(s).find(d=>d.name==="despacho-bio").uuid)})')
fi
sed -i "s/REEMPLAZAR_AL_CREAR/$ID/" wrangler.jsonc
echo "D1: $ID"
