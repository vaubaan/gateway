-- Migration 0044 — every resource set is one environment: the sets migration 0033 kept
-- whole while they mixed environments (`mission_resource_sets.mixed_env`) are split, and
-- the column goes (ADR resource-set-is-one-environment-with-optional-future-resources).
--
-- Rule: every set this migration writes, live or in a stored version, reaches a subset
-- of what the mixed set it comes from reached, never more. A rollback to an old version
-- may come out narrower than that version was; never wider.
--
-- A mixed set is split as the next edit of its creator split it (`splitByEnvironment`,
-- lib/missions/preview.ts):
--
--   groups     one set per effective environment of its resources (own label, else the
--              account's default; NULL is "no label"), in the order of the first ref of
--              each group (the account lists its resources by ref);
--   ids        the first group keeps the set's id, hence its counters, events, requests and
--              audit rows; every other group is a new set (a UUIDv7, as the store's ids);
--   positions  the groups take the set's place, in that order; the sets after it move down;
--   lines      with one group, every line stays; with several, each group holds the
--              unqualified lines and those qualified with its environment, and the first
--              also keeps a line qualified with an environment no group holds;
--   trust      every group keeps the set's trust levels (and its trust marks);
--   future     every group keeps the set's `future` for its own environment, unless another
--              set of the account (or an earlier group) already takes the future resources
--              of that environment: then it is off.
--
-- Two choices that differ from that edit, both narrower:
--
--   counters   a new group starts with the counters the set had consumed for its lines in
--              every period, not at zero, so no group has more budget left than the set had;
--   empty set  a mixed set with no resource (a whole account that had none yet) takes the
--              future resources of the account's default environment only (with `future`),
--              or of "no label" when the account has none — no longer those of any
--              environment. Without `future` it keeps env NULL and reaches nothing more.
--
-- Stored versions (`mission_versions.config_json`, migration 0039) are rewritten the same
-- way, so that no reader keeps a mixed branch: each mixed set of a version is split by the
-- environments its resources carry now; an id no account still lists is left out (a
-- rollback dropped it anyway). A group shares its id with the live group of the same set
-- and environment, so the latest version still matches the tables. The `mixed_env` key
-- leaves every version. The immutability trigger is dropped for the rewrite and recreated.
--
-- Portable SQL but the JSON functions, window functions, `randomblob`, `unixepoch`, TEMP
-- tables and `RAISE` (sqlite).

-- ── The groups of every live mixed set ──────────────────────────────────────────────

CREATE TEMP TABLE split_live_groups AS
SELECT s.id AS set_id, s.mission_id, s.account_id, s.position, s.future, s.trust_levels_json,
       COALESCE(r.env, a.default_env) AS env, MIN(r.ref) AS first_ref
FROM mission_resource_sets s
  JOIN mission_resources mr ON mr.resource_set_id = s.id
  JOIN account_resources r ON r.id = mr.resource_id
  JOIN accounts a ON a.id = r.account_id
WHERE s.mixed_env = 1
GROUP BY s.id, COALESCE(r.env, a.default_env);

INSERT INTO split_live_groups
SELECT s.id, s.mission_id, s.account_id, s.position, s.future, s.trust_levels_json,
       CASE WHEN s.future = 1 THEN a.default_env END, NULL
FROM mission_resource_sets s
  LEFT JOIN accounts a ON a.id = s.account_id
WHERE s.mixed_env = 1
  AND NOT EXISTS (SELECT 1 FROM mission_resources mr WHERE mr.resource_set_id = s.id);

CREATE TEMP TABLE split_live AS
SELECT g.*,
       CASE WHEN g.rank = 1 THEN g.set_id ELSE lower(
         substr(printf('%012x', CAST(unixepoch('subsec') * 1000 AS INTEGER)), 1, 8) || '-'
         || substr(printf('%012x', CAST(unixepoch('subsec') * 1000 AS INTEGER)), 9, 4) || '-'
         || '7' || substr(hex(randomblob(2)), 2, 3) || '-'
         || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2, 3) || '-'
         || hex(randomblob(6))
       ) END AS new_id
FROM (
  SELECT g.*,
         ROW_NUMBER() OVER (PARTITION BY g.set_id ORDER BY g.first_ref) AS rank,
         COUNT(*) OVER (PARTITION BY g.set_id) AS groups
  FROM split_live_groups g
) g;

-- The id of each group, by set and environment ('' for no label: a label is never blank).
CREATE TEMP TABLE split_ids (
  set_id   TEXT NOT NULL,
  env_key  TEXT NOT NULL,
  new_id   TEXT NOT NULL,
  PRIMARY KEY (set_id, env_key)
);
INSERT INTO split_ids (set_id, env_key, new_id)
  SELECT set_id, COALESCE(env, ''), new_id FROM split_live;

-- ── The live sets, their resources, lines, counters and trust marks ─────────────────

INSERT INTO mission_resource_sets
  (id, mission_id, account_id, position, trust_levels_json, future, env, mixed_env)
SELECT new_id, mission_id, account_id, position, trust_levels_json, future, env, 0
FROM split_live WHERE rank > 1;

UPDATE mission_resource_sets
SET env = (SELECT l.env FROM split_live l WHERE l.set_id = mission_resource_sets.id AND l.rank = 1)
WHERE mixed_env = 1;

UPDATE mission_resources
SET resource_set_id = (
    SELECT l.new_id
    FROM split_live l
      JOIN account_resources r ON r.id = mission_resources.resource_id
      JOIN accounts a ON a.id = r.account_id
    WHERE l.set_id = mission_resources.resource_set_id
      AND l.env IS COALESCE(r.env, a.default_env)
  )
WHERE resource_set_id IN (SELECT set_id FROM split_live WHERE groups > 1);

-- The lines of a set split in several groups, with the environment each is qualified with
-- (`supabase[prod].row-write` → `prod`; NULL when unqualified).
CREATE TEMP TABLE split_lines AS
SELECT q.*,
       CASE WHEN q.b > 1 AND (q.d = 0 OR q.b < q.d) AND q.k > 1
                 AND substr(q.risk_id, q.b + q.k + 1, 1) = '.'
            THEN substr(q.risk_id, q.b + 1, q.k - 1) END AS qualified
FROM (
  SELECT p.*, instr(p.risk_id, '[') AS b, instr(p.risk_id, '.') AS d,
         instr(substr(p.risk_id, instr(p.risk_id, '[') + 1), ']') AS k
  FROM mission_policy p
  WHERE p.resource_set_id IN (SELECT set_id FROM split_live WHERE groups > 1)
) q;

INSERT INTO mission_policy
  (mission_id, resource_set_id, risk_id, quota, rate_limit, rate_window_seconds, gate)
SELECT sl.mission_id, l.new_id, sl.risk_id, sl.quota, sl.rate_limit, sl.rate_window_seconds, sl.gate
FROM split_lines sl
  JOIN split_live l ON l.set_id = sl.resource_set_id AND l.rank > 1
WHERE sl.qualified IS NULL OR sl.qualified = l.env;

DELETE FROM mission_policy
WHERE EXISTS (
  SELECT 1
  FROM split_lines sl
    JOIN split_live f ON f.set_id = sl.resource_set_id AND f.rank = 1
  WHERE sl.resource_set_id = mission_policy.resource_set_id
    AND sl.risk_id = mission_policy.risk_id
    AND sl.qualified IS NOT NULL
    AND sl.qualified IS NOT f.env
    AND EXISTS (SELECT 1 FROM split_live o WHERE o.set_id = sl.resource_set_id AND o.env = sl.qualified)
);

INSERT INTO mission_log_counters (mission_log_id, resource_set_id, risk_id, period_start, consumed)
SELECT c.mission_log_id, l.new_id, c.risk_id, c.period_start, c.consumed
FROM mission_log_counters c
  JOIN split_live l ON l.set_id = c.resource_set_id AND l.rank > 1
WHERE EXISTS (
  SELECT 1 FROM mission_policy p WHERE p.resource_set_id = l.new_id AND p.risk_id = c.risk_id
);

INSERT INTO mission_trust_marks (mission_id, resource_set_id, macro_action_id, level_changed_at, snoozed_at)
SELECT t.mission_id, l.new_id, t.macro_action_id, t.level_changed_at, t.snoozed_at
FROM mission_trust_marks t
  JOIN split_live l ON l.set_id = t.resource_set_id AND l.rank > 1;

CREATE TEMP TABLE split_positions AS
SELECT s.id,
       ROW_NUMBER() OVER (
         PARTITION BY s.mission_id, s.account_id ORDER BY s.position, COALESCE(l.rank, 1), s.id
       ) AS position
FROM mission_resource_sets s
  LEFT JOIN split_live l ON l.new_id = s.id
WHERE EXISTS (
  SELECT 1 FROM split_live x
  WHERE x.mission_id = s.mission_id AND x.account_id = s.account_id AND x.groups > 1
);

UPDATE mission_resource_sets
SET position = (SELECT p.position FROM split_positions p WHERE p.id = mission_resource_sets.id)
WHERE id IN (SELECT id FROM split_positions);

-- One set per environment of an account takes its future resources: a group yields to a
-- set that was not split, or to an earlier group.
UPDATE mission_resource_sets
SET future = 0
WHERE future = 1
  AND id IN (SELECT new_id FROM split_live)
  AND EXISTS (
    SELECT 1 FROM mission_resource_sets o
    WHERE o.mission_id = mission_resource_sets.mission_id
      AND o.account_id = mission_resource_sets.account_id
      AND o.id <> mission_resource_sets.id
      AND o.future = 1
      AND o.env IS mission_resource_sets.env
      AND (o.id NOT IN (SELECT new_id FROM split_live) OR o.position < mission_resource_sets.position)
  );

-- ── The stored versions ──────────────────────────────────────────────────────────────

CREATE TEMP TABLE version_sets AS
SELECT v.mission_id, v.number,
       CAST(acc.key AS INTEGER) AS account_index,
       json_extract(acc.value, '$.account_id') AS account_id,
       CAST(st.key AS INTEGER) AS set_index,
       json_extract(st.value, '$.id') AS set_id,
       json_extract(st.value, '$.position') AS position,
       json_extract(st.value, '$.future') AS future,
       json_extract(st.value, '$.mixed_env') AS mixed,
       json_remove(st.value, '$.mixed_env') AS doc
FROM mission_versions v,
  json_each(v.config_json, '$.accounts') acc,
  json_each(acc.value, '$.resource_sets') st;

CREATE TEMP TABLE version_groups AS
SELECT vs.mission_id, vs.number, vs.set_id,
       COALESCE(r.env, a.default_env) AS env, MIN(r.ref) AS first_ref
FROM version_sets vs,
  json_each(vs.doc, '$.resource_ids') rid
  JOIN account_resources r ON r.id = rid.value AND r.account_id = vs.account_id
  JOIN accounts a ON a.id = r.account_id
WHERE vs.mixed = 1
GROUP BY vs.mission_id, vs.number, vs.set_id, COALESCE(r.env, a.default_env);

INSERT INTO version_groups
SELECT vs.mission_id, vs.number, vs.set_id, CASE WHEN vs.future = 1 THEN a.default_env END, NULL
FROM version_sets vs
  LEFT JOIN accounts a ON a.id = vs.account_id
WHERE vs.mixed = 1
  AND NOT EXISTS (
    SELECT 1 FROM version_groups g
    WHERE g.mission_id = vs.mission_id AND g.number = vs.number AND g.set_id = vs.set_id
  );

CREATE TEMP TABLE version_ranked AS
SELECT g.*,
       ROW_NUMBER() OVER (PARTITION BY g.mission_id, g.number, g.set_id ORDER BY g.first_ref) AS rank,
       COUNT(*) OVER (PARTITION BY g.mission_id, g.number, g.set_id) AS groups
FROM version_groups g;

-- A group no live set has: the set's own id goes to one environment (the first group, in
-- the latest version that has it first) when the set is no longer live and mixed; every
-- other group gets a new id, the same in every version.
INSERT INTO split_ids (set_id, env_key, new_id)
SELECT p.set_id, p.env_key,
       CASE WHEN p.pick = 1 AND NOT EXISTS (SELECT 1 FROM split_live l WHERE l.set_id = p.set_id)
            THEN p.set_id ELSE lower(
              substr(printf('%012x', CAST(unixepoch('subsec') * 1000 AS INTEGER)), 1, 8) || '-'
              || substr(printf('%012x', CAST(unixepoch('subsec') * 1000 AS INTEGER)), 9, 4) || '-'
              || '7' || substr(hex(randomblob(2)), 2, 3) || '-'
              || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2, 3) || '-'
              || hex(randomblob(6))
            ) END
