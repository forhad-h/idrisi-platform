-- 0004-geofences: the H3 covering of each geofence (Plan 11), for a fast
-- "which geofences could hold this point?" prefilter before the exact test.
--
-- h3_covering holds a conservative covering (bayt-al-hikma h3.polygonCovering:
-- cells whose centres are inside, every vertex's cell, plus one ring around
-- them) at h3_resolution, the finest resolution up to 7 that keeps the
-- covering under 10,000 cells. The API computes both on every write.
-- updated_at records the last edit.

ALTER TABLE geofences
  ADD COLUMN h3_covering BIGINT[] NOT NULL DEFAULT '{}',
  ADD COLUMN h3_resolution SMALLINT,
  ADD COLUMN updated_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX geofences_h3_covering_gin ON geofences USING GIN (h3_covering);
CREATE INDEX geofences_active ON geofences (active) WHERE active;

-- Only proper polygons: closed, at least 3 distinct corners, valid, non-empty.
ALTER TABLE geofences
  ADD CONSTRAINT geofences_geom_valid CHECK (ST_IsValid(geom) AND NOT ST_IsEmpty(geom));
