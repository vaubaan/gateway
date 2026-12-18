-- Migration 0073 — every label holds one resource type, and each type has Unsorted (risk model
-- §4.7; ADR a-plugin-declares-its-resource-tree-from-root, amendment 2026-12-17; intent "Find what
-- no rule sorts in Unsorted"; handbook labels-migration, "Unsorted, the label of what no rule
-- places").
--
--   labels.builtin   'root' or 'unsorted': root is stored as 'root' (it was 'account', migration
--                    0067), and "open", folded into root by the start since the resource tree,
--                    is no longer a value.
--   labels.level     required: the resource type a label holds. The start of the release before
--                    wrote it on every label whose plugin it loaded (`labelTypesAtStart`).
--   Unsorted         one row per account and resource type the store knows of (the types of its
--                    owner's labels and of its resources), named `*unsorted:<type>`, no rights,
--                    picked by no mission. The start adds the types of the plugin's tree.
--   mission_open_left_out, and "open" in mission_held_labels: gone with "open".
--
-- The guard: the migration stops, and the gateway with it, while a label has no type or an "open"
-- row remains; nothing is guessed. Its constraints name the release to start once before this
-- one, v2.0.0-alpha.52 (R1, `RELEASE_BEFORE_TYPED_LABELS`), whose start writes both.
-- `model-check.mjs` on that release counts both, 0 before this one is deployed.
--
-- migrate: foreign-keys-off

CREATE TEMP TABLE migration_0073_guard (
  labels_without_a_type  INTEGER NOT NULL CONSTRAINT every_label_has_a_type__start_v2_0_0_alpha_52_first CHECK (labels_without_a_type = 0),
  open_labels            INTEGER NOT NULL CONSTRAINT no_open_label_left__start_v2_0_0_alpha_52_first CHECK (open_labels = 0)
) STRICT; -- sqlite: STRICT

INSERT INTO migration_0073_guard (labels_without_a_type, open_labels)
SELECT
  (SELECT COUNT(*) FROM labels WHERE level IS NULL AND (builtin IS NULL OR builtin <> 'open')),
  (SELECT COUNT(*) FROM labels WHERE builtin = 'open');

DROP TABLE migration_0073_guard;

DROP VIEW mission_held_labels;
DROP TABLE mission_open_left_out;

CREATE TABLE labels_new (
  id          TEXT NOT NULL PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (name <> ''),
  builtin     TEXT CHECK (builtin IS NULL OR builtin IN ('root', 'unsorted')),
  level       TEXT NOT NULL CHECK (level <> ''),
  created_at  TEXT NOT NULL,
  CHECK ((builtin IS NULL) = (substr(name, 1, 1) <> '*')),
  CHECK ((coalesce(builtin, '') = 'root') = (level = 'root')),
  UNIQUE (account_id, name)
) STRICT; -- sqlite: STRICT

INSERT INTO labels_new (id, account_id, name, builtin, level, created_at)
SELECT id, account_id, name, CASE builtin WHEN 'account' THEN 'root' ELSE builtin END, level,
       created_at
FROM labels;

DROP TABLE labels;
ALTER TABLE labels_new RENAME TO labels;

-- One root per account; one Unsorted per account and type.
CREATE UNIQUE INDEX labels_one_builtin_each ON labels (account_id, builtin, level)
  WHERE builtin IS NOT NULL;

-- The types the store knows of, per account: its owner's labels' and its resources'.
INSERT INTO labels (id, account_id, name, builtin, level, created_at)
SELECT
  lower(
    substr(printf('%012x', CAST(unixepoch('subsec') * 1000 AS INTEGER)), 1, 8) || '-'
    || substr(printf('%012x', CAST(unixepoch('subsec') * 1000 AS INTEGER)), 9, 4) || '-'
    || '7' || substr(hex(randomblob(2)), 2, 3) || '-'
    || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2, 3) || '-'
    || hex(randomblob(6))
  ),
  t.account_id,
  '*unsorted:' || t.level,
  'unsorted',
  t.level,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM (
  SELECT account_id, level FROM labels WHERE builtin IS NULL
  UNION
  SELECT account_id, level FROM account_resources WHERE level IS NOT NULL
) t
WHERE t.level <> 'root';

CREATE VIEW mission_held_labels AS
  SELECT mission_id, account_id, label_id FROM mission_labels;