FROM (
  SELECT set_id, COALESCE(env, '') AS env_key,
         ROW_NUMBER() OVER (PARTITION BY set_id ORDER BY MIN(rank), MAX(number) DESC) AS pick
  FROM version_ranked
  GROUP BY set_id, COALESCE(env, '')
) p
WHERE NOT EXISTS (
  SELECT 1 FROM split_live l WHERE l.set_id = p.set_id AND COALESCE(l.env, '') = p.env_key
);

-- Every set of every version: one that did not mix as it was, each group of one that did.
CREATE TEMP TABLE version_out AS
SELECT vs.mission_id, vs.number, vs.account_index, vs.position AS sort_position, 1 AS sort_rank,
       vs.set_id AS out_id, 0 AS piece, vs.future, json_extract(vs.doc, '$.env') AS env, vs.doc
FROM version_sets vs
WHERE vs.mixed IS NOT 1
UNION ALL
SELECT vs.mission_id, vs.number, vs.account_index, vs.position, vr.rank,
       i.new_id, 1, vs.future, vr.env,
       json_object(
         'id', i.new_id,
         'position', vs.position,
         'future', json(CASE vs.future WHEN 1 THEN 'true' ELSE 'false' END),
         'env', vr.env,
         'resource_ids', (
           SELECT json_group_array(m.id) FROM (
             SELECT r.id
             FROM json_each(vs.doc, '$.resource_ids') rid
               JOIN account_resources r ON r.id = rid.value AND r.account_id = vs.account_id
               JOIN accounts a ON a.id = r.account_id
             WHERE COALESCE(r.env, a.default_env) IS vr.env
             ORDER BY r.id
           ) m
         ),
         'trust_levels', json(COALESCE(json_extract(vs.doc, '$.trust_levels'), '{}'))
       )
