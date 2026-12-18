-- Migration 0077 — a refused call raises one request, of one of five sorts (spec §3.3 bis–§3.6;
-- ADR a-refused-call-raises-one-request-of-five-sorts; intent "Ask for more with one request").
--
--   1. requests rebuilt: `sort` replaces `kind`, `service` goes, `resource_id` (the subject of
--      "sort this resource") and `reason` (the agent's reason, 1–1000 characters) join;
--      `risk_id` is empty for a sort about no action ("add this label", "sort this resource").
--
--        kind claim                          → reset-counter
--        kind approval                       → approve-call
--        kind permission with a label        → add-label, its reason copied, its state kept
--        kind permission with a service      → deleted (no request names a service)
--        kind permission, the others         → grant-action, the reason copied; an open one
--                                              closes `expired`, its arguments erased (the
--                                              one-call yes is gone: nothing would answer it)
--
--   2. the mission log's `request` events say `request_sort`, mapped as above (an event of a
--      request for an account reads `grant-action`, its request gone).
--   3. permission_refusals, permission_refusal_lines and permission_requests are dropped: a
--      refusal no longer keeps a reference for a later ask, the reason lives on the request.
--   4. approvals rebuilt without `holder`: a one-call yes bound to a token name not used yet
--      expires now rather than serving any token (no migration widens an access).
--
-- Foreign keys off (ADR migrations-rebuild-referenced-tables-with-foreign-keys-off): approvals
-- reference requests.
-- migrate: foreign-keys-off

-- 1. One request, five sorts.
CREATE TABLE requests_new (
  id                  TEXT NOT NULL PRIMARY KEY,
  mission_id          TEXT NOT NULL REFERENCES missions (id) ON DELETE CASCADE,
  mission_log_id      TEXT REFERENCES mission_logs (id) ON DELETE SET NULL,
  account_id          TEXT REFERENCES accounts (id) ON DELETE SET NULL,
  sort                TEXT NOT NULL CHECK (sort IN (
                        'sort-resource', 'add-label', 'grant-action', 'reset-counter',
                        'approve-call')),
  state               TEXT NOT NULL CHECK (state IN ('open', 'granted', 'refused', 'expired')),
  risk_id             TEXT,                   -- the action; NULL for a sort about none
  risk_ids_json       TEXT,
  label_id            TEXT,                   -- add-label: the label asked for
  resource_id         TEXT,                   -- sort-resource, add-label: the resource cited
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
  CHECK (args_blob IS NULL OR key_version IS NOT NULL),
  CHECK (state <> 'open' OR decided_at IS NULL)
) STRICT;

INSERT INTO requests_new (id, mission_id, mission_log_id, account_id, sort, state, risk_id,
  risk_ids_json, label_id, resource_id, tool, fingerprint, args_blob, key_version, reason,
  created_at, expires_at, decided_at, decided_by_user_id, decision_json)
SELECT r.id, r.mission_id, r.mission_log_id, r.account_id,
  CASE
    WHEN r.kind = 'claim' THEN 'reset-counter'
    WHEN r.kind = 'approval' THEN 'approve-call'
    WHEN r.label_id IS NOT NULL THEN 'add-label'
    ELSE 'grant-action'
  END,
  CASE WHEN r.kind = 'permission' AND r.label_id IS NULL AND r.state = 'open'
    THEN 'expired' ELSE r.state END,
  CASE WHEN r.kind = 'permission' AND r.label_id IS NOT NULL THEN NULL ELSE r.risk_id END,
  r.risk_ids_json, r.label_id, NULL, r.tool, r.fingerprint,
  CASE WHEN r.kind = 'permission' AND r.label_id IS NULL AND r.state = 'open'
    THEN NULL ELSE r.args_blob END,
  CASE WHEN r.kind = 'permission' AND r.label_id IS NULL AND r.state = 'open'
    THEN NULL ELSE r.key_version END,
  (SELECT p.reason FROM permission_requests p WHERE p.request_id = r.id),
  r.created_at, r.expires_at, r.decided_at, r.decided_by_user_id, r.decision_json
FROM requests r
WHERE NOT (r.kind = 'permission' AND r.label_id IS NULL AND r.service IS NOT NULL);

DELETE FROM request_lines WHERE request_id NOT IN (SELECT id FROM requests_new);
DELETE FROM approvals WHERE request_id NOT IN (SELECT id FROM requests_new);

DROP TABLE permission_requests;
DROP TABLE permission_refusal_lines;
DROP TABLE permission_refusals;
DROP TABLE requests;
ALTER TABLE requests_new RENAME TO requests;

CREATE INDEX requests_mission_state ON requests (mission_id, state);
CREATE INDEX requests_open_by_account ON requests (account_id, state);
CREATE INDEX requests_open_expiry ON requests (expires_at) WHERE state = 'open';

-- 2. The mission log's request events name the sort.
UPDATE events SET details_json = json_remove(
    json_set(details_json, '$.request_sort',
      CASE json_extract(details_json, '$.request_kind')
        WHEN 'claim' THEN 'reset-counter'
        WHEN 'approval' THEN 'approve-call'
        WHEN 'label' THEN 'add-label'
        WHEN 'permission' THEN CASE WHEN EXISTS (
            SELECT 1 FROM requests q
            WHERE q.id = json_extract(events.details_json, '$.request_id') AND q.sort = 'add-label')
          THEN 'add-label' ELSE 'grant-action' END
        ELSE 'grant-action'
      END),
    '$.request_kind')
WHERE kind = 'request' AND json_valid(details_json)
  AND json_type(details_json, '$.request_kind') IS NOT NULL;

-- 4. Approvals bound to the call alone.
UPDATE approvals SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE holder IS NOT NULL AND consumed_at IS NULL
  AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now');

CREATE TABLE approvals_new (
  id            TEXT NOT NULL PRIMARY KEY,
  mission_id    TEXT NOT NULL REFERENCES missions (id) ON DELETE CASCADE,
  request_id    TEXT NOT NULL UNIQUE REFERENCES requests (id),
  risk_id       TEXT NOT NULL,
  risk_ids_json TEXT,
  tool          TEXT NOT NULL DEFAULT '',
  fingerprint   TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  expires_at    TEXT NOT NULL,
  consumed_at   TEXT
) STRICT;

INSERT INTO approvals_new (id, mission_id, request_id, risk_id, risk_ids_json, tool, fingerprint,
  created_at, expires_at, consumed_at)
SELECT id, mission_id, request_id, risk_id, risk_ids_json, tool, fingerprint, created_at,
  expires_at, consumed_at
FROM approvals;

DROP TABLE approvals;
ALTER TABLE approvals_new RENAME TO approvals;

CREATE INDEX approvals_lookup ON approvals (mission_id, tool, fingerprint) WHERE consumed_at IS NULL;
