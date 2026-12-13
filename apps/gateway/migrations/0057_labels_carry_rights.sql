-- Migration 0057 — the tables of the labels model, empty (ADR
-- each-label-carries-its-rights-a-mission-picks-labels; risk model §4.7; intent
-- decide-once-what-an-agent-may-risk-on-my-account).
--
-- Nothing reads them yet: the engine keeps deciding on mission_holdings and mission_policy
-- until the switch. The `migrate-labels` command fills them from those tables, optimistically,
-- by hand on each gateway, as often as needed: each run rebuilds labels, rules, rights and
-- picks (handbook labels-migration).
--
--   labels                 the labels of an account, disjoint: the owner's, and two built in,
--                          `*account` (calls naming no resource of the account, creation;
--                          closed by default) and `*open` (the catalog's tools touching no
--                          data of the account), named outside the label grammar so that no
--                          owner's label meets them. "No label" has no row: a resource no
--                          rule places is in no label, and a rule may send it there.
--   label_rules            the account's ordered rules: the first that matches a resource puts
--                          it in its label (`label_id`, NULL: no label). One operator over the
--                          conditions; `future` says what becomes of a resource it matches
--                          later: `auto`, `never` (it stays in no label), `approval`.
--   label_rule_conditions  a condition: a field the plugin declares (`name` and `identifier`
--                          always) and one glob on it, which `negated` turns around.
--   label_rights           what a label allows: per action (a risk id, qualified where the
--                          service or the owner's qualifier says so), the gate, the quota
--                          and its period, the rate limit.
--   account_validators     who answers an account's requests; no row: any of its owners.
--   mission_labels         the labels a mission picks on each of its accounts (`*open` is
--                          held with any of them, never written).
--   mission_label_counters each mission's own counters against its labels' quotas.
--   mission_tokens         `expires_at`: a token may end on its own; NULL: it does not.
--   label_migration_runs   each run of the command that wrote the tables, with its summary.

CREATE TABLE labels (
  id          TEXT NOT NULL PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (name <> ''),
  builtin     TEXT CHECK (builtin IS NULL OR builtin IN ('account', 'open')),
  created_at  TEXT NOT NULL,
  CHECK ((builtin IS NULL) = (substr(name, 1, 1) <> '*')),
  UNIQUE (account_id, name)
) STRICT; -- sqlite: STRICT

CREATE UNIQUE INDEX labels_one_builtin_each ON labels (account_id, builtin)
  WHERE builtin IS NOT NULL;

CREATE TABLE label_rules (
  id          TEXT    NOT NULL PRIMARY KEY,
  account_id  TEXT    NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  position    INTEGER NOT NULL CHECK (position >= 1),
  label_id    TEXT    REFERENCES labels (id) ON DELETE CASCADE,
  operator    TEXT    NOT NULL CHECK (operator IN ('and', 'or')),
  future      TEXT    NOT NULL CHECK (future IN ('auto', 'never', 'approval')),
  created_at  TEXT    NOT NULL
) STRICT; -- sqlite: STRICT

CREATE INDEX label_rules_account ON label_rules (account_id, position);
CREATE INDEX label_rules_label ON label_rules (label_id) WHERE label_id IS NOT NULL;

CREATE TABLE label_rule_conditions (
  rule_id   TEXT    NOT NULL REFERENCES label_rules (id) ON DELETE CASCADE,
  position  INTEGER NOT NULL CHECK (position >= 1),
  field     TEXT    NOT NULL CHECK (field <> ''),
  glob      TEXT    NOT NULL CHECK (glob <> ''),
  negated   INTEGER NOT NULL DEFAULT 0 CHECK (negated IN (0, 1)),
  PRIMARY KEY (rule_id, position)
) STRICT; -- sqlite: STRICT

CREATE TABLE label_rights (
  label_id             TEXT    NOT NULL REFERENCES labels (id) ON DELETE CASCADE,
  risk_id              TEXT    NOT NULL CHECK (risk_id <> '' AND risk_id NOT LIKE '%*%'),
  gate                 TEXT    NOT NULL CHECK (gate IN ('auto', 'approval')),
  quota                INTEGER NOT NULL CHECK (quota >= 0),
  period_seconds       INTEGER NOT NULL CHECK (period_seconds > 0),
  rate_limit           INTEGER NOT NULL CHECK (rate_limit >= 0),
  rate_window_seconds  INTEGER NOT NULL CHECK (rate_window_seconds > 0),
  PRIMARY KEY (label_id, risk_id)
) STRICT; -- sqlite: STRICT

CREATE TABLE account_validators (
  account_id      TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  principal_kind  TEXT NOT NULL CHECK (principal_kind IN ('user', 'group')),
  user_id         TEXT REFERENCES users (id) ON DELETE CASCADE,
  group_id        TEXT REFERENCES groups (id) ON DELETE CASCADE,
  CHECK (
    (principal_kind = 'user' AND user_id IS NOT NULL AND group_id IS NULL) OR
    (principal_kind = 'group' AND group_id IS NOT NULL AND user_id IS NULL)
  )
) STRICT; -- sqlite: STRICT

CREATE UNIQUE INDEX account_validators_user ON account_validators (account_id, user_id)
  WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX account_validators_group ON account_validators (account_id, group_id)
  WHERE group_id IS NOT NULL;

CREATE TABLE mission_labels (
  mission_id  TEXT NOT NULL REFERENCES missions (id) ON DELETE CASCADE,
  account_id  TEXT NOT NULL,
  label_id    TEXT NOT NULL REFERENCES labels (id) ON DELETE CASCADE,
  PRIMARY KEY (mission_id, label_id),
  FOREIGN KEY (mission_id, account_id) REFERENCES mission_accounts (mission_id, account_id) ON DELETE CASCADE
) STRICT; -- sqlite: STRICT

CREATE INDEX mission_labels_label ON mission_labels (label_id);

-- No foreign key to the label on purpose, as mission_log_counters: a label removed leaves
-- its rows to the retention sweep.
CREATE TABLE mission_label_counters (
  mission_id    TEXT    NOT NULL REFERENCES missions (id) ON DELETE CASCADE,
  label_id      TEXT    NOT NULL,
  risk_id       TEXT    NOT NULL,
  period_start  TEXT    NOT NULL,
  consumed      INTEGER NOT NULL DEFAULT 0 CHECK (consumed >= 0),
  PRIMARY KEY (mission_id, label_id, risk_id, period_start)
) STRICT; -- sqlite: STRICT

ALTER TABLE mission_tokens ADD COLUMN expires_at TEXT;

CREATE TABLE label_migration_runs (
  id            TEXT NOT NULL PRIMARY KEY,
  ran_at        TEXT NOT NULL,
  summary_json  TEXT NOT NULL CHECK (json_valid(summary_json))
) STRICT; -- sqlite: STRICT
