-- Migration 0048 — labels, rules and what a mission holds replace environments, resource
-- sets and the default environment (ADR
-- a-plugin-declares-levels-labels-and-rule-names-on-its-paths; risk model §4.4, §4.7, §6;
-- spec §7.1, the upgrade that brings labels; intent scope-a-mission-with-my-own-labels,
-- "Keep my missions working through the change").
--
--   account_labels       the labels of an account: a service label (a word the service has,
--                        declared by its plugin) or a user label (the owner's own word),
--                        at a level of the plugin's paths; a user label is given to every
--                        item matching `pattern` (a glob on the item's identifier or name)
--                        and/or by hand. A name is unique per account. A service label
--                        keeps the service's `word` when it differs from its name, and
--                        where it is read (`read_from`: the call's path, or discovery).
--   account_label_items  the items a label is given to by hand (a user label), or by the
--                        plugin's discovery (a service label read at discovery).
--   account_rules        "Never in the same mission": the labels of `account_rule_labels`
--   account_rule_labels  a mission never holds two of. The editor writes two; the upgrade
--                        writes one rule per account over all its environments.
--   mission_holdings     what a mission holds on one of its accounts (was
--                        `mission_resource_sets`, same ids): a label held now and later
--                        (`label_id`), or none, and the items named one by one
--                        (`mission_resources.holding_id`); each with its macro-actions'
--                        trust levels, its policy lines and its own budget counters.
--   holding_id           replaces `resource_set_id` in every table, `audit_holdings`
--                        replaces `audit_resource_sets`, and the stored JSON (events,
--                        audit, mission versions) says `holding` where it said `resource_set`.
--
-- The defaults (the CHANGELOG of the release lists them):
--
--   service labels  Vercel's prod, preview and development (read on the path, level `env`),
--                   a Supabase preview branch's `preview` (given by discovery, level
--                   `project`), Stripe's test and live (level `mode`): a row per account of
--                   those services; the discovery labels keep the items that carried them.
--   user labels     every other environment an item carried as its own, or a running set
--                   with future on was scoped by, becomes a user label of the same name at
--                   the plugin's first user-label level, given by hand to the items that
--                   carried it.
--   default         the account's default environment goes: an item without an
--                   environment of its own gets no label.
--   rules           an account with two environments or more gains one rule keeping them
--                   apart.
--   holdings        a set with future on in an environment holds that label, now and later,
--                   with its trust levels; it keeps by name only the items it created. Any
--                   other set keeps its items by name ("future" rows read as edits).
--   risks           a line qualified by a word that is not a service label qualifying a
--                   risk (`fly[staging].deploy`) becomes the unqualified risk on the same
--                   holding, same gate and limits; two lines that fall together keep the
--                   strictest (approval, the lowest quota and rate, the longest window). Only Vercel's and
--                   Stripe's words keep qualifying: Supabase's entries list words that are
--                   no service label, so its `preview` qualifier goes too. Counters and
--                   request lines follow; the audit keeps the ids called then.
--
-- Tables are rebuilt as in 0029: children copied and dropped first, foreign-key
-- enforcement stays on. Portable SQL but the JSON functions, TEMP tables, `STRICT`,
-- `DROP COLUMN` (SQLite ≥ 3.35) and `RAISE` (sqlite).

-- ── The words that stay the service's ───────────────────────────────────────────────

CREATE TEMP TABLE service_words (
  service    TEXT NOT NULL,
  name       TEXT NOT NULL,
  word       TEXT,
  level      TEXT NOT NULL,
  on_path    INTEGER NOT NULL,
  qualifies  INTEGER NOT NULL
);
INSERT INTO service_words (service, name, word, level, on_path, qualifies) VALUES
  ('vercel', 'prod', 'production', 'env', 1, 1),
  ('vercel', 'preview', NULL, 'env', 1, 1),
  ('vercel', 'development', NULL, 'env', 1, 1),
  ('supabase', 'preview', 'preview branch', 'project', 0, 0),
  ('stripe', 'test', NULL, 'mode', 0, 1),
  ('stripe', 'live', NULL, 'mode', 0, 1);

-- The first level of each shipped plugin's `userLabels` at this release (`paths.ts`).
CREATE TEMP TABLE user_label_levels (service TEXT NOT NULL PRIMARY KEY, level TEXT NOT NULL);
INSERT INTO user_label_levels (service, level) VALUES
  ('asana', 'project'), ('axonaut', 'account'), ('brevo', 'domain'), ('caldav', 'calendar'),
  ('cloudflare-dns', 'zone'), ('context7', 'index'), ('fly', 'app'),
  ('github-projects', 'project'), ('github', 'repo'), ('gmail', 'mailbox'),
  ('google-calendar', 'calendar'), ('google-drive', 'drive'), ('meta-ads', 'account'),
  ('miro', 'board'), ('mux', 'environment'), ('notion', 'space'), ('onedrive', 'drive'),
  ('outlook', 'mailbox'), ('posthog', 'project'), ('railway', 'project'),
  ('resend', 'domain'), ('ssh', 'host'), ('stripe', 'mode'), ('supabase', 'project'),
  ('upstash-redis', 'database'), ('vaubaan', 'account'), ('vercel', 'project');

-- ── Labels and rules ─────────────────────────────────────────────────────────────────

CREATE TABLE account_labels (
  id          TEXT NOT NULL PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  level       TEXT NOT NULL CHECK (level <> ''),
  name        TEXT NOT NULL CHECK (name <> ''),
  kind        TEXT NOT NULL CHECK (kind IN ('service', 'user')),
  word        TEXT CHECK (word IS NULL OR word <> ''),
  read_from   TEXT CHECK (read_from IS NULL OR read_from IN ('path', 'discovery')),
  pattern     TEXT CHECK (pattern IS NULL OR pattern <> ''),
  pattern_on  TEXT CHECK (pattern_on IS NULL OR pattern_on IN ('identifier', 'name')),
  created_at  TEXT NOT NULL,
  CHECK ((pattern IS NULL) = (pattern_on IS NULL)),
  CHECK ((kind = 'service') = (read_from IS NOT NULL)),
  CHECK (kind = 'service' OR word IS NULL),
  CHECK (kind = 'user' OR pattern IS NULL),
  UNIQUE (account_id, name)
) STRICT; -- sqlite: STRICT

CREATE TABLE account_label_items (
  label_id     TEXT NOT NULL REFERENCES account_labels (id) ON DELETE CASCADE,
  resource_id  TEXT NOT NULL REFERENCES account_resources (id) ON DELETE CASCADE,
  PRIMARY KEY (label_id, resource_id)
) STRICT; -- sqlite: STRICT

CREATE INDEX account_label_items_resource ON account_label_items (resource_id);

CREATE TABLE account_rules (
  id          TEXT NOT NULL PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL
) STRICT; -- sqlite: STRICT

CREATE INDEX account_rules_account ON account_rules (account_id);

CREATE TABLE account_rule_labels (
  rule_id   TEXT NOT NULL REFERENCES account_rules (id) ON DELETE CASCADE,
  label_id  TEXT NOT NULL REFERENCES account_labels (id) ON DELETE CASCADE,
  PRIMARY KEY (rule_id, label_id)
) STRICT; -- sqlite: STRICT

CREATE INDEX account_rule_labels_label ON account_rule_labels (label_id);

-- Service labels: every account of those services has them, items or not.
INSERT INTO account_labels (id, account_id, level, name, kind, word, read_from, created_at)
  SELECT 'label:' || a.id || ':' || w.name, a.id, w.level, w.name, 'service', w.word,
         CASE WHEN w.on_path = 1 THEN 'path' ELSE 'discovery' END, a.created_at
  FROM accounts a JOIN service_words w ON w.service = a.service;

-- The environments of each account: the own labels of its items, and the environment of a
-- set with future on (which may be the default alone).
CREATE TEMP TABLE account_envs AS
  SELECT DISTINCT account_id, env FROM (
    SELECT account_id, env FROM account_resources WHERE env IS NOT NULL
    UNION
    SELECT account_id, env FROM mission_resource_sets WHERE future = 1 AND env IS NOT NULL
  );

INSERT INTO account_labels (id, account_id, level, name, kind, created_at)
  SELECT 'label:' || a.id || ':' || e.env, a.id, COALESCE(l.level, 'item'), e.env, 'user',
         a.created_at
  FROM account_envs e
    JOIN accounts a ON a.id = e.account_id
    LEFT JOIN user_label_levels l ON l.service = a.service
  WHERE NOT EXISTS (
    SELECT 1 FROM service_words w WHERE w.service = a.service AND w.name = e.env
  );

-- Items keep the label they carried, unless the service reads it on the path.
INSERT INTO account_label_items (label_id, resource_id)
  SELECT 'label:' || r.account_id || ':' || r.env, r.id
  FROM account_resources r
    JOIN accounts a ON a.id = r.account_id
  WHERE r.env IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM service_words w WHERE w.service = a.service AND w.name = r.env AND w.on_path = 1
    );

INSERT INTO account_rules (id, account_id, created_at)
  SELECT 'rule:' || a.id, a.id, a.created_at
  FROM accounts a
  WHERE (SELECT COUNT(*) FROM account_envs e WHERE e.account_id = a.id) >= 2;

INSERT INTO account_rule_labels (rule_id, label_id)
  SELECT 'rule:' || e.account_id, 'label:' || e.account_id || ':' || e.env
  FROM account_envs e
  WHERE EXISTS (SELECT 1 FROM account_rules r WHERE r.id = 'rule:' || e.account_id);

-- ── Risk ids: qualifiers that are no service label go ───────────────────────────────

CREATE TEMP TABLE risk_rewrites AS
  WITH ids (risk_id) AS (
    SELECT risk_id FROM mission_policy
    UNION SELECT risk_id FROM mission_log_counters
    UNION SELECT risk_id FROM request_lines
    UNION SELECT json_extract(pl.value, '$.risk_id')
      FROM mission_versions v, json_each(v.config_json, '$.policy') pl
  ),
  parts AS (
    SELECT risk_id, instr(risk_id, '[') AS b, instr(risk_id, ']') AS k
    FROM ids WHERE instr(risk_id, '[') > 0 AND instr(risk_id, ']') > instr(risk_id, '[')
  )
  SELECT risk_id AS old_id, substr(risk_id, 1, b - 1) || substr(risk_id, k + 1) AS new_id
  FROM parts p
  WHERE NOT EXISTS (
    SELECT 1 FROM service_words w
    WHERE w.qualifies = 1
      AND w.service = substr(p.risk_id, 1, p.b - 1)
      AND w.name = substr(p.risk_id, p.b + 1, p.k - p.b - 1)
  );

-- ── What a mission holds ─────────────────────────────────────────────────────────────

CREATE TEMP TABLE saved_sets AS SELECT * FROM mission_resource_sets;
CREATE TEMP TABLE saved_mission_resources AS SELECT * FROM mission_resources;
CREATE TEMP TABLE saved_mission_policy AS SELECT * FROM mission_policy;
CREATE TEMP TABLE saved_trust_marks AS SELECT * FROM mission_trust_marks;
CREATE TEMP TABLE saved_counters AS SELECT * FROM mission_log_counters;
CREATE TEMP TABLE saved_request_lines AS SELECT * FROM request_lines;
DROP TABLE mission_resources;
DROP TABLE mission_policy;
DROP TABLE mission_trust_marks;
DROP TABLE mission_log_counters;
DROP TABLE request_lines;
DROP TABLE mission_resource_sets;

CREATE TABLE mission_holdings (
  id                 TEXT    NOT NULL PRIMARY KEY,
  mission_id         TEXT    NOT NULL REFERENCES missions (id) ON DELETE CASCADE,
  account_id         TEXT    NOT NULL,
  position           INTEGER NOT NULL CHECK (position >= 1),
  label_id           TEXT    REFERENCES account_labels (id),
  trust_levels_json  TEXT,
  FOREIGN KEY (mission_id, account_id) REFERENCES mission_accounts (mission_id, account_id) ON DELETE CASCADE
) STRICT; -- sqlite: STRICT

CREATE INDEX mission_holdings_account ON mission_holdings (mission_id, account_id, position);
CREATE INDEX mission_holdings_label ON mission_holdings (label_id) WHERE label_id IS NOT NULL;

CREATE TABLE mission_resources (
  mission_id   TEXT NOT NULL REFERENCES missions (id) ON DELETE CASCADE,
  account_id   TEXT NOT NULL,
  resource_id  TEXT NOT NULL REFERENCES account_resources (id) ON DELETE CASCADE,
  holding_id   TEXT NOT NULL REFERENCES mission_holdings (id) ON DELETE CASCADE,
  source       TEXT NOT NULL DEFAULT 'issuance' CHECK (source IN ('issuance', 'created', 'edit')),
  PRIMARY KEY (mission_id, resource_id),
  FOREIGN KEY (mission_id, account_id) REFERENCES mission_accounts (mission_id, account_id) ON DELETE CASCADE
) STRICT; -- sqlite: STRICT

CREATE INDEX mission_resources_holding ON mission_resources (holding_id);

CREATE TABLE mission_policy (
  mission_id           TEXT    NOT NULL REFERENCES missions (id) ON DELETE CASCADE,
  holding_id           TEXT    NOT NULL REFERENCES mission_holdings (id) ON DELETE CASCADE,
  risk_id              TEXT    NOT NULL CHECK (risk_id <> '' AND risk_id NOT LIKE '%*%'),
  quota                INTEGER NOT NULL CHECK (quota >= 0),
  rate_limit           INTEGER NOT NULL CHECK (rate_limit >= 0),
  rate_window_seconds  INTEGER NOT NULL CHECK (rate_window_seconds > 0),
  gate                 TEXT    NOT NULL CHECK (gate IN ('auto', 'approval')),
  PRIMARY KEY (holding_id, risk_id)
) STRICT; -- sqlite: STRICT

CREATE INDEX mission_policy_mission ON mission_policy (mission_id);

CREATE TABLE mission_trust_marks (
  mission_id        TEXT NOT NULL REFERENCES missions (id) ON DELETE CASCADE,
  holding_id        TEXT NOT NULL REFERENCES mission_holdings (id) ON DELETE CASCADE,
  macro_action_id   TEXT NOT NULL CHECK (macro_action_id <> ''),
  level_changed_at  TEXT,
  snoozed_at        TEXT,
  PRIMARY KEY (holding_id, macro_action_id)
) STRICT; -- sqlite: STRICT

CREATE INDEX mission_trust_marks_mission ON mission_trust_marks (mission_id);

-- Durable quota counters, per holding: a holding removed by an edit leaves its rows to the
-- retention sweep (no foreign key to the holding on purpose).
CREATE TABLE mission_log_counters (
  mission_log_id  TEXT    NOT NULL REFERENCES mission_logs (id) ON DELETE CASCADE,
  holding_id      TEXT    NOT NULL,
  risk_id         TEXT    NOT NULL,
  period_start    TEXT    NOT NULL,
  consumed        INTEGER NOT NULL DEFAULT 0 CHECK (consumed >= 0),
  PRIMARY KEY (mission_log_id, holding_id, risk_id, period_start)
) STRICT; -- sqlite: STRICT

-- The (holding, risk) lines a request is about. No foreign key, as in 0029.
CREATE TABLE request_lines (
  request_id  TEXT NOT NULL,
  holding_id  TEXT NOT NULL,
  risk_id     TEXT NOT NULL,
  PRIMARY KEY (request_id, holding_id, risk_id)
) STRICT; -- sqlite: STRICT

CREATE INDEX request_lines_holding ON request_lines (holding_id, risk_id);

INSERT INTO mission_holdings (id, mission_id, account_id, position, label_id, trust_levels_json)
  SELECT s.id, s.mission_id, s.account_id, s.position,
         CASE WHEN s.future = 1 AND s.env IS NOT NULL THEN 'label:' || s.account_id || ':' || s.env END,
         s.trust_levels_json
  FROM saved_sets s;

INSERT INTO mission_resources (mission_id, account_id, resource_id, holding_id, source)
  SELECT r.mission_id, r.account_id, r.resource_id, r.resource_set_id,
         CASE WHEN r.source = 'future' THEN 'edit' ELSE r.source END
  FROM saved_mission_resources r
    JOIN mission_holdings h ON h.id = r.resource_set_id
  WHERE h.label_id IS NULL OR r.source = 'created';

INSERT INTO mission_policy (mission_id, holding_id, risk_id, quota, rate_limit, rate_window_seconds, gate)
  SELECT p.mission_id, p.resource_set_id, COALESCE(w.new_id, p.risk_id),
         MIN(p.quota), MIN(p.rate_limit), MAX(p.rate_window_seconds), MIN(p.gate)
  FROM saved_mission_policy p LEFT JOIN risk_rewrites w ON w.old_id = p.risk_id
  GROUP BY p.mission_id, p.resource_set_id, COALESCE(w.new_id, p.risk_id);

INSERT INTO mission_trust_marks (mission_id, holding_id, macro_action_id, level_changed_at, snoozed_at)
  SELECT mission_id, resource_set_id, macro_action_id, level_changed_at, snoozed_at
  FROM saved_trust_marks;

INSERT INTO mission_log_counters (mission_log_id, holding_id, risk_id, period_start, consumed)
  SELECT c.mission_log_id, c.resource_set_id, COALESCE(w.new_id, c.risk_id), c.period_start,
         SUM(c.consumed)
  FROM saved_counters c LEFT JOIN risk_rewrites w ON w.old_id = c.risk_id
  GROUP BY c.mission_log_id, c.resource_set_id, COALESCE(w.new_id, c.risk_id), c.period_start;

INSERT OR IGNORE INTO request_lines (request_id, holding_id, risk_id)
  SELECT l.request_id, l.resource_set_id, COALESCE(w.new_id, l.risk_id)
  FROM saved_request_lines l LEFT JOIN risk_rewrites w ON w.old_id = l.risk_id;

-- ── The other tables that named a set ────────────────────────────────────────────────

ALTER TABLE events RENAME COLUMN resource_set_id TO holding_id;
ALTER TABLE permission_refusal_lines RENAME COLUMN resource_set_id TO holding_id;

DROP TRIGGER audit_resource_sets_no_update;
DROP TRIGGER audit_resource_sets_no_delete;
DROP INDEX audit_resource_sets_set;
ALTER TABLE audit_resource_sets RENAME TO audit_holdings;
ALTER TABLE audit_holdings RENAME COLUMN resource_set_id TO holding_id;
CREATE INDEX audit_holdings_holding ON audit_holdings (holding_id);

CREATE TRIGGER audit_holdings_no_update
BEFORE UPDATE ON audit_holdings
BEGIN
  SELECT RAISE(ABORT, 'audit is append-only'); -- sqlite: RAISE syntax
END;

CREATE TRIGGER audit_holdings_no_delete
BEFORE DELETE ON audit_holdings
WHEN NOT EXISTS (
  SELECT 1 FROM audit_purge_guard g JOIN audit a ON a.id = OLD.audit_id WHERE a.ts < g.cutoff
)
BEGIN
  SELECT RAISE(ABORT, 'audit is append-only; use the retention purge'); -- sqlite: RAISE syntax
END;

-- Stored JSON says `holding` where it said `resource_set` (`resource_set_id`,
-- `resource_set_ids`, `resource_sets_added`…), as 0036 renamed its words.
UPDATE events SET details_json = replace(details_json, '"resource_set', '"holding')
  WHERE details_json LIKE '%"resource_set%';

DROP TRIGGER audit_no_update;
UPDATE audit SET
  before_json = replace(before_json, '"resource_set', '"holding'),
  after_json = replace(after_json, '"resource_set', '"holding')
  WHERE before_json LIKE '%"resource_set%' OR after_json LIKE '%"resource_set%';
CREATE TRIGGER audit_no_update
BEFORE UPDATE ON audit
BEGIN
  SELECT RAISE(ABORT, 'audit is append-only'); -- sqlite: RAISE syntax
END;

-- ── Stored versions ──────────────────────────────────────────────────────────────────

CREATE TEMP TABLE version_holdings AS
SELECT v.mission_id, v.number, CAST(acc.key AS INTEGER) AS account_index,
       json_extract(acc.value, '$.account_id') AS account_id,
       json_extract(st.value, '$.position') AS position,
       json_object(
         'id', json_extract(st.value, '$.id'),
         'position', json_extract(st.value, '$.position'),
         'label', CASE WHEN json_extract(st.value, '$.future') = 1
                        AND json_extract(st.value, '$.env') IS NOT NULL
                   THEN json_extract(st.value, '$.env') END,
         'resource_ids', json((
           SELECT json_group_array(rid.value) FROM json_each(st.value, '$.resource_ids') rid
           WHERE json_extract(st.value, '$.future') IS NOT 1
             OR json_extract(st.value, '$.env') IS NULL
             OR EXISTS (
               SELECT 1 FROM mission_resources mr
               WHERE mr.holding_id = json_extract(st.value, '$.id')
                 AND mr.resource_id = rid.value AND mr.source = 'created'
             )
         )),
         'trust_levels', json(COALESCE(json_extract(st.value, '$.trust_levels'), '{}'))
       ) AS doc
FROM mission_versions v,
  json_each(v.config_json, '$.accounts') acc,
  json_each(acc.value, '$.resource_sets') st;

-- Two lines that fall together keep the strictest, as in `mission_policy`.
CREATE TEMP TABLE version_lines AS
SELECT v.mission_id, v.number,
       json_extract(pl.value, '$.resource_set_id') AS holding_id,
       COALESCE(w.new_id, json_extract(pl.value, '$.risk_id')) AS risk_id,
       MIN(CAST(pl.key AS INTEGER)) AS first_key,
       MIN(json_extract(pl.value, '$.quota')) AS quota,
       MIN(json_extract(pl.value, '$.rate_limit.max')) AS rate_max,
       MAX(json_extract(pl.value, '$.rate_limit.window_seconds')) AS rate_window,
       MIN(json_extract(pl.value, '$.gate')) AS gate
FROM mission_versions v
  JOIN json_each(v.config_json, '$.policy') pl
  LEFT JOIN risk_rewrites w ON w.old_id = json_extract(pl.value, '$.risk_id')
GROUP BY v.mission_id, v.number, json_extract(pl.value, '$.resource_set_id'),
         COALESCE(w.new_id, json_extract(pl.value, '$.risk_id'));

DROP TRIGGER mission_versions_no_update;

UPDATE mission_versions
SET config_json = json_set(
  config_json,
  '$.accounts', json((
    SELECT json_group_array(json(a.doc)) FROM (
      SELECT json_object(
        'account_id', json_extract(acc.value, '$.account_id'),
        'holdings', json((
          SELECT json_group_array(json(h.doc)) FROM (
            SELECT doc FROM version_holdings h
            WHERE h.mission_id = mission_versions.mission_id
              AND h.number = mission_versions.number
              AND h.account_index = CAST(acc.key AS INTEGER)
            ORDER BY h.position
          ) h
        ))
      ) AS doc
      FROM json_each(mission_versions.config_json, '$.accounts') acc
      ORDER BY CAST(acc.key AS INTEGER)
    ) a
  )),
  '$.policy', json((
    SELECT json_group_array(json(p.doc)) FROM (
      SELECT json_object(
               'holding_id', l.holding_id,
               'risk_id', l.risk_id,
               'quota', l.quota,
               'rate_limit', json_object('max', l.rate_max, 'window_seconds', l.rate_window),
               'gate', l.gate
             ) AS doc
      FROM version_lines l
      WHERE l.mission_id = mission_versions.mission_id AND l.number = mission_versions.number
      ORDER BY l.first_key
    ) p
  ))
);

UPDATE mission_versions SET changes_json = replace(changes_json, '"resource_set', '"holding')
  WHERE changes_json LIKE '%"resource_set%';

CREATE TRIGGER mission_versions_no_update
BEFORE UPDATE ON mission_versions
BEGIN
  SELECT RAISE(ABORT, 'a mission version is immutable'); -- sqlite: RAISE syntax
END;

-- ── Environments go ──────────────────────────────────────────────────────────────────

ALTER TABLE account_resources DROP COLUMN env;
ALTER TABLE account_resources DROP COLUMN env_source;
ALTER TABLE accounts DROP COLUMN default_env;

DROP TABLE version_lines;
DROP TABLE version_holdings;
DROP TABLE saved_request_lines;
DROP TABLE saved_counters;
DROP TABLE saved_trust_marks;
DROP TABLE saved_mission_policy;
DROP TABLE saved_mission_resources;
DROP TABLE saved_sets;
DROP TABLE risk_rewrites;
DROP TABLE account_envs;
DROP TABLE user_label_levels;
DROP TABLE service_words;
