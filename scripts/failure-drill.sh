#!/usr/bin/env bash
# A failure drill against the running stack (`make up` and `make obs/up` first):
# stop Postgres, then Redis, mid-run, and check that the API reports each outage
# the way people and alerts see it, and recovers on its own when the service
# comes back. Exits non-zero, with the reason, at the first step that doesn't.
#
#   Postgres down:  /healthz answers 503 and API calls fail (5xx); the
#                   "idrisi-api-errors" and "idrisi-database-errors" alert
#                   queries find the outage in OpenObserve.
#   Postgres back:  /healthz answers 200 again and API calls succeed, with no
#                   restart of the API (its pool reconnects).
#   Alerts:         OpenObserve itself, on its own schedule, sends the
#                   "idrisi-api-errors" alert for the Postgres outage to the
#                   alert webhook (the development receiver, listening here).
#   Redis down:     the API keeps answering (the live feed's reader waits) and
#                   the worker stays up.
#   Redis back:     the live feed accepts sockets and the worker fetches again.
#   Worker crash:   killed outright (SIGKILL), Docker restarts it and it
#                   fetches again.
#   Cerbos down:    once its 30 s decision cache runs out, the API refuses
#                   calls (fails closed, 5xx) instead of letting them through;
#                   Cerbos back, calls succeed again.
#   Keycloak down:  a token issued before keeps working (the API has the
#                   signing keys), no new sign-in is possible; Keycloak back,
#                   new tokens work.
set -euo pipefail

API_URL=${API_URL:-http://localhost:${IDRISI_API_PORT:-4000}}
O2_URL=${OPENOBSERVE_URL:-http://localhost:${OBS_OPENOBSERVE_PORT:-5080}}
O2_USER=${OPENOBSERVE_USER:-admin@idrisi.local}
O2_PASSWORD=${OPENOBSERVE_PASSWORD:-Idrisi-dev-2026!}
PROJECT=${COMPOSE_PROJECT_NAME:-idrisi}
ALERTS_DIR=${ALERTS_DIR:-infra/observability/alerts}
TIMEOUT=${DRILL_TIMEOUT:-120}
# An alert is checked once a minute over the last 5; leave room for both.
ALERT_TIMEOUT=${DRILL_ALERT_TIMEOUT:-420}
ALERTS_TOOL=node_modules/bayt-al-hikma/infra/observability/alerts.mjs

fail() { echo "failure drill: FAIL: $*" >&2; exit 1; }
ok() { echo "failure drill: ok: $*"; }
status() { curl -s -o /dev/null -w '%{http_code}' "$@" || true; }

# Waits until `cmd` succeeds, or fails with `what`.
wait_until() {
  local what=$1; shift
  local deadline=$((SECONDS + TIMEOUT))
  until "$@"; do
    ((SECONDS < deadline)) || fail "$what (waited ${TIMEOUT}s)"
    sleep 2
  done
}

container() { echo "${PROJECT}-$1-1"; }
token() { scripts/dev-token.sh analyst; }
list_url="$API_URL/trpc/entities.list?input=%7B%22limit%22%3A1%7D"
api_call() { status -H "Authorization: Bearer $(token)" "$list_url"; }

# Runs one alert's own SQL over the last 10 minutes; true when it returns a row,
# which is exactly when OpenObserve would raise that alert.
alert_fires() {
  local file="$ALERTS_DIR/$1.json" end start body
  end=$(($(date +%s) * 1000000))
  start=$((end - 600000000))
  body=$(node -e '
    const a = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    process.stdout.write(JSON.stringify({ query: { sql: a.query_condition.sql,
      start_time: Number(process.argv[2]), end_time: Number(process.argv[3]), from: 0, size: 5 } }));
  ' "$file" "$start" "$end")
  local type
  type=$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).stream_type)' "$file")
  curl -fsS -u "$O2_USER:$O2_PASSWORD" -H 'Content-Type: application/json' \
    "$O2_URL/api/default/_search?type=$type" -d "$body" 2>/dev/null |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.exit((JSON.parse(s).hits??[]).length>0?0:1))'
}

healthz_is() { [ "$(status "$API_URL/healthz")" = "$1" ]; }
api_call_is() { [ "$(api_call)" = "$1" ]; }
api_call_fails() { local code; code=$(api_call); [ "$code" -ge 500 ] 2>/dev/null; }
running() { [ "$(docker inspect -f '{{.State.Running}}' "$(container "$1")")" = true ]; }

# Fetch the token before Postgres goes (Keycloak doesn't need it, but be sure).
token >/dev/null || fail "no development token from Keycloak"
api_call_is 200 || fail "API not answering before the drill"
ok "stack healthy before the drill"

# --- Alerts on their own schedule ----------------------------------------------
# Re-import the alerts first: fresh ones start their schedule now, with no
# silence period left over from CI's earlier test sends. Then listen where
# their webhook points (the development receiver).
alert_env=(OPENOBSERVE_URL="$O2_URL" OPENOBSERVE_USER="$O2_USER" OPENOBSERVE_PASSWORD="$O2_PASSWORD"
  OBS_ALERT_DESTINATION="${OBS_ALERT_DESTINATION:-idrisi-alerts}")
