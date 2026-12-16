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

-- audit_holding_risks   for an allowed call reaching several labels, the risks each label was
--                       judged and charged on (risk model §4.7: each level decides what happens
--                       at its level). An entry with no row here was charged on every touched
--                       risk in every holding, as every entry before this release.
CREATE TABLE audit_holding_risks (
  audit_id    TEXT NOT NULL REFERENCES audit(id),
  holding_id  TEXT NOT NULL CHECK (holding_id <> ''),
  risk_id     TEXT NOT NULL CHECK (risk_id <> ''),
  PRIMARY KEY (audit_id, holding_id, risk_id)
) STRICT; -- sqlite: STRICT

CREATE TRIGGER audit_holding_risks_no_update
BEFORE UPDATE ON audit_holding_risks
BEGIN
  SELECT RAISE(ABORT, 'audit is append-only'); -- sqlite: RAISE syntax
END;

CREATE TRIGGER audit_holding_risks_no_delete
BEFORE DELETE ON audit_holding_risks
WHEN NOT EXISTS (
  SELECT 1 FROM audit_purge_guard g JOIN audit a ON a.id = OLD.audit_id WHERE a.ts < g.cutoff
)
BEGIN
  SELECT RAISE(ABORT, 'audit is append-only; use the retention purge'); -- sqlite: RAISE syntax
END;
