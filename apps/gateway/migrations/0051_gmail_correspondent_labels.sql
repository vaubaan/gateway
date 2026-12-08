-- Migration 0051 — a Gmail mission gets the whole mailbox, and its permissions are written
-- with the owner's labels of the correspondents (intent scope-a-mission-with-my-own-labels,
-- "Keep my Gmail permissions through the change"; ADR
-- a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-08
-- "Gmail's correspondents qualify its permissions"; risk model §4.4).
--
--   account_label_identifiers   the identifiers a label is given by hand at a level whose
--                               items are never listed (Gmail's correspondents): an
--                               address, as the owner wrote it.
--
-- From gmail 3.0.0 a correspondent carries the owner's labels, by address pattern or by
-- hand, and `gmail.read-from`, `gmail.draft-to` and `gmail.send-to` are accepted per label
-- (`gmail[partners].send-to`) and for anyone no label is given to (`gmail[unlabelled]…`).
--
-- The defaults (the CHANGELOG of the release lists them):
--
--   internal        a Gmail account's `internal_domains` become a label `internal` matching
--                   `*@<domain>` for each, one pattern per domain; none when the list is
--                   empty. A public webmail domain (gmail.com, outlook.com, yahoo.*…, the
--                   list below) is never turned into a pattern: it would make every user of
--                   that webmail internal. Such an account needs a look by hand.
--   partners        its `allowlist_domains` become the patterns of a label `partners`, and
--                   its `allowlist_addresses` are given to `partners` by hand.
--   not labelled    anyone else: what the unknown sender and the external recipient were.
--   built in        the mailbox itself (`self`) and automated senders stay outside labels.
--   permissions     each line of a zone becomes the line of its label, same gate and limits:
--                     read-from-zone-internal / -known-external / -unknown
--                       → gmail[internal] / [partners] / [unlabelled].read-from
--                     draft-to-zone-internal / -allowlist → gmail[internal] / [partners].draft-to
--                     send-to-zone-internal / -allowlist / -external
--                       → gmail[internal] / [partners] / [unlabelled].send-to
--                   a line whose label the account does not get (an empty list) goes: it
--                   covered nothing. `draft-write` goes (a draft's recipients carry it), and
--                   so does the never acceptable `draft-to-zone-external-unbounded`: no
--                   mission is granted a draft to anyone not labelled. Two lines that fall
--                   together keep the strictest (approval, the lowest quota and rate, the
--                   longest window); counters add up, request lines follow.
--   trust levels    `draft` and `send` become `draft-self` and `send-self`; each label a line
--                   was written for gets `read[<label>]` at the level of `search`,
--                   `draft[<label>]` at `draft`'s and `send[<label>]` at `send`'s. The
--                   trust-raise marks of those three go.
--   the mailbox     a mission gets the whole mailbox: a holding of a label on the mailbox
--                   names the mailbox instead, and the mailbox labels and rules of a Gmail
--                   account go. The zoning lists leave the mailbox's metadata.
--
-- Mission versions keep what they recorded; the audit keeps the ids called then.
-- Portable SQL but the JSON functions, `GLOB` and TEMP tables.

CREATE TABLE account_label_identifiers (
  label_id    TEXT NOT NULL REFERENCES account_labels (id) ON DELETE CASCADE,
  identifier  TEXT NOT NULL CHECK (identifier <> ''),
  PRIMARY KEY (label_id, identifier)
) STRICT; -- sqlite: STRICT

-- ── The zoning lists of each Gmail mailbox ───────────────────────────────────────────

CREATE TEMP TABLE gm_accounts AS
  SELECT id AS account_id, created_at FROM accounts WHERE service = 'gmail';

-- The owner's edits of a list replace the discovered one, as the store reads them.
CREATE TEMP TABLE gm_lists AS
  SELECT DISTINCT r.account_id, j.key AS list, lower(trim(e.value)) AS value
  FROM account_resources r
    JOIN gm_accounts g ON g.account_id = r.account_id,
    json_each(json_patch(COALESCE(r.metadata_json, '{}'), COALESCE(r.owner_metadata_json, '{}'))) j,
    json_each(j.value) e
  WHERE j.key IN ('internal_domains', 'allowlist_domains', 'allowlist_addresses')
    AND j.type = 'array' AND e.type = 'text'
    AND trim(e.value) <> '' AND instr(e.value, '*') = 0 AND instr(e.value, ',') = 0;

-- Public webmail domains: never a pattern of `internal`.
CREATE TEMP TABLE gm_webmail (domain TEXT NOT NULL PRIMARY KEY);
INSERT INTO gm_webmail (domain) VALUES
  ('gmail.com'), ('googlemail.com'), ('outlook.com'), ('hotmail.com'), ('live.com'),
  ('msn.com'), ('icloud.com'), ('me.com'), ('mac.com'), ('aol.com'), ('proton.me'),
  ('protonmail.com'), ('protonmail.ch'), ('pm.me'), ('ymail.com'), ('rocketmail.com'),
  ('gmx.com'), ('gmx.net'), ('mail.com'), ('zoho.com'), ('yandex.com'), ('yandex.ru'),
  ('tutanota.com'), ('fastmail.com'), ('hey.com'), ('free.fr'), ('orange.fr'),
  ('wanadoo.fr'), ('laposte.net'), ('sfr.fr'), ('neuf.fr'), ('bbox.fr'), ('web.de'),
  ('qq.com'), ('163.com'), ('mail.ru');

CREATE TEMP TABLE gm_internal AS
  SELECT account_id, value AS domain FROM gm_lists
  WHERE list = 'internal_domains'
    AND value NOT IN (SELECT domain FROM gm_webmail)
    AND value NOT GLOB 'yahoo.*' AND value NOT GLOB 'hotmail.*' AND value NOT GLOB 'outlook.*'
    AND value NOT GLOB 'live.*' AND value NOT GLOB 'gmx.*' AND value NOT GLOB 'yandex.*'
    AND value NOT GLOB 'aol.*';

-- ── A mission gets the whole mailbox ─────────────────────────────────────────────────

-- A holding of a mailbox label names the account's mailbox instead.
CREATE TEMP TABLE gm_label_holdings AS
  SELECT h.id AS holding_id, h.mission_id, h.account_id
  FROM mission_holdings h JOIN gm_accounts g ON g.account_id = h.account_id
  WHERE h.label_id IS NOT NULL;

INSERT OR IGNORE INTO mission_resources (mission_id, account_id, resource_id, holding_id, source)
  SELECT lh.mission_id, lh.account_id, r.id, lh.holding_id, 'issuance'
  FROM gm_label_holdings lh JOIN account_resources r ON r.account_id = lh.account_id
  WHERE r.stale_since IS NULL;

UPDATE mission_holdings SET label_id = NULL
WHERE id IN (SELECT holding_id FROM gm_label_holdings);

DELETE FROM account_rules WHERE account_id IN (SELECT account_id FROM gm_accounts);
DELETE FROM account_labels WHERE account_id IN (SELECT account_id FROM gm_accounts);

-- ── The labels of the correspondents ─────────────────────────────────────────────────

INSERT INTO account_labels (id, account_id, level, name, kind, pattern, pattern_on, created_at)
  SELECT 'label:' || i.account_id || ':internal', i.account_id, 'correspondent', 'internal',
         'user', group_concat('*@' || i.domain, ', '), 'identifier', g.created_at
  FROM gm_internal i JOIN gm_accounts g ON g.account_id = i.account_id
  GROUP BY i.account_id, g.created_at;

INSERT INTO account_labels (id, account_id, level, name, kind, pattern, pattern_on, created_at)
  SELECT 'label:' || g.account_id || ':partners', g.account_id, 'correspondent', 'partners',
         'user',
         (SELECT group_concat('*@' || d.value, ', ') FROM gm_lists d
          WHERE d.account_id = g.account_id AND d.list = 'allowlist_domains'),
         CASE WHEN EXISTS (
           SELECT 1 FROM gm_lists d WHERE d.account_id = g.account_id AND d.list = 'allowlist_domains'
         ) THEN 'identifier' END,
         g.created_at
  FROM gm_accounts g
  WHERE EXISTS (
    SELECT 1 FROM gm_lists l
    WHERE l.account_id = g.account_id AND l.list IN ('allowlist_domains', 'allowlist_addresses')
  );

INSERT OR IGNORE INTO account_label_identifiers (label_id, identifier)
  SELECT 'label:' || account_id || ':partners', value
  FROM gm_lists WHERE list = 'allowlist_addresses';

-- ── The permissions, on those labels ─────────────────────────────────────────────────

CREATE TEMP TABLE gm_rewrites (old_id TEXT NOT NULL PRIMARY KEY, label TEXT NOT NULL, name TEXT NOT NULL);
INSERT INTO gm_rewrites (old_id, label, name) VALUES
  ('gmail.read-from-zone-internal', 'internal', 'read-from'),
  ('gmail.read-from-zone-known-external', 'partners', 'read-from'),
  ('gmail.read-from-zone-unknown', 'unlabelled', 'read-from'),
  ('gmail.draft-to-zone-internal', 'internal', 'draft-to'),
  ('gmail.draft-to-zone-allowlist', 'partners', 'draft-to'),
  ('gmail.send-to-zone-internal', 'internal', 'send-to'),
  ('gmail.send-to-zone-allowlist', 'partners', 'send-to'),
  ('gmail.send-to-zone-external', 'unlabelled', 'send-to');

-- What each Gmail line of a holding becomes: its new id, or NULL when it goes.
CREATE TEMP TABLE gm_ids AS
  SELECT DISTINCT h.id AS holding_id, ids.risk_id AS old_id,
    CASE
      WHEN ids.risk_id IN ('gmail.draft-write', 'gmail.draft-to-zone-external-unbounded') THEN NULL
      WHEN w.old_id IS NULL THEN ids.risk_id
      WHEN w.label = 'unlabelled' OR EXISTS (
        SELECT 1 FROM account_labels l
        WHERE l.account_id = h.account_id AND l.level = 'correspondent' AND l.name = w.label
      ) THEN 'gmail[' || w.label || '].' || w.name
    END AS new_id
  FROM mission_holdings h
    JOIN gm_accounts g ON g.account_id = h.account_id
    JOIN (
      SELECT holding_id, risk_id FROM mission_policy
      UNION SELECT holding_id, risk_id FROM mission_log_counters
      UNION SELECT holding_id, risk_id FROM request_lines
    ) ids ON ids.holding_id = h.id
    LEFT JOIN gm_rewrites w ON w.old_id = ids.risk_id
  WHERE ids.risk_id LIKE 'gmail.%';

CREATE TEMP TABLE gm_policy AS
  SELECT p.mission_id, p.holding_id, m.new_id AS risk_id,
         MIN(p.quota) AS quota, MIN(p.rate_limit) AS rate_limit,
         MAX(p.rate_window_seconds) AS rate_window_seconds, MIN(p.gate) AS gate
  FROM mission_policy p JOIN gm_ids m ON m.holding_id = p.holding_id AND m.old_id = p.risk_id
  WHERE m.new_id IS NOT NULL
  GROUP BY p.mission_id, p.holding_id, m.new_id;

DELETE FROM mission_policy
WHERE EXISTS (SELECT 1 FROM gm_ids m WHERE m.holding_id = mission_policy.holding_id AND m.old_id = mission_policy.risk_id);

INSERT INTO mission_policy (mission_id, holding_id, risk_id, quota, rate_limit, rate_window_seconds, gate)
  SELECT mission_id, holding_id, risk_id, quota, rate_limit, rate_window_seconds, gate FROM gm_policy;

CREATE TEMP TABLE gm_counters AS
  SELECT c.mission_log_id, c.holding_id, m.new_id AS risk_id, c.period_start,
         SUM(c.consumed) AS consumed
  FROM mission_log_counters c JOIN gm_ids m ON m.holding_id = c.holding_id AND m.old_id = c.risk_id
  WHERE m.new_id IS NOT NULL
  GROUP BY c.mission_log_id, c.holding_id, m.new_id, c.period_start;

DELETE FROM mission_log_counters
WHERE EXISTS (SELECT 1 FROM gm_ids m WHERE m.holding_id = mission_log_counters.holding_id AND m.old_id = mission_log_counters.risk_id);

INSERT INTO mission_log_counters (mission_log_id, holding_id, risk_id, period_start, consumed)
  SELECT mission_log_id, holding_id, risk_id, period_start, consumed FROM gm_counters;

CREATE TEMP TABLE gm_request_lines AS
  SELECT DISTINCT l.request_id, l.holding_id, m.new_id AS risk_id
  FROM request_lines l JOIN gm_ids m ON m.holding_id = l.holding_id AND m.old_id = l.risk_id
  WHERE m.new_id IS NOT NULL;

DELETE FROM request_lines
WHERE EXISTS (SELECT 1 FROM gm_ids m WHERE m.holding_id = request_lines.holding_id AND m.old_id = request_lines.risk_id);

INSERT OR IGNORE INTO request_lines (request_id, holding_id, risk_id)
  SELECT request_id, holding_id, risk_id FROM gm_request_lines;

-- ── The trust levels that redraw the form ────────────────────────────────────────────

-- The labels a holding's lines are written for, per macro-action.
CREATE TEMP TABLE gm_line_labels AS
  SELECT DISTINCT holding_id,
         CASE substr(risk_id, instr(risk_id, '].') + 2)
           WHEN 'read-from' THEN 'read' WHEN 'draft-to' THEN 'draft' ELSE 'send'
         END AS action,
         substr(risk_id, 7, instr(risk_id, ']') - 7) AS label
  FROM gm_policy WHERE risk_id LIKE 'gmail[%].%';

UPDATE mission_holdings
SET trust_levels_json = (
  SELECT json_group_object(k, v) FROM (
    SELECT t.key AS k, t.value AS v
    FROM json_each(mission_holdings.trust_levels_json) t
    WHERE t.key NOT IN ('draft', 'send')
    UNION ALL
    SELECT 'draft-self', json_extract(mission_holdings.trust_levels_json, '$.draft')
    WHERE json_extract(mission_holdings.trust_levels_json, '$.draft') IS NOT NULL
    UNION ALL
    SELECT 'send-self', json_extract(mission_holdings.trust_levels_json, '$.send')
    WHERE json_extract(mission_holdings.trust_levels_json, '$.send') IS NOT NULL
    UNION ALL
    SELECT ll.action || '[' || ll.label || ']',
           json_extract(
             mission_holdings.trust_levels_json,
             '$.' || CASE ll.action WHEN 'read' THEN 'search' ELSE ll.action END
           )
    FROM gm_line_labels ll
    WHERE ll.holding_id = mission_holdings.id
      AND json_extract(
            mission_holdings.trust_levels_json,
            '$.' || CASE ll.action WHEN 'read' THEN 'search' ELSE ll.action END
          ) IS NOT NULL
  )
)
WHERE account_id IN (SELECT account_id FROM gm_accounts)
  AND trust_levels_json IS NOT NULL AND json_valid(trust_levels_json);

DELETE FROM mission_trust_marks
WHERE macro_action_id IN ('search', 'draft', 'send')
  AND holding_id IN (
    SELECT id FROM mission_holdings WHERE account_id IN (SELECT account_id FROM gm_accounts)
  );

-- ── The zoning lists leave the mailbox ───────────────────────────────────────────────

UPDATE account_resources
SET metadata_json = CASE WHEN metadata_json IS NULL THEN NULL ELSE
      json_remove(metadata_json, '$.internal_domains', '$.allowlist_domains', '$.allowlist_addresses') END,
    owner_metadata_json = CASE WHEN owner_metadata_json IS NULL THEN NULL ELSE
      json_remove(owner_metadata_json, '$.internal_domains', '$.allowlist_domains', '$.allowlist_addresses') END
WHERE account_id IN (SELECT account_id FROM gm_accounts);

DROP TABLE gm_line_labels;
DROP TABLE gm_request_lines;
DROP TABLE gm_counters;
DROP TABLE gm_policy;
DROP TABLE gm_ids;
DROP TABLE gm_rewrites;
DROP TABLE gm_label_holdings;
DROP TABLE gm_internal;
DROP TABLE gm_webmail;
DROP TABLE gm_lists;
DROP TABLE gm_accounts;
