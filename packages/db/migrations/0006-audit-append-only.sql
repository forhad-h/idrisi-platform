-- 0006-audit-append-only: Plan 16 (part 1) starts writing audit_log.
--
-- * `seq` fixes the chain order (timestamps can tie).
-- * `actor`, `role` and `details` record who did what as which role. There
--   is no users table until sign-in arrives, so `user_id` stays NULL.
-- * Rows are append-only: a trigger refuses UPDATE, DELETE and TRUNCATE for
--   every role (superusers included, unless they drop the trigger, which
--   the hash chain would then show). PUBLIC loses those privileges too.
--
-- The API hashes each row with bayt-al-hikma/audit: hash = sha256(prev_hash
-- + "\n" + canonical JSON of id, ts, actor, role, action, resource_type,
-- resource_id, outcome, details).

ALTER TABLE audit_log
  ADD COLUMN seq BIGINT GENERATED ALWAYS AS IDENTITY,
  ADD COLUMN actor TEXT,
  ADD COLUMN role TEXT,
  ADD COLUMN details JSONB;

ALTER TABLE audit_log ADD CONSTRAINT audit_log_seq_unique UNIQUE (seq);
ALTER TABLE audit_log ADD CONSTRAINT audit_log_hash_unique UNIQUE (hash);

CREATE FUNCTION audit_log_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only (% refused)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER audit_log_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();

CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();

REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM PUBLIC;

COMMENT ON COLUMN audit_log.seq IS 'chain order: each row''s prev_hash is the hash of the row before it by seq';
