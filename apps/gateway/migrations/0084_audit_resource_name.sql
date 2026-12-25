-- Migration 0084 — a call's audit keeps the name of the resource it resolved to, as the account
-- listed it when the call was decided (spec §8 "each item with the name it had then"; intent
-- "Read the resources of a request and of the Activity by their names"). The head of a request,
-- the mission's waiting rows and the Activity read it beside the ref: `api/production`, not
-- `9d6150be-…:1dc0622b-…`.
--
--   audit.resource_name   the display name of `resource_ref` on the call's account when the call
--                         was decided; NULL when the account did not list it, for an entry with no
--                         resource, an administrative entry, and every entry written before.
--
-- Additive: no row is rewritten, so the migration has no dry-run report.

ALTER TABLE audit ADD COLUMN resource_name TEXT;
