-- Migration 0067 — the resource tree starts at root (ADR
-- a-plugin-declares-its-resource-tree-from-root; risk model §4.7; handbook labels-migration,
-- "After the move: the resource tree's start steps", step 1).
--
--   labels.name    the built-in label "account" is now "root": `*account` → `*root`, same id,
--                  same rights, same picks. Its `builtin` keeps the stored value 'account',
--                  which the store reads as root: SQLite changes a CHECK only by rebuilding
--                  the table, and every label table references `labels` with ON DELETE
--                  CASCADE. The rebuild waits for SDK 6.0, which drops "open" from the CHECK.
--   labels.level   the level of the plugin's tree a label holds resources of, on a plugin
--                  whose grant holds two levels (Brevo's domains or lists); NULL: root for
--                  the built-in label, the grant's one level for the owner's labels.
--
-- No row moves, no id changes. "open" is folded into root by a start step, not here.

ALTER TABLE labels ADD COLUMN level TEXT CHECK (level IS NULL OR level <> '');

UPDATE labels SET name = '*root' WHERE builtin = 'account';

-- resource_tree_carries   each carry rule of the start steps that has run on this gateway
--                         (handbook labels-migration, step 4): a permission of a service that
--                         carries the rights of the one it was split from (`carries_rights_of`)
--                         or sits at root now while the owner's labels held it. Each runs once,
--                         so a later start never undoes what an owner changed since.
CREATE TABLE resource_tree_carries (
  service  TEXT NOT NULL CHECK (service <> ''),
  risk_id  TEXT NOT NULL CHECK (risk_id <> ''),
  ran_at   TEXT NOT NULL,
  PRIMARY KEY (service, risk_id)
) STRICT; -- sqlite: STRICT
