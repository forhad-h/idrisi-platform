-- 0005-rules: alert rules and who is inside their geofences (Plan 12).
--
-- A rule watches one geofence: when an entity (optionally only of one
-- entity_type) enters it, the worker's alert evaluator writes an `alerts`
-- row and notifies on the rule's channels. `rule_presence` remembers which
-- entities are inside each rule's geofence, so staying inside alerts once
-- and leaving then coming back alerts again.

CREATE TABLE rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  geofence_id UUID NOT NULL REFERENCES geofences(id) ON DELETE CASCADE,
  -- NULL: every entity type.
  entity_type TEXT,
  trigger TEXT NOT NULL DEFAULT 'enter' CHECK (trigger IN ('enter')),
  severity TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('info', 'warning', 'critical')),
  -- Notification adapters: 'log', 'webhook'.
  channels TEXT[] NOT NULL DEFAULT '{log}',
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX rules_geofence ON rules (geofence_id);

CREATE TABLE rule_presence (
  rule_id UUID NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
  entity_id UUID NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  entered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (rule_id, entity_id)
);

-- alerts.rule_id (README §8) now points at rules; a deleted rule keeps its
-- alerts as history. A deleted geofence keeps them too.
ALTER TABLE alerts
  ADD CONSTRAINT alerts_rule_fk FOREIGN KEY (rule_id) REFERENCES rules(id) ON DELETE SET NULL;
ALTER TABLE alerts DROP CONSTRAINT alerts_geofence_id_fkey;
ALTER TABLE alerts
  ADD CONSTRAINT alerts_geofence_id_fkey FOREIGN KEY (geofence_id) REFERENCES geofences(id) ON DELETE SET NULL;
