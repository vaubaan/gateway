-- Migration 0085 — a write on a protected GitHub branch is an action of its own (GitHub 9.0.0,
-- risk model §7.4; intent "Keep protected branches behind their own action", P934).
--
-- `github.branch-write` no longer grants a write on a protected branch (one GitHub protects,
-- the default branch, or one the account does not list yet): `github.protected-branch-write`
-- does. So that no gateway stops working and no access widens, every GitHub label that holds
-- `github.branch-write` and may hold a protected branch gets `github.protected-branch-write`
-- with the same ask, limit and period; no other label gains it, so a label that cannot hold a
-- protected branch writes only working branches from now on.
--
-- "May hold a protected branch" is migration 0083's notion (its `MAY_TAKE_A_PROTECTED_BRANCH`),
-- read on today's rules: a label may hold one unless it has a rule and each of its rules
-- rules them out. A rule rules them out when it tests the protection only as `unprotected`,
-- and either (`and`) one name condition takes none of the protected names below and one
-- condition takes no protected branch the account lists (`protection` = `unprotected`, or a
-- name no protected or default branch listed matches), or (`or`) every condition is a name
-- condition that takes neither. The protected names are 0083's: main, master, prod,
-- production, release-*, release/*. Names are compared in lower case; a name glob holding a
-- character outside a-z 0-9 . _ / * - (a `?`, a class) is taken to match anything. A label
-- of no rule may hold one.
--
-- Nothing is rewritten or dropped: a right is only added, where the label has none on the new
-- action. The dry run (report-0085.ts) counts the labels given it and those left without it.

CREATE TEMP TABLE m85_names AS SELECT column1 AS name, column2 AS prefix FROM (VALUES
    ('main', 0),
    ('master', 0),
    ('prod', 0),
    ('production', 0),
    ('release-', 1),
    ('release/', 1));

-- The GitHub labels holding a branch write, and the account each is on.
CREATE TEMP TABLE m85_lab AS SELECT DISTINCT l.id AS label_id, l.account_id
  FROM labels l
  JOIN accounts a ON a.id = l.account_id
  JOIN label_rights g ON g.label_id = l.id
  WHERE a.service = 'github' AND g.risk_id = 'github.branch-write';

-- Each piece of each positive name condition of their rules (a glob may list several, by `,`).
CREATE TEMP TABLE m85_piece AS WITH RECURSIVE m85_piece_r(rule_id, position, account_id, piece, rest) AS (
  SELECT c.rule_id, c.position, l.account_id, '' AS piece, c.glob || ',' AS rest
    FROM label_rule_conditions c JOIN label_rules lr ON lr.id = c.rule_id
    JOIN m85_lab l ON l.label_id = lr.label_id
    WHERE c.field = 'name' AND c.negated = 0
  UNION ALL
  SELECT rule_id, position, account_id, lower(trim(substr(rest, 1, instr(rest, ',') - 1))),
    substr(rest, instr(rest, ',') + 1)
  FROM m85_piece_r WHERE rest <> ''
) SELECT * FROM m85_piece_r;

-- The name conditions that may take a protected name (0083's `m83_bopen`).
CREATE TEMP TABLE m85_open AS SELECT DISTINCT p.rule_id, p.position FROM m85_piece p
    WHERE p.piece <> '' AND (p.piece GLOB '*[^a-z0-9._/*-]*'
      OR EXISTS (SELECT 1 FROM m85_names n WHERE n.prefix = 0 AND n.name GLOB p.piece)
      OR EXISTS (SELECT 1 FROM m85_names n WHERE n.prefix = 1
        AND CASE WHEN instr(p.piece, '*') = 0 THEN p.piece GLOB n.name || '?*'
          ELSE n.name GLOB substr(p.piece, 1, instr(p.piece, '*') - 1) || '*'
            OR substr(p.piece, 1, instr(p.piece, '*') - 1) GLOB n.name || '*' END));

-- The name conditions that may take a protected or default branch the account lists (0083's
-- `m83_bgopen`, the default branch added: a write on it is a protected write too).
CREATE TEMP TABLE m85_listed AS SELECT DISTINCT p.rule_id, p.position FROM m85_piece p
    WHERE p.piece <> '' AND (p.piece GLOB '*[^a-z0-9._/*-]*'
      OR EXISTS (SELECT 1 FROM account_resources r WHERE r.account_id = p.account_id
        AND r.level = 'branch'
        AND ((r.fields_json IS NOT NULL AND json_valid(r.fields_json)
            AND coalesce(json_extract(r.fields_json, '$.protection'), '') <> 'unprotected')
          OR (r.fields_json IS NULL OR NOT json_valid(r.fields_json))
          OR (r.metadata_json IS NOT NULL AND json_valid(r.metadata_json)
            AND json_extract(r.metadata_json, '$.default') = 1))
        AND lower(r.display_name) GLOB p.piece));

-- The labels that cannot hold a protected branch: a rule, and every rule rules them out.
CREATE TEMP TABLE m85_safe AS SELECT l.label_id FROM m85_lab l
  WHERE EXISTS (SELECT 1 FROM label_rules lr WHERE lr.label_id = l.label_id)
    AND NOT EXISTS (SELECT 1 FROM label_rules lr WHERE lr.label_id = l.label_id AND NOT (
      NOT EXISTS (SELECT 1 FROM label_rule_conditions c WHERE c.rule_id = lr.id
        AND c.field = 'protection' AND NOT (c.negated = 0 AND lower(trim(c.glob)) = 'unprotected'))
      AND ((lr.operator = 'and'
          AND EXISTS (SELECT 1 FROM label_rule_conditions c WHERE c.rule_id = lr.id
            AND c.field = 'name' AND c.negated = 0
            AND NOT EXISTS (SELECT 1 FROM m85_open o WHERE o.rule_id = c.rule_id AND o.position = c.position))
          AND EXISTS (SELECT 1 FROM label_rule_conditions c WHERE c.rule_id = lr.id
            AND ((c.field = 'protection' AND c.negated = 0 AND lower(trim(c.glob)) = 'unprotected')
              OR (c.field = 'name' AND c.negated = 0
                AND NOT EXISTS (SELECT 1 FROM m85_listed b WHERE b.rule_id = c.rule_id AND b.position = c.position)))))
        OR (lr.operator = 'or'
          AND EXISTS (SELECT 1 FROM label_rule_conditions c WHERE c.rule_id = lr.id)
          AND NOT EXISTS (SELECT 1 FROM label_rule_conditions c WHERE c.rule_id = lr.id
            AND NOT (c.field = 'name' AND c.negated = 0
              AND NOT EXISTS (SELECT 1 FROM m85_open o WHERE o.rule_id = c.rule_id AND o.position = c.position)
              AND NOT EXISTS (SELECT 1 FROM m85_listed b WHERE b.rule_id = c.rule_id AND b.position = c.position)))))));

INSERT INTO label_rights (label_id, risk_id, gate, quota, period_seconds)
SELECT g.label_id, 'github.protected-branch-write', g.gate, g.quota, g.period_seconds
  FROM label_rights g JOIN m85_lab l ON l.label_id = g.label_id
  WHERE g.risk_id = 'github.branch-write'
    AND l.label_id NOT IN (SELECT label_id FROM m85_safe)
    AND NOT EXISTS (SELECT 1 FROM label_rights x WHERE x.label_id = g.label_id
      AND x.risk_id = 'github.protected-branch-write');

DROP TABLE m85_safe;
DROP TABLE m85_listed;
DROP TABLE m85_open;
DROP TABLE m85_piece;
DROP TABLE m85_lab;
DROP TABLE m85_names;
