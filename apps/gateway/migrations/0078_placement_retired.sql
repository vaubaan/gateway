-- Migration 0078 — a resource lands where the rules put it, in Unsorted when no rule sorts it
-- (spec §3.1 "New resources", "Unsorted"; risk model §4.7): the holds a rule's "new ones: never"
-- or "ask" wrote at a resource's first sight (migration 0065) go, and with them the rule's
-- choice of what becomes of later resources. "Sort this resource", raised by a refused call, is
-- the only way to ask for a resource's sorting.
--
--   1. Every held resource keeps out of the labels: each row of resource_holds, whatever its
--      state (`never`, `asked`, `refused` all keep the resource out; a yes deleted the row),
--      becomes an ordinary exact rule placing the resource in its account's Unsorted label of
--      its type, as a user's "sort this resource" or a hand placement writes it: one condition,
--      its name (its identifier when the name is empty or holds `*` or `,`, which a pattern
--      reads as a wildcard or a separator), operator `or`. The type is the resource's own
--      level, else the level of the label the hold kept it out of (a label holds resources of
--      its type only).
--      The rules go at the top of the account's list, in the order of the resources'
--      identifiers, the existing rules below them in their order: the first rule matching a
--      resource sorts it, so no rule, broader or not, puts a held resource in a label.
--   2. resource_holds is dropped, and label_rules.future (`auto`, `never`, `approval`), which
--      only told the first sight whether to hold.
--
-- The guard: the migration stops, and the gateway with it, on a hold whose account has no
-- Unsorted label of the resource's type: no rule could keep that resource out, and dropping the
-- hold would put it in a label, widening a mission, which no migration does. Migration 0073 gave
-- every type an Unsorted label; `model-check.mjs` counts them beforehand ("resources held out
-- of their label with no Unsorted label of their type").

CREATE TEMP TABLE migration_0078_guard (
  holds_without_unsorted  INTEGER NOT NULL
    CONSTRAINT hold_on_a_resource_whose_type_has_no_unsorted_label
    CHECK (holds_without_unsorted = 0)
) STRICT; -- sqlite: STRICT

CREATE TEMP TABLE migration_0078_rules (
  resource_id  TEXT    NOT NULL PRIMARY KEY,
  account_id   TEXT    NOT NULL,
  rank         INTEGER NOT NULL,
  label_id     TEXT,
  field        TEXT    NOT NULL,
  glob         TEXT    NOT NULL,
  rule_id      TEXT    NOT NULL
) STRICT; -- sqlite: STRICT

INSERT INTO migration_0078_rules (resource_id, account_id, rank, label_id, field, glob, rule_id)
SELECT
  h.resource_id,
  h.account_id,
  row_number() OVER (PARTITION BY h.account_id ORDER BY r.ref, r.id),
  (SELECT u.id FROM labels u
   WHERE u.account_id = h.account_id AND u.builtin = 'unsorted'
     AND u.level = COALESCE(r.level, l.level)),
  CASE WHEN r.display_name = '' OR instr(r.display_name, '*') > 0 OR instr(r.display_name, ',') > 0
       THEN 'identifier' ELSE 'name' END,
  CASE WHEN r.display_name = '' OR instr(r.display_name, '*') > 0 OR instr(r.display_name, ',') > 0
       THEN r.ref ELSE r.display_name END,
  lower(
    substr(printf('%012x', CAST(unixepoch('subsec') * 1000 AS INTEGER)), 1, 8) || '-'
    || substr(printf('%012x', CAST(unixepoch('subsec') * 1000 AS INTEGER)), 9, 4) || '-'
    || '7' || substr(hex(randomblob(2)), 2, 3) || '-'
    || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2, 3) || '-'
    || hex(randomblob(6))
  )
FROM resource_holds h
JOIN account_resources r ON r.id = h.resource_id
JOIN labels l ON l.id = h.label_id;

INSERT INTO migration_0078_guard (holds_without_unsorted)
SELECT COUNT(*) FROM migration_0078_rules WHERE label_id IS NULL;

DROP TABLE migration_0078_guard;

-- The existing rules move down by the number of exact rules their account gains.
UPDATE label_rules
SET position = position + (SELECT COUNT(*) FROM migration_0078_rules t
                           WHERE t.account_id = label_rules.account_id)
WHERE account_id IN (SELECT account_id FROM migration_0078_rules);

INSERT INTO label_rules (id, account_id, position, label_id, operator, future, created_at)
SELECT rule_id, account_id, rank, label_id, 'or', 'auto',
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM migration_0078_rules;

INSERT INTO label_rule_conditions (rule_id, position, field, glob, negated)
SELECT rule_id, 1, field, glob, 0 FROM migration_0078_rules;

DROP TABLE migration_0078_rules;

DROP INDEX resource_holds_account;
DROP TABLE resource_holds;

ALTER TABLE label_rules DROP COLUMN future;