FROM version_sets vs
  JOIN version_ranked vr
    ON vr.mission_id = vs.mission_id AND vr.number = vs.number AND vr.set_id = vs.set_id
  JOIN split_ids i ON i.set_id = vs.set_id AND i.env_key = COALESCE(vr.env, '')
WHERE vs.mixed = 1;

CREATE TEMP TABLE version_placed AS
SELECT o.*,
       ROW_NUMBER() OVER (
         PARTITION BY o.mission_id, o.number, o.account_index ORDER BY o.sort_position, o.sort_rank
       ) AS new_position
FROM version_out o;

CREATE TEMP TABLE version_final AS
SELECT p.mission_id, p.number, p.account_index, p.new_position,
       json_set(
         p.doc,
         '$.position', p.new_position,
         '$.future', json(CASE
           WHEN p.future = 1 AND NOT (p.piece = 1 AND EXISTS (
             SELECT 1 FROM version_placed o
             WHERE o.mission_id = p.mission_id AND o.number = p.number
               AND o.account_index = p.account_index AND o.out_id <> p.out_id
               AND o.future = 1 AND o.env IS p.env
               AND (o.piece = 0 OR o.new_position < p.new_position)
           )) THEN 'true' ELSE 'false' END)
       ) AS doc
FROM version_placed p;

