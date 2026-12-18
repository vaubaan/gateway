-- Migration 0075 — a mission lasts until it is revoked (intent "Keep a mission until it is
-- revoked"; spec §2.2; decision D3; ADR a-refused-call-raises-one-request-of-five-sorts).
--
--   1. A mission expired before the release — stored `expired`, or `active` with an end already
--      passed — becomes `revoked`, closed at its end: no migration widens an access (D3).
--   2. missions rebuilt without `expires_at`, its status `active` or `revoked` only. The
--      triggers of 0007 (`orphaned` never stored) go with the old table: the CHECK says it.
--      The trigger of 0039 that reads missions (`mission_versions_no_delete`) is dropped
--      before and written again after, word for word.
--
-- Foreign keys off (ADR migrations-rebuild-referenced-tables-with-foreign-keys-off): thirteen
-- tables reference missions.
-- migrate: foreign-keys-off

-- 1. Expired missions are revoked.
UPDATE missions
SET status = 'revoked',
    closed_at = COALESCE(closed_at, expires_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE status = 'expired'
   OR (status = 'active' AND expires_at IS NOT NULL
       AND expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- 2. No end, two statuses.
CREATE TABLE missions_new (
  id                     TEXT    NOT NULL PRIMARY KEY,
  name                   TEXT    NOT NULL,
  creator_user_id        TEXT    NOT NULL REFERENCES users (id),
  status                 TEXT    NOT NULL CHECK (status IN ('active', 'revoked')),
  period_anchor          TEXT    NOT NULL,
  period_seconds         INTEGER CHECK (period_seconds IS NULL OR period_seconds > 0),
  delegation_id          TEXT    REFERENCES delegations (id),
  created_at             TEXT    NOT NULL,
  updated_at             TEXT    NOT NULL,
  closed_at              TEXT,
  issued_by_mission_id   TEXT    REFERENCES missions (id),
  issued_via_client_name TEXT
) STRICT;

INSERT INTO missions_new (id, name, creator_user_id, status, period_anchor, period_seconds,
  delegation_id, created_at, updated_at, closed_at, issued_by_mission_id, issued_via_client_name)
SELECT id, name, creator_user_id, status, period_anchor, period_seconds, delegation_id,
  created_at, updated_at, closed_at, issued_by_mission_id, issued_via_client_name
FROM missions;

DROP TRIGGER mission_versions_no_delete;
DROP TABLE missions;
ALTER TABLE missions_new RENAME TO missions;

CREATE TRIGGER mission_versions_no_delete
BEFORE DELETE ON mission_versions
WHEN EXISTS (SELECT 1 FROM missions WHERE id = OLD.mission_id)
BEGIN
  SELECT RAISE(ABORT, 'a mission version is deleted only with its mission'); -- sqlite: RAISE syntax
END;

CREATE INDEX missions_creator ON missions (creator_user_id);
CREATE INDEX missions_issued_by ON missions (issued_by_mission_id);
