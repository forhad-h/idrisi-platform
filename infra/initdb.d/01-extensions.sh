#!/usr/bin/env bash
# Runs once, when the Postgres data volume is first initialised.
# Enables the extensions the schema (Plan 03) relies on in the application
# database. IF NOT EXISTS keeps it safe alongside the image's own init
# scripts, which also create timescaledb.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-SQL
	CREATE EXTENSION IF NOT EXISTS timescaledb;
	CREATE EXTENSION IF NOT EXISTS postgis;
	CREATE EXTENSION IF NOT EXISTS pgcrypto;
SQL

echo "01-extensions: postgis, timescaledb and pgcrypto enabled in ${POSTGRES_DB}"