-- The lines of every version, with their qualifier, as for the live lines.
CREATE TEMP TABLE version_lines AS
SELECT q.mission_id, q.number, q.set_id, q.risk_id, q.doc,
       CASE WHEN q.b > 1 AND (q.d = 0 OR q.b < q.d) AND q.k > 1
                 AND substr(q.risk_id, q.b + q.k + 1, 1) = '.'
            THEN substr(q.risk_id, q.b + 1, q.k - 1) END AS qualified
FROM (
  SELECT v.mission_id, v.number,
         json_extract(pl.value, '$.resource_set_id') AS set_id,
         json_extract(pl.value, '$.risk_id') AS risk_id,
         pl.value AS doc,
         instr(json_extract(pl.value, '$.risk_id'), '[') AS b,
         instr(json_extract(pl.value, '$.risk_id'), '.') AS d,
         instr(substr(json_extract(pl.value, '$.risk_id'),
                      instr(json_extract(pl.value, '$.risk_id'), '[') + 1), ']') AS k
  FROM mission_versions v, json_each(v.config_json, '$.policy') pl
) q;

CREATE TEMP TABLE version_lines_out AS
SELECT l.mission_id, l.number, l.set_id, l.risk_id, l.doc
FROM version_lines l
WHERE NOT EXISTS (
  SELECT 1 FROM version_ranked vr
  WHERE vr.mission_id = l.mission_id AND vr.number = l.number AND vr.set_id = l.set_id
)
UNION ALL
SELECT l.mission_id, l.number, i.new_id, l.risk_id, json_set(l.doc, '$.resource_set_id', i.new_id)
FROM version_lines l
  JOIN version_ranked vr
    ON vr.mission_id = l.mission_id AND vr.number = l.number AND vr.set_id = l.set_id
  JOIN split_ids i ON i.set_id = vr.set_id AND i.env_key = COALESCE(vr.env, '')
