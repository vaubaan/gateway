-- Migration 0074 — every rule places what it matches in a label; a rule that sent it to "no
-- label" sends it to Unsorted (risk model §4.7: "A rule may send what it matches to Unsorted,
-- keeping it out of the later rules"; P772, option A; handbook labels-migration, "Unsorted, the
-- label of what no rule places").
--
--   label_rules.label_id   required. A rule "into no label" points at the Unsorted label of its
--                          account's type; on an account with two types it points at the first
--                          (by type name) and a copy, with its conditions, goes right below it
--                          for each other one, so it keeps every resource it matched out of the
--                          later rules, of either type.
--
-- The guard: the migration stops, and the gateway with it, on a rule "into no label" whose account
-- has no Unsorted label, that is no type the store knows (no owner's label, no resource with a
-- level). Dropping it would widen a mission once resources come, which no migration does.
-- `model-check.mjs` on v2.0.0-alpha.52 counts them ("rules in no label on an account with no
-- resource and no label"), 0 before this release.
--
-- migrate: foreign-keys-off

CREATE TEMP TABLE migration_0074_guard (
  rules_with_no_type  INTEGER NOT NULL
    CONSTRAINT rule_in_no_label_on_an_account_with_no_resource_and_no_label
    CHECK (rules_with_no_type = 0)
) STRICT; -- sqlite: STRICT

INSERT INTO migration_0074_guard (rules_with_no_type)
SELECT COUNT(*) FROM label_rules r
WHERE r.label_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM labels u WHERE u.account_id = r.account_id AND u.builtin = 'unsorted');

DROP TABLE migration_0074_guard;

-- Each rule "into no label", once per Unsorted label of its account: the first keeps the rule's
-- id, each other is a copy with a new id (a UUIDv7, as the store's own ids are).
CREATE TEMP TABLE migration_0074_targets (
  rule_id     TEXT    NOT NULL,
  rank        INTEGER NOT NULL,
  label_id    TEXT    NOT NULL,
  new_id      TEXT    NOT NULL,
  PRIMARY KEY (rule_id, rank)
) STRICT; -- sqlite: STRICT

INSERT INTO migration_0074_targets (rule_id, rank, label_id, new_id)
SELECT
  t.rule_id,
  t.rank,
  t.label_id,
  CASE WHEN t.rank = 1 THEN t.rule_id ELSE lower(
    substr(printf('%012x', CAST(unixepoch('subsec') * 1000 AS INTEGER)), 1, 8) || '-'
    || substr(printf('%012x', CAST(unixepoch('subsec') * 1000 AS INTEGER)), 9, 4) || '-'
    || '7' || substr(hex(randomblob(2)), 2, 3) || '-'
    || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2, 3) || '-'
    || hex(randomblob(6))
  ) END
FROM (
  SELECT r.id AS rule_id, u.id AS label_id,
         row_number() OVER (PARTITION BY r.id ORDER BY u.level) AS rank
  FROM label_rules r
  JOIN labels u ON u.account_id = r.account_id AND u.builtin = 'unsorted'
  WHERE r.label_id IS NULL
) t;

CREATE TABLE label_rules_new (
  id          TEXT    NOT NULL PRIMARY KEY,
  account_id  TEXT    NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  position    INTEGER NOT NULL CHECK (position >= 1),
  label_id    TEXT    NOT NULL REFERENCES labels (id) ON DELETE CASCADE,
  operator    TEXT    NOT NULL CHECK (operator IN ('and', 'or')),
  future      TEXT    NOT NULL CHECK (future IN ('auto', 'never', 'approval')),
  created_at  TEXT    NOT NULL
) STRICT; -- sqlite: STRICT

-- Every rule in its order; the copies right below the rule they copy.
INSERT INTO label_rules_new (id, account_id, position, label_id, operator, future, created_at)
SELECT id, account_id,
       row_number() OVER (PARTITION BY account_id ORDER BY position, rank, id),
       label_id, operator, future, created_at
FROM (
  SELECT r.id, r.account_id, r.position, 1 AS rank, r.label_id, r.operator, r.future, r.created_at
  FROM label_rules r WHERE r.label_id IS NOT NULL
  UNION ALL
  SELECT t.new_id, r.account_id, r.position, t.rank, t.label_id, r.operator, r.future,
         r.created_at
  FROM label_rules r JOIN migration_0074_targets t ON t.rule_id = r.id
);

INSERT INTO label_rule_conditions (rule_id, position, field, glob, negated)
SELECT t.new_id, c.position, c.field, c.glob, c.negated
FROM migration_0074_targets t
JOIN label_rule_conditions c ON c.rule_id = t.rule_id
WHERE t.rank > 1;

DROP TABLE migration_0074_targets;
DROP TABLE label_rules;
ALTER TABLE label_rules_new RENAME TO label_rules;

CREATE INDEX label_rules_account ON label_rules (account_id, position);
CREATE INDEX label_rules_label ON label_rules (label_id);
