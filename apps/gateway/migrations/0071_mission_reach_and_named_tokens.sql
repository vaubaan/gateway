-- Migration 0071 — a mission is reached through its accounts; a token is a name (ADR
-- a-mission-is-reached-through-its-accounts-and-a-token-is-a-name; intents "Reach a mission
-- through its accounts", "Name a token and keep it with its mission"; spec §2.2, §2.3, P761).
--
--   1. The missions nobody reaches (no active user is an active user of every account the
--      mission holds) have their active tokens revoked; the missions stay. A mission holding no
--      account is left alone: its creator still reaches it.
--   2. mission_tokens rebuilt without kind and holder_user_id: every token has a name. A
--      member's key becomes the named token "key of <email>" and keeps working (P761); on a
--      collision with another active name of the mission it takes " (2)", " (3)"… Its maker
--      stays `created_by`, information only.
--   3. approvals, permission_refusals and permission_requests: a holder `named:<name>` becomes
--      `<name>`; a holder `member:<user>` becomes the name that user's token on that mission
--      took (their active one, else their latest).
--   4. mission_members dropped: who reaches a mission is read from its accounts, never stored.
--   5. The events of one token are read by its name alone (`token_kind` is history, NULL from
--      now on): the index follows.
--
-- Foreign keys off (ADR migrations-rebuild-referenced-tables-with-foreign-keys-off):
-- `mission_tokens` is referenced by permission_refusals and permission_requests, which keep the
-- token ids.
-- migrate: foreign-keys-off

-- 1. Missions nobody reaches: their active tokens are revoked (P761).
UPDATE mission_tokens SET status = 'revoked', retired_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE status = 'active'
  AND mission_id IN (
    SELECT m.id FROM missions m
    WHERE EXISTS (SELECT 1 FROM mission_accounts ma WHERE ma.mission_id = m.id)
      AND NOT EXISTS (
        SELECT 1 FROM users u
        WHERE u.status = 'active'
          AND NOT EXISTS (
            SELECT 1 FROM mission_accounts ma
            WHERE ma.mission_id = m.id
              AND NOT EXISTS (
                SELECT 1 FROM account_users au
                WHERE au.account_id = ma.account_id AND au.user_id = u.id))));

-- 2. Tokens are names.
CREATE TABLE mission_tokens_new (
  id              TEXT NOT NULL PRIMARY KEY,
  mission_id      TEXT NOT NULL REFERENCES missions (id) ON DELETE CASCADE,
  prefix          TEXT NOT NULL UNIQUE,       -- public lookup key, safe to log
  hash            TEXT NOT NULL,              -- hash of the secret part; the secret is stored nowhere
  hash_alg        TEXT NOT NULL,              -- e.g. 'argon2id'
  status          TEXT NOT NULL CHECK (status IN ('active', 'rotated', 'revoked')),
  name            TEXT NOT NULL CHECK (name <> ''), -- unique among the active tokens of a mission
  created_by      TEXT NOT NULL REFERENCES users (id), -- who made it: information, never a right
  created_at      TEXT NOT NULL,
  retired_at      TEXT,
  last_used_at    TEXT,                       -- last call the door authenticated, to the minute
  expires_at      TEXT                        -- NULL: never expires
) STRICT; -- sqlite: STRICT

-- The name each token takes: a named token keeps its own; a member's is "key of <email>" (its
-- user id when the user row is gone). Among the active tokens of a mission sharing one name,
-- the named token keeps it, then the oldest; each next one takes " (2)", " (3)"…
INSERT INTO mission_tokens_new (id, mission_id, prefix, hash, hash_alg, status, name, created_by,
    created_at, retired_at, last_used_at, expires_at)
WITH based AS (
  SELECT t.*,
         CASE WHEN t.kind = 'named' THEN t.name
              ELSE 'key of ' || COALESCE(u.email, t.holder_user_id) END AS base
  FROM mission_tokens t LEFT JOIN users u ON u.id = t.holder_user_id
),
ranked AS (
  SELECT b.*,
         CASE WHEN b.status = 'active' THEN
           ROW_NUMBER() OVER (
             PARTITION BY b.mission_id, b.base, b.status = 'active'
             ORDER BY b.kind = 'named' DESC, b.created_at, b.id)
         ELSE 1 END AS rank
  FROM based b
)
SELECT id, mission_id, prefix, hash, hash_alg, status,
       CASE WHEN rank = 1 THEN base ELSE base || ' (' || rank || ')' END,
       created_by, created_at, retired_at, last_used_at, expires_at
FROM ranked;

-- 3. Holder keys are token names. A member's key follows the name its token took on that
-- mission: their active token's, else their latest's.
CREATE TEMP TABLE member_holder_names AS
SELECT t.mission_id, 'member:' || t.holder_user_id AS holder,
       (SELECT n.name FROM mission_tokens o JOIN mission_tokens_new n ON n.id = o.id
        WHERE o.mission_id = t.mission_id AND o.kind = 'member'
          AND o.holder_user_id = t.holder_user_id
        ORDER BY o.status = 'active' DESC, o.created_at DESC, o.id DESC LIMIT 1) AS name
FROM mission_tokens t WHERE t.kind = 'member'
GROUP BY t.mission_id, t.holder_user_id;

UPDATE approvals SET holder = substr(holder, 7) WHERE holder LIKE 'named:%';
UPDATE approvals SET holder = (
    SELECT h.name FROM member_holder_names h
    WHERE h.mission_id = approvals.mission_id AND h.holder = approvals.holder)
WHERE holder LIKE 'member:%'
  AND EXISTS (SELECT 1 FROM member_holder_names h
              WHERE h.mission_id = approvals.mission_id AND h.holder = approvals.holder);

UPDATE permission_refusals SET holder = substr(holder, 7) WHERE holder LIKE 'named:%';
UPDATE permission_refusals SET holder = (
    SELECT h.name FROM member_holder_names h
    WHERE h.mission_id = permission_refusals.mission_id AND h.holder = permission_refusals.holder)
WHERE holder LIKE 'member:%'
  AND EXISTS (SELECT 1 FROM member_holder_names h
              WHERE h.mission_id = permission_refusals.mission_id
                AND h.holder = permission_refusals.holder);

UPDATE permission_requests SET holder = substr(holder, 7) WHERE holder LIKE 'named:%';
UPDATE permission_requests SET holder = (
    SELECT h.name FROM member_holder_names h JOIN requests r ON r.mission_id = h.mission_id
    WHERE r.id = permission_requests.request_id AND h.holder = permission_requests.holder)
WHERE holder LIKE 'member:%'
  AND EXISTS (SELECT 1 FROM member_holder_names h JOIN requests r ON r.mission_id = h.mission_id
              WHERE r.id = permission_requests.request_id
                AND h.holder = permission_requests.holder);

DROP TABLE member_holder_names;

DROP TABLE mission_tokens;
ALTER TABLE mission_tokens_new RENAME TO mission_tokens;
-- A name identifies one active token of a mission; rotation keeps it.
CREATE UNIQUE INDEX mission_tokens_one_active_per_name
  ON mission_tokens (mission_id, name) WHERE status = 'active';
CREATE INDEX mission_tokens_mission ON mission_tokens (mission_id, created_at);

-- 4. Who reaches a mission is read from its accounts.
DROP INDEX mission_members_user;
DROP TABLE mission_members;

-- The timeline of one token reads by its name alone: `token_kind` is history (NULL from now on).
DROP INDEX events_mission_log_holder_ts;
CREATE INDEX events_mission_log_token_holder_ts ON events (mission_log_id, token_holder, ts, id);