WHERE vr.groups = 1
  OR l.qualified IS NULL
  OR l.qualified = vr.env
  OR (vr.rank = 1 AND NOT EXISTS (
    SELECT 1 FROM version_ranked o
    WHERE o.mission_id = l.mission_id AND o.number = l.number AND o.set_id = l.set_id
      AND o.env = l.qualified
  ));

DROP TRIGGER mission_versions_no_update;

UPDATE mission_versions
SET config_json = json_set(
  config_json,
  '$.accounts', json((
    SELECT json_group_array(json(a.doc)) FROM (
      SELECT json_set(acc.value, '$.resource_sets', json((
        SELECT json_group_array(json(f.doc)) FROM (
          SELECT doc FROM version_final f
          WHERE f.mission_id = mission_versions.mission_id
            AND f.number = mission_versions.number
            AND f.account_index = CAST(acc.key AS INTEGER)
          ORDER BY f.new_position
        ) f
      ))) AS doc
      FROM json_each(mission_versions.config_json, '$.accounts') acc
      ORDER BY CAST(acc.key AS INTEGER)
    ) a
  )),
  '$.policy', json((
    SELECT json_group_array(json(p.doc)) FROM (
      SELECT doc FROM version_lines_out o
      WHERE o.mission_id = mission_versions.mission_id AND o.number = mission_versions.number
      ORDER BY o.set_id, o.risk_id
    ) p
  ))
)
WHERE EXISTS (
  SELECT 1 FROM version_sets vs
  WHERE vs.mission_id = mission_versions.mission_id AND vs.number = mission_versions.number
    AND vs.mixed IS NOT NULL
);

CREATE TRIGGER mission_versions_no_update
BEFORE UPDATE ON mission_versions
BEGIN
  SELECT RAISE(ABORT, 'a mission version is immutable'); -- sqlite: RAISE syntax
END;

-- ── The flag goes ────────────────────────────────────────────────────────────────────

ALTER TABLE mission_resource_sets DROP COLUMN mixed_env;

DROP TABLE split_live_groups;
DROP TABLE split_live;
DROP TABLE split_ids;
DROP TABLE split_lines;
DROP TABLE split_positions;
DROP TABLE version_sets;
DROP TABLE version_groups;
DROP TABLE version_ranked;
DROP TABLE version_out;
DROP TABLE version_placed;
DROP TABLE version_final;
DROP TABLE version_lines;
DROP TABLE version_lines_out;
