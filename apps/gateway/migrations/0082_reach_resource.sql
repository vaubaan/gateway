-- Migration 0082 — a refused resource raises one "reach this resource" request, which tells the
-- agent nothing of the resource (spec §3.3 bis–§3.6; ADR
-- a-refused-resource-raises-one-reach-request-telling-nothing-of-it, amending
-- a-refused-call-raises-one-request-of-five-sorts; decision P852, option B).
--
--   requests rebuilt: the sort `reach-resource` joins, with `cited_type` and `cited_ref`, the
--   type and the ref the agent gave, and nothing the gateway found. Its `account_id` is the
--   account the agent named, or empty: the request belongs to the mission, and who answers it
--   does not follow from it. Every row is copied as it is: the open "sort this resource" and
--   "add this label" requests keep their sort until the release's one migration.
--
-- Foreign keys off (ADR migrations-rebuild-referenced-tables-with-foreign-keys-off): approvals
-- and request_lines reference requests.
-- migrate: foreign-keys-off

CREATE TABLE requests_new (
  id                  TEXT NOT NULL PRIMARY KEY,
  mission_id          TEXT NOT NULL REFERENCES missions (id) ON DELETE CASCADE,
  mission_log_id      TEXT REFERENCES mission_logs (id) ON DELETE SET NULL,
  account_id          TEXT REFERENCES accounts (id) ON DELETE SET NULL,
  sort                TEXT NOT NULL CHECK (sort IN (
                        'reach-resource', 'sort-resource', 'add-label', 'grant-action',
                        'reset-counter', 'approve-call')),
  state               TEXT NOT NULL CHECK (state IN ('open', 'granted', 'refused', 'expired')),
  risk_id             TEXT,                   -- the action; NULL for a sort about none
  risk_ids_json       TEXT,
  label_id            TEXT,                   -- add-label: the label asked for
  resource_id         TEXT,                   -- sort-resource, add-label: the resource cited
  cited_type          TEXT,                   -- reach-resource: the type the agent's call gave
  cited_ref           TEXT,                   -- reach-resource: the ref the agent gave
  tool                TEXT,                   -- the refused call
  fingerprint         TEXT,                   -- sha256 of its canonical arguments
  args_blob           BLOB,                   -- AEAD blob, associated data = request id; erased on decision/expiry
  key_version         INTEGER,
  reason              TEXT CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 1000),
  created_at          TEXT NOT NULL,
  expires_at          TEXT NOT NULL,
  decided_at          TEXT,
  decided_by_user_id  TEXT REFERENCES users (id),
  decision_json       TEXT,                   -- the answer (resolution, extension…)
  CHECK (sort <> 'approve-call' OR (tool IS NOT NULL AND fingerprint IS NOT NULL)),
  CHECK (sort NOT IN ('reset-counter', 'approve-call', 'grant-action') OR risk_id IS NOT NULL),
  CHECK (sort <> 'add-label' OR label_id IS NOT NULL),
  CHECK (sort <> 'sort-resource' OR resource_id IS NOT NULL),
  CHECK (sort <> 'reach-resource' OR (cited_type IS NOT NULL AND cited_ref IS NOT NULL
                                      AND label_id IS NULL AND resource_id IS NULL)),
  CHECK (sort = 'reach-resource' OR (cited_type IS NULL AND cited_ref IS NULL)),
  CHECK (args_blob IS NULL OR key_version IS NOT NULL),
  CHECK (state <> 'open' OR decided_at IS NULL)
) STRICT;

INSERT INTO requests_new (id, mission_id, mission_log_id, account_id, sort, state, risk_id,
  risk_ids_json, label_id, resource_id, tool, fingerprint, args_blob, key_version, reason,
  created_at, expires_at, decided_at, decided_by_user_id, decision_json)
SELECT id, mission_id, mission_log_id, account_id, sort, state, risk_id, risk_ids_json, label_id,
  resource_id, tool, fingerprint, args_blob, key_version, reason, created_at, expires_at,
  decided_at, decided_by_user_id, decision_json
FROM requests;

DROP TABLE requests;
ALTER TABLE requests_new RENAME TO requests;

CREATE INDEX requests_mission_state ON requests (mission_id, state);
CREATE INDEX requests_open_by_account ON requests (account_id, state);
CREATE INDEX requests_open_expiry ON requests (expires_at) WHERE state = 'open';
