-- Migration 0070 — an account's users are equals (ADR the-ideal-model-is-the-reference-target,
-- A1 and A2; ADR an-account-has-users-all-equals-and-without-user-is-derived; intents "Manage an
-- account as any of its users", "Give access to people, never to a group"; spec §2.2, §2.3, §7.1).
--
--   account_users   who is a user of each account: the people who held it at the move — its
--                   owner, the members of its owner group, whoever an active share reached,
--                   directly or through a group (groups unfolded into people, D5). A deactivated
--                   user keeps their rows: they count as no user until reactivated. An account
--                   with no active user is "without user", derived, never stored.
--   accounts        rebuilt without owner_kind, owner_user_id, owner_group_id and the status
--                   'unowned' (now 'active': whether a user is left is read from account_users).
--   shares          dropped: a share's people are users of the account.
--   account_validators   the group rows unfolded into their members (lot 4 replaces the table).
--
-- Foreign keys off (ADR migrations-rebuild-referenced-tables-with-foreign-keys-off): `accounts`
-- is referenced by account_resources, labels, label_rules, mission_accounts, requests and others,
-- and dropping it with foreign keys on would delete their rows.
-- migrate: foreign-keys-off

CREATE TABLE account_users (
  account_id  TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users (id),
  added_at    TEXT NOT NULL,
  PRIMARY KEY (account_id, user_id)
) STRICT; -- sqlite: STRICT

CREATE INDEX account_users_user ON account_users (user_id);

INSERT OR IGNORE INTO account_users (account_id, user_id, added_at)
  SELECT id, owner_user_id, created_at FROM accounts WHERE owner_kind = 'user';

INSERT OR IGNORE INTO account_users (account_id, user_id, added_at)
  SELECT a.id, gm.user_id, a.created_at
  FROM accounts a JOIN group_members gm ON gm.group_id = a.owner_group_id
  WHERE a.owner_kind = 'group';

INSERT OR IGNORE INTO account_users (account_id, user_id, added_at)
  SELECT account_id, target_user_id, created_at
  FROM shares WHERE status = 'active' AND target_kind = 'user';

INSERT OR IGNORE INTO account_users (account_id, user_id, added_at)
  SELECT s.account_id, gm.user_id, s.created_at
  FROM shares s JOIN group_members gm ON gm.group_id = s.target_group_id
  WHERE s.status = 'active' AND s.target_kind = 'group';

INSERT OR IGNORE INTO account_validators (account_id, principal_kind, user_id)
  SELECT v.account_id, 'user', gm.user_id
  FROM account_validators v JOIN group_members gm ON gm.group_id = v.group_id
  WHERE v.principal_kind = 'group';

DELETE FROM account_validators WHERE principal_kind = 'group';

DROP TABLE shares;

CREATE TABLE accounts_new (
  id                     TEXT    NOT NULL PRIMARY KEY,
  service                TEXT    NOT NULL,     -- plugin id; validated against the registry by the app
  display_name           TEXT    NOT NULL,
  status                 TEXT    NOT NULL CHECK (status IN ('active', 'expired', 'revoked')),
  credential_blob        BLOB,                 -- AEAD blob, associated data = account id
  key_version            INTEGER,
  credential_expires_at  TEXT,
  metadata_json          TEXT,                 -- opaque plugin metadata (team id, installation id…)
  created_at             TEXT    NOT NULL,
  updated_at             TEXT    NOT NULL,
  revoked_at             TEXT,
  service_grant          TEXT,
  settings_json          TEXT,
  CHECK (credential_blob IS NULL OR key_version IS NOT NULL)
) STRICT; -- sqlite: STRICT

INSERT INTO accounts_new (id, service, display_name, status, credential_blob, key_version,
    credential_expires_at, metadata_json, created_at, updated_at, revoked_at, service_grant,
    settings_json)
  SELECT id, service, display_name,
    CASE WHEN status = 'unowned' THEN 'active' ELSE status END,
    credential_blob, key_version, credential_expires_at, metadata_json, created_at, updated_at,
    revoked_at, service_grant, settings_json
  FROM accounts;

DROP TABLE accounts;
ALTER TABLE accounts_new RENAME TO accounts;

CREATE INDEX accounts_service ON accounts (service);

-- A Vaubaan account (host account) has one user, its person, and a person has one per service
-- that is not revoked: what the unique index on (service, owner_user_id) held before.
CREATE TRIGGER account_users_host_one_person
BEFORE INSERT ON account_users
WHEN EXISTS (
  SELECT 1 FROM accounts a
  WHERE a.id = NEW.account_id
    AND json_extract(a.metadata_json, '$.credential_kind') = 'host' -- sqlite: json_extract
) AND (
  EXISTS (SELECT 1 FROM account_users x WHERE x.account_id = NEW.account_id)
  OR EXISTS (
    SELECT 1 FROM account_users x
    JOIN accounts b ON b.id = x.account_id
    JOIN accounts a ON a.id = NEW.account_id
    WHERE x.user_id = NEW.user_id AND b.service = a.service AND b.status <> 'revoked'
      AND json_extract(b.metadata_json, '$.credential_kind') = 'host' -- sqlite: json_extract
  )
)
BEGIN
  SELECT RAISE(ABORT, 'a Vaubaan account has one user, its person, and a person has one'); -- sqlite: RAISE syntax
END;
