-- Migration 0080 — a resource's parent and rule fields (SDK 6.0; risk model §2, §6; ADR
-- a-plugin-declares-its-resource-tree-from-root): every resource sits under one parent of the
-- tree its plugin declares from the root, and the rules of its type read the fields discovery
-- gave it.
--
--   account_resources.parent_ref    the ref of its parent resource at the service, as discovery
--                                   or a creating call gave it; NULL for the root, and for a
--                                   resource listed by an SDK 5.x discovery (the next SDK 6
--                                   discovery fills it).
--   account_resources.fields_json   its rule fields (`Resource.fields`), a JSON object of strings;
--                                   NULL for none.
--
-- Its type is `account_resources.level` (migration 0063), the type discovery listed it at.
-- Additive: no row is rewritten, so the migration has no dry-run report.

ALTER TABLE account_resources ADD COLUMN parent_ref TEXT CHECK (parent_ref IS NULL OR parent_ref <> '');
ALTER TABLE account_resources ADD COLUMN fields_json TEXT;
