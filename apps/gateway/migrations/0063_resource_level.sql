-- Migration 0063 — a resource's level (ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths,
-- amendment 2026-12-14): the entity of the plugin's `paths.levels` discovery listed it at
-- (Brevo's `domain` or `list`), read by the built-in rule field `level`.
--
--   account_resources.level   NULL for a resource discovery gave no level (the grant's one
--                             level, or a discovery made before SDK 4.0: the next one fills it).

ALTER TABLE account_resources ADD COLUMN level TEXT;
