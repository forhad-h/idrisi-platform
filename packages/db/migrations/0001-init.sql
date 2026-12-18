-- 0001-init: the core schema from README.md §8, verbatim, with two
-- changes (see design/build-roadmap.md, Plan 03):
--   * CREATE EXTENSION IF NOT EXISTS, because Plan 02's init script already
--     enables all three extensions in the dev database.
--   * audit_log's prev_hash / hash columns are added by 0002, so the
--     hash chain lands as its own reviewable migration. After 0002 the
--     table is exactly §8's.

-- Enable extensions
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS timescaledb;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Entities (aircraft, vessels, infrastructure, events)
CREATE TABLE entities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id TEXT NOT NULL,           -- ICAO24 for aircraft, MMSI for ships
  source TEXT NOT NULL,                -- 'opensky', 'aisstream', 'firms', 'usgs'
  entity_type TEXT NOT NULL,           -- 'aircraft', 'vessel', 'fire', 'earthquake'
  callsign TEXT,
  name TEXT,
  classification TEXT DEFAULT 'UNCLASS',
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(source, external_id)
);

CREATE INDEX entities_source_type ON entities(source, entity_type);
CREATE INDEX entities_metadata_gin ON entities USING GIN (metadata);

-- Tracks (time-series, partitioned)
CREATE TABLE tracks (
  entity_id UUID REFERENCES entities(id) ON DELETE CASCADE,
  ts TIMESTAMPTZ NOT NULL,
  geom GEOMETRY(Point, 4326) NOT NULL,
  altitude_m REAL,
  velocity_mps REAL,
  heading_deg REAL,
  accuracy_m REAL,
  h3_cell BIGINT,                       -- pre-computed H3 index at resolution 7
  source TEXT NOT NULL,
  raw_payload JSONB
);
SELECT create_hypertable('tracks', 'ts');

CREATE INDEX tracks_geom_gist ON tracks USING GIST (geom);
CREATE INDEX tracks_h3 ON tracks (h3_cell, ts DESC);
CREATE INDEX tracks_entity_ts ON tracks (entity_id, ts DESC);

-- Geofences (user-defined polygons)
CREATE TABLE geofences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  description TEXT,
  geom GEOMETRY(Polygon, 4326) NOT NULL,
  classification TEXT DEFAULT 'UNCLASS',
  active BOOLEAN DEFAULT true,
  created_by UUID,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX geofences_geom_gist ON geofences USING GIST (geom);

-- Alerts (rule firings)
CREATE TABLE alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id UUID,
  entity_id UUID REFERENCES entities(id),
  geofence_id UUID REFERENCES geofences(id),
  severity TEXT NOT NULL,                -- 'info', 'warning', 'critical'
  message TEXT NOT NULL,
  context JSONB,
  triggered_at TIMESTAMPTZ DEFAULT NOW(),
  acknowledged_at TIMESTAMPTZ,
  acknowledged_by UUID
);
CREATE INDEX alerts_triggered ON alerts (triggered_at DESC);
CREATE INDEX alerts_unack ON alerts (triggered_at DESC) WHERE acknowledged_at IS NULL;

-- News events (GDELT, RSS, geocoded)
CREATE TABLE news_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL,                  -- 'gdelt', 'rss-bbc', 'rss-reuters'
  headline TEXT NOT NULL,
  url TEXT,
  published_at TIMESTAMPTZ,
  geom GEOMETRY(Point, 4326),
  location_name TEXT,
  entities_mentioned UUID[],             -- linked entity IDs
  tone REAL,                             -- GDELT tone score (-100 to +100)
  themes TEXT[],
  raw_payload JSONB
);
CREATE INDEX news_events_published ON news_events (published_at DESC);
CREATE INDEX news_events_geom ON news_events USING GIST (geom);
CREATE INDEX news_events_entities_gin ON news_events USING GIN (entities_mentioned);

-- Audit log (immutable, hash-chained for defense credibility)
-- prev_hash / hash: see 0002-audit-log-hash-chain.sql.
CREATE TABLE audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ts TIMESTAMPTZ DEFAULT NOW(),
  user_id UUID,
  action TEXT NOT NULL,                   -- 'view_entity', 'create_geofence', 'ack_alert'
  resource_type TEXT,
  resource_id UUID,
  outcome TEXT,
  ip_address INET,
  user_agent TEXT
);
CREATE INDEX audit_log_ts ON audit_log (ts DESC);
CREATE INDEX audit_log_user_ts ON audit_log (user_id, ts DESC);
