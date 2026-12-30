#!/usr/bin/env bash
# Checks that telemetry flows apps -> OTel Collector -> OpenObserve (Plan 07).
# Run after `make obs/up`. Exits non-zero, with the reason, if any hop fails.
#
#   1. The Collector is healthy and serves its own metrics on :8888.
#   2. The browser path works: a CORS preflight from the map's origin passes,
#      and a span posted like the map posts it is accepted.
#   3. Traces from idrisi-api and idrisi-worker, the browser span, app
#      metrics, and Postgres and Redis container logs are searchable in
#      OpenObserve.
set -euo pipefail
# Pipes into grep use `>/dev/null`, not `grep -q`: -q stops reading at the first
# match, curl then fails writing the rest, and pipefail fails the whole check.

O2_URL=${OPENOBSERVE_URL:-http://localhost:${OBS_OPENOBSERVE_PORT:-5080}}
O2_USER=${OPENOBSERVE_USER:-admin@idrisi.local}
O2_PASSWORD=${OPENOBSERVE_PASSWORD:-Idrisi-dev-2026!}
OTLP_URL=${OTLP_URL:-http://localhost:${OBS_OTLP_HTTP_PORT:-4318}}
OTEL_METRICS_URL=${OTEL_METRICS_URL:-http://localhost:${OBS_COLLECTOR_METRICS_PORT:-8888}/metrics}
OTEL_HEALTH_URL=${OTEL_HEALTH_URL:-http://localhost:${OBS_COLLECTOR_HEALTH_PORT:-13133}}
API_URL=${API_URL:-http://localhost:${IDRISI_API_PORT:-4000}}
WEB_ORIGIN=${IDRISI_WEB_ORIGIN:-http://localhost:3000}
TIMEOUT=${OBS_SMOKE_TIMEOUT:-180}

fail() { echo "observability smoke: FAIL: $*" >&2; exit 1; }
ok() { echo "observability smoke: ok: $*"; }

deadline=$((SECONDS + TIMEOUT))
until curl -fsS "$OTEL_HEALTH_URL" >/dev/null 2>&1; do
  ((SECONDS < deadline)) || fail "Collector not healthy at $OTEL_HEALTH_URL"
  sleep 2
done
ok "Collector healthy"

curl -fsS "$OTEL_METRICS_URL" | grep '^otelcol_' >/dev/null || fail "no Collector metrics at $OTEL_METRICS_URL"
ok "Collector self-metrics on :8888"

allow=$(curl -fsS -o /dev/null -D - -X OPTIONS "$OTLP_URL/v1/traces" \
  -H "Origin: $WEB_ORIGIN" -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: content-type" |
  tr -d '\r' | awk -F': ' 'tolower($1)=="access-control-allow-origin" {print $2}')
[[ "$allow" == "$WEB_ORIGIN" ]] || fail "CORS preflight from $WEB_ORIGIN not allowed (got '$allow')"
ok "CORS allows $WEB_ORIGIN"

# A page.load span shaped like the map's (apps/web/src/lib/telemetry.ts).
now_ns=$(($(date +%s) * 1000000000))
trace_id=$(od -An -tx1 -N16 /dev/urandom | tr -d ' \n')
span_id=$(od -An -tx1 -N8 /dev/urandom | tr -d ' \n')
curl -fsS -o /dev/null -X POST "$OTLP_URL/v1/traces" -H "Origin: $WEB_ORIGIN" \
  -H "Content-Type: application/json" --data-binary @- <<JSON || fail "Collector refused the browser span"
{"resourceSpans":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":"idrisi-web"}}]},
 "scopeSpans":[{"scope":{"name":"@idrisi/web"},"spans":[{"traceId":"$trace_id","spanId":"$span_id",
 "name":"page.load","kind":3,"startTimeUnixNano":"$((now_ns - 900000000))","endTimeUnixNano":"$now_ns",
 "attributes":[{"key":"url.path","value":{"stringValue":"/"}}]}]}]}]}
JSON
ok "browser span accepted"

# Give the API a request to trace; the worker traces its own ticks.
curl -fsS "$API_URL/healthz" >/dev/null || fail "API not answering at $API_URL"

search() {
  local sql=$1 type=$2 start end
  end=$(($(date +%s) * 1000000 + 60000000))
  start=$((end - 3600000000))
  curl -fsS -u "$O2_USER:$O2_PASSWORD" -H 'Content-Type: application/json' \
    "$O2_URL/api/default/_search?type=$type" \
    -d "{\"query\":{\"sql\":\"$sql\",\"start_time\":$start,\"end_time\":$end,\"from\":0,\"size\":50}}" 2>/dev/null || true
}

wait_for() {
  local what=$1 sql=$2 type=$3 pattern=$4
  until search "$sql" "$type" | grep "$pattern" >/dev/null; do
    ((SECONDS < deadline)) || fail "$what never reached OpenObserve"
    sleep 5
  done
  ok "$what in OpenObserve"
}

wait_for "idrisi-api traces" "SELECT service_name FROM \\\"default\\\" WHERE service_name = 'idrisi-api'" traces idrisi-api
wait_for "idrisi-worker traces" "SELECT service_name FROM \\\"default\\\" WHERE service_name = 'idrisi-worker'" traces idrisi-worker
wait_for "Postgres logs" "SELECT service_name FROM \\\"default\\\" WHERE service_name = 'idrisi-postgres'" logs idrisi-postgres
wait_for "Redis logs" "SELECT service_name FROM \\\"default\\\" WHERE service_name = 'idrisi-redis'" logs idrisi-redis
wait_for "idrisi-api logs" "SELECT service_name FROM \\\"default\\\" WHERE service_name = 'idrisi-api'" logs idrisi-api
wait_for "idrisi-worker logs" "SELECT service_name FROM \\\"default\\\" WHERE service_name = 'idrisi-worker'" logs idrisi-worker
# Log lines written inside a span name its trace (OpenObserve links the two).
wait_for "idrisi-api log lines with trace ids" "SELECT trace_id FROM \\\"default\\\" WHERE service_name = 'idrisi-api' AND trace_id IS NOT NULL" logs '"trace_id":"[0-9a-f]'
wait_for "idrisi-worker log lines with trace ids" "SELECT trace_id FROM \\\"default\\\" WHERE service_name = 'idrisi-worker' AND trace_id IS NOT NULL" logs '"trace_id":"[0-9a-f]'
wait_for "browser page.load span" "SELECT operation_name FROM \\\"default\\\" WHERE service_name = 'idrisi-web'" traces page.load

until curl -fsS -u "$O2_USER:$O2_PASSWORD" "$O2_URL/api/default/streams?type=metrics" 2>/dev/null |
  grep 'http_server_request_duration' >/dev/null; do
  ((SECONDS < deadline)) || fail "API request metric never reached OpenObserve"
  sleep 5
done
ok "app metrics in OpenObserve"
echo "observability smoke: all hops pass"
