-- Migration 0052 — the stored permission refusals of Gmail name the permissions of 0051
-- (intent scope-a-mission-with-my-own-labels, "Keep my Gmail permissions through the
-- change"; risk model §4.4).
--
-- A refusal is the reference an agent hands back to `request_permission`. 0051 wrote a
-- Gmail mission's permissions on the correspondents' labels but left the refusals
-- recorded before it: one of them would open a request on a permission that no longer
-- exists.
--
-- The defaults (the CHANGELOG of the release lists them):
--
--   a refusal line  moves as 0051 moved a mission's line, on the account of its holding:
--                     read-from-zone-internal / -known-external / -unknown
--                       → gmail[internal] / [partners] / [unlabelled].read-from
--                     draft-to-zone-internal / -allowlist → gmail[internal] / [partners].draft-to
--                     send-to-zone-internal / -allowlist / -external
--                       → gmail[internal] / [partners] / [unlabelled].send-to
--                   The built-in ids (`self`, `automated`, the mailbox, the labels of the
--                   mailbox) keep theirs.
--   dropped         a line with no clear new id goes: on a label the account does not get,
--                   on a holding that is gone, `draft-write` and
--                   `draft-to-zone-external-unbounded`. An agent refused again asks again.
--   the refusal     its list of risks follows its lines; a refusal left with no line, or no
--                   risk, goes. Nothing references a refusal.
--   open requests   the key that makes two asks the same (`permission_requests.risk_set`)
--                   is read again off the request's lines, rewritten by 0051, so a migrated
--                   refusal joins the request already open.
--
-- Portable SQL but the JSON functions and TEMP tables.

CREATE TEMP TABLE gr_rewrites (old_id TEXT NOT NULL PRIMARY KEY, label TEXT, name TEXT);
INSERT INTO gr_rewrites (old_id, label, name) VALUES
  ('gmail.read-from-zone-internal', 'internal', 'read-from'),
  ('gmail.read-from-zone-known-external', 'partners', 'read-from'),
  ('gmail.read-from-zone-unknown', 'unlabelled', 'read-from'),
  ('gmail.draft-to-zone-internal', 'internal', 'draft-to'),
  ('gmail.draft-to-zone-allowlist', 'partners', 'draft-to'),
  ('gmail.send-to-zone-internal', 'internal', 'send-to'),
  ('gmail.send-to-zone-allowlist', 'partners', 'send-to'),
  ('gmail.send-to-zone-external', 'unlabelled', 'send-to'),
  ('gmail.draft-write', NULL, NULL),
  ('gmail.draft-to-zone-external-unbounded', NULL, NULL);

-- The refusals that name an id 0051 changed, and whether they were recorded with lines.
CREATE TEMP TABLE gr_refusals AS
  SELECT f.id AS refusal_id,
         EXISTS (SELECT 1 FROM permission_refusal_lines l WHERE l.refusal_id = f.id) AS had_lines
  FROM permission_refusals f
  WHERE EXISTS (
      SELECT 1 FROM json_each(f.risk_ids_json) j WHERE j.value IN (SELECT old_id FROM gr_rewrites)
    )
    OR EXISTS (
      SELECT 1 FROM permission_refusal_lines l
      WHERE l.refusal_id = f.id AND l.risk_id IN (SELECT old_id FROM gr_rewrites)
    );

-- What each such line becomes: its new id, or NULL when it goes.
CREATE TEMP TABLE gr_lines AS
  SELECT l.refusal_id, l.holding_id, l.risk_id AS old_id,
    CASE
      WHEN w.label IS NULL THEN NULL
      WHEN NOT EXISTS (
        SELECT 1 FROM mission_holdings h JOIN accounts a ON a.id = h.account_id
        WHERE h.id = l.holding_id AND a.service = 'gmail'
      ) THEN NULL
      WHEN w.label = 'unlabelled' OR EXISTS (
        SELECT 1 FROM mission_holdings h JOIN account_labels al ON al.account_id = h.account_id
        WHERE h.id = l.holding_id AND al.level = 'correspondent' AND al.name = w.label
      ) THEN 'gmail[' || w.label || '].' || w.name
    END AS new_id
  FROM permission_refusal_lines l JOIN gr_rewrites w ON w.old_id = l.risk_id;

DELETE FROM permission_refusal_lines
WHERE EXISTS (
  SELECT 1 FROM gr_lines g
  WHERE g.refusal_id = permission_refusal_lines.refusal_id
    AND g.holding_id = permission_refusal_lines.holding_id
    AND g.old_id = permission_refusal_lines.risk_id
);

INSERT OR IGNORE INTO permission_refusal_lines (refusal_id, holding_id, risk_id)
  SELECT refusal_id, holding_id, new_id FROM gr_lines WHERE new_id IS NOT NULL;

-- The risks of a refusal: the ids it kept, and the new ids of its lines, sorted.
UPDATE permission_refusals
SET risk_ids_json = (
  SELECT json_group_array(risk_id) FROM (
    SELECT j.value AS risk_id FROM json_each(permission_refusals.risk_ids_json) j
    WHERE j.value NOT IN (SELECT old_id FROM gr_rewrites)
    UNION
    SELECT g.new_id FROM gr_lines g
    WHERE g.refusal_id = permission_refusals.id AND g.new_id IS NOT NULL
    ORDER BY 1
  )
)
WHERE id IN (SELECT refusal_id FROM gr_refusals);

DELETE FROM permission_refusals
WHERE id IN (SELECT refusal_id FROM gr_refusals)
  AND (
    json_array_length(risk_ids_json) = 0
    OR (
      (SELECT had_lines FROM gr_refusals r WHERE r.refusal_id = permission_refusals.id) = 1
      AND NOT EXISTS (
        SELECT 1 FROM permission_refusal_lines l WHERE l.refusal_id = permission_refusals.id
      )
    )
  );

DELETE FROM permission_refusal_lines
WHERE refusal_id IN (SELECT refusal_id FROM gr_refusals)
  AND refusal_id NOT IN (SELECT id FROM permission_refusals);

-- ── The key of an open permission request, off its rewritten lines ──────────────────

UPDATE permission_requests
SET risk_set = (
  SELECT json_group_array(json_array(holding_id, risk_id)) FROM (
    SELECT holding_id, risk_id FROM request_lines
    WHERE request_id = permission_requests.request_id
    ORDER BY holding_id, risk_id
  )
)
WHERE EXISTS (SELECT 1 FROM request_lines l WHERE l.request_id = permission_requests.request_id)
  AND EXISTS (
    SELECT 1 FROM gr_rewrites w
    WHERE instr(permission_requests.risk_set, '"' || w.old_id || '"') > 0
  );

DROP TABLE gr_lines;
DROP TABLE gr_refusals;
DROP TABLE gr_rewrites;