env "${alert_env[@]}" node "$ALERTS_TOOL" "$ALERTS_DIR" >/dev/null || fail "couldn't re-import the alerts"
notifications=$(mktemp)
env "${alert_env[@]}" node "$ALERTS_TOOL" listen >"$notifications" 2>&1 &
listener=$!
trap 'kill "$listener" 2>/dev/null || true' EXIT
ok "alerts re-imported; listening for notifications"

# --- Postgres -----------------------------------------------------------------
api_restarts=$(docker inspect -f '{{.RestartCount}}' "$(container api)")
docker stop "$(container postgres)" >/dev/null
wait_until "API /healthz never reported the database down" healthz_is 503
ok "Postgres down: /healthz answers 503"
wait_until "API calls didn't fail while the database was down" api_call_fails
for _ in $(seq 1 12); do api_call >/dev/null; done # enough 5xx for the alert's threshold
ok "Postgres down: API calls fail with 5xx"
wait_until "the idrisi-api-errors alert never saw the outage" alert_fires idrisi-api-errors
ok "Postgres down: the idrisi-api-errors alert query finds it"

docker start "$(container postgres)" >/dev/null
wait_until "API /healthz didn't recover after Postgres came back" healthz_is 200
wait_until "API calls didn't recover after Postgres came back" api_call_is 200
[ "$(docker inspect -f '{{.RestartCount}}' "$(container api)")" = "$api_restarts" ] ||
  fail "the API restarted to recover; its pool should reconnect by itself"
ok "Postgres back: the API recovered without a restart"
wait_until "the idrisi-database-errors alert never saw Postgres stop" alert_fires idrisi-database-errors
ok "Postgres stop: the idrisi-database-errors alert query finds it"

# --- Redis --------------------------------------------------------------------
docker stop "$(container redis)" >/dev/null
sleep 5
healthz_is 200 || fail "API /healthz failed while only Redis was down"
api_call_is 200 || fail "API calls failed while only Redis was down"
running worker || fail "the worker exited while Redis was down"
ok "Redis down: the API keeps answering and the worker stays up"

since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
docker start "$(container redis)" >/dev/null
live_feed_opens() {
  TOKEN=$(token) API_WS="${API_URL/http/ws}" node -e '
    const ws = new WebSocket(`${process.env.API_WS}/ws/tracks?access_token=${process.env.TOKEN}`,
      { headers: { origin: "http://localhost:3000" } });
    const t = setTimeout(() => process.exit(1), 5000);
    ws.onopen = () => setTimeout(() => { clearTimeout(t); ws.close(); process.exit(0); }, 1000);
    ws.onclose = () => process.exit(1);
    ws.onerror = () => process.exit(1);
  '
}
wait_until "the live feed didn't accept a socket after Redis came back" live_feed_opens
worker_fetched() {
  docker logs --since "$since" "$(container worker)" 2>&1 | grep -E '"msg":"(opensky|usgs) fetch"' >/dev/null
}
running worker || fail "the worker isn't running after Redis came back"
wait_until "the worker never fetched again after Redis came back" worker_fetched
ok "Redis back: the live feed accepts sockets and the worker fetches again"

# --- Worker crash ---------------------------------------------------------------
# `docker kill` counts as a manual stop and Docker wouldn't restart it, so kill
# the process itself, as a crash would.
worker_restarts=$(docker inspect -f '{{.RestartCount}}' "$(container worker)")
since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
sudo kill -9 "$(docker inspect -f '{{.State.Pid}}' "$(container worker)")"
worker_restarted() {
  running worker && [ "$(docker inspect -f '{{.RestartCount}}' "$(container worker)")" -gt "$worker_restarts" ]
}
wait_until "Docker didn't restart the crashed worker" worker_restarted
wait_until "the restarted worker never fetched" worker_fetched
ok "worker crash: Docker restarted it and it fetches again"

# --- Cerbos --------------------------------------------------------------------
docker stop "$(container cerbos)" >/dev/null
wait_until "the API kept allowing calls with Cerbos down (it must fail closed)" api_call_fails
ok "Cerbos down: the API refuses calls (fails closed)"
docker start "$(container cerbos)" >/dev/null
wait_until "API calls didn't recover after Cerbos came back" api_call_is 200
ok "Cerbos back: calls succeed again"

# --- Keycloak ------------------------------------------------------------------
held=$(token)
held_call() { status -H "Authorization: Bearer $held" "$list_url"; }
docker stop "$(container keycloak)" >/dev/null
[ "$(held_call)" = 200 ] || fail "a token issued before Keycloak stopped no longer works"
if token >/dev/null 2>&1; then fail "a new token was issued with Keycloak down"; fi
ok "Keycloak down: an existing token still works, no new sign-in"
docker start "$(container keycloak)" >/dev/null
token_works() { [ "$(api_call 2>/dev/null)" = 200 ]; }
wait_until "no new token worked after Keycloak came back" token_works
ok "Keycloak back: new tokens work"

# --- The alert, sent by OpenObserve on its own --------------------------------
alert_sent() { grep -F "idrisi-api-errors" "$notifications" >/dev/null; }
TIMEOUT=$ALERT_TIMEOUT wait_until "OpenObserve never sent the idrisi-api-errors alert for the Postgres outage" alert_sent
ok "OpenObserve sent the idrisi-api-errors alert on its own schedule"

echo "failure drill: all steps pass"
