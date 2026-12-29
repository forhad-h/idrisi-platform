#!/usr/bin/env bash
# Prints an access token for a development user from the local Keycloak
# (infra/keycloak), for calling the API with curl:
#   curl -H "Authorization: Bearer $(scripts/dev-token.sh analyst)" localhost:4000/trpc/...
# Development only: uses the idrisi-cli client's password grant.
set -euo pipefail
user=${1:-analyst}
issuer=${OIDC_ISSUER:-http://localhost:8080/realms/idrisi}
password=${DEV_PASSWORD:-idrisi-dev}
curl -fsS "$issuer/protocol/openid-connect/token" \
  --data-urlencode grant_type=password \
  --data-urlencode client_id=idrisi-cli \
  --data-urlencode "username=$user" \
  --data-urlencode "password=$password" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).access_token))'
