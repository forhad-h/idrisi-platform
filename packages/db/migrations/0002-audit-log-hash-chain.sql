-- 0002-audit-log-hash-chain: the tamper-evidence columns on audit_log
-- (README.md §8). Plan 16 (Defense Polish) writes them: each row's hash
-- covers the previous row's hash plus its own content, so altering or
-- removing a row breaks the chain from that point on.
--
-- audit_log has no rows yet (nothing writes it before Plan 16), so `hash`
-- can be NOT NULL from the start.

ALTER TABLE audit_log
  ADD COLUMN prev_hash TEXT,
  ADD COLUMN hash TEXT NOT NULL;

COMMENT ON COLUMN audit_log.prev_hash IS
  'hash of the previous audit_log row; NULL only for the first row of the chain';
COMMENT ON COLUMN audit_log.hash IS
  'sha256 over prev_hash and this row''s content (written by the API, Plan 16)';
