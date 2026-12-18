#!/usr/bin/env bash
# Plan 02 infra check: start the data plane in a throwaway Compose project,
# assert it is healthy and has the expected extensions, then tear it down.
#
# Runs on its own project name, ports and volumes, so it never touches the
# dev stack that `make up` manages. Usage: scripts/check-infra.sh
# (or `make infra/check`). Needs Docker with the Compose plugin.
set -euo pipefail

cd "$(dirname "$0")/.."

PROJECT="${CHECK_INFRA_PROJECT:-idrisi-check}"
HEALTHY_WITHIN_S="${CHECK_INFRA_HEALTHY_WITHIN:-30}"
EXPECTED_POSTGIS="${CHECK_INFRA_POSTGIS:-3.}"
EXPECTED_TIMESCALEDB="${CHECK_INFRA_TIMESCALEDB:-2.}"

export IDRISI_PG_PORT="${CHECK_INFRA_PG_PORT:-55432}"
export IDRISI_REDIS_PORT="${CHECK_INFRA_REDIS_PORT:-56379}"
export IDRISI_PG_VOLUME="${PROJECT}-pg-data"
export IDRISI_REDIS_VOLUME="${PROJECT}-redis-data"
# The check must not pick up a developer's infra/.env overrides.
export POSTGRES_USER=idrisi POSTGRES_PASSWORD=idrisi POSTGRES_DB=idrisi

compose() {
  docker compose --project-name "$PROJECT" -f infra/docker-compose.yml "$@"
}

log() { printf '[check-infra] %s\n' "$*"; }
fail() {
  printf '[check-infra] FAIL: %s\n' "$*" >&2
  exit 1
}

teardown() {
  log "tearing down ${PROJECT} (containers and volumes)"
  compose down -v --remove-orphans >/dev/null 2>&1 || true
}
trap teardown EXIT

sql() {
  compose exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -tAc "$1"
}

# Start from nothing, so the init scripts run as they would on a new machine.
compose down -v --remove-orphans >/dev/null 2>&1 || true

log "pulling images (not counted in the startup time)"
compose pull --quiet

log "starting the stack; both services must be healthy within ${HEALTHY_WITHIN_S}s"
start=$(date +%s)
compose up -d --wait --wait-timeout "$HEALTHY_WITHIN_S" ||
  fail "services were not healthy within ${HEALTHY_WITHIN_S}s"
elapsed=$(($(date +%s) - start))
log "healthy after ${elapsed}s"

postgis=$(sql "SELECT PostGIS_Lib_Version();")
log "PostGIS ${postgis}"
[[ "$postgis" == "$EXPECTED_POSTGIS"* ]] ||
  fail "PostGIS is ${postgis}, expected ${EXPECTED_POSTGIS}*"

# PostGIS_Version() is the query named in the roadmap; it must answer too.
full=$(sql "SELECT PostGIS_Version();")
[[ "$full" == "${postgis%.*}"* ]] || fail "PostGIS_Version() returned '${full}'"

timescaledb=$(sql "SELECT extversion FROM pg_extension WHERE extname='timescaledb';")
log "TimescaleDB ${timescaledb}"
[[ "$timescaledb" == "$EXPECTED_TIMESCALEDB"* ]] ||
  fail "TimescaleDB is '${timescaledb}', expected ${EXPECTED_TIMESCALEDB}*"

pgcrypto=$(sql "SELECT count(*) FROM pg_extension WHERE extname='pgcrypto';")
[[ "$pgcrypto" == "1" ]] || fail "pgcrypto is not enabled"

# A hypertable with a PostGIS column proves the two extensions work together.
# Done in one transaction and rolled back, so it leaves nothing behind.
sql "BEGIN;
     CREATE TABLE _check_infra (ts timestamptz NOT NULL, geom geometry(Point, 4326));
     SELECT create_hypertable('_check_infra', 'ts');
     INSERT INTO _check_infra VALUES (now(), ST_SetSRID(ST_MakePoint(-73.95, 40.7), 4326));
     ROLLBACK;" >/dev/null ||
  fail "could not create a hypertable with a geometry column"
log "hypertable with a geometry column: ok"

pong=$(compose exec -T redis redis-cli ping)
[[ "$pong" == "PONG" ]] || fail "redis-cli ping returned '${pong}'"
log "Redis $(compose exec -T redis redis-server --version | awk '{print $3}'): PONG"

# Startup logs must be free of errors. Only the real server's startup counts:
# on a fresh volume the image first runs its init scripts on a temporary
# server, and Timescale's own script logs two known, harmless lines there
# (see infra/README.md, "Known log lines").
pg_startup=$(compose logs --no-color postgres |
  sed -n '/PostgreSQL init process complete; ready for start up/,$p')
[[ -n "$pg_startup" ]] || fail "Postgres never finished its init process"
if grep -E '(ERROR|FATAL|PANIC):' <<<"$pg_startup"; then
  fail "Postgres logged errors during startup (above)"
fi
if compose logs --no-color redis | grep -E '# (ERR|Error|Fatal|FATAL)'; then
  fail "Redis logged errors during startup (above)"
fi
log "startup logs: no errors"

log "PASS"
