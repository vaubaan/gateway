-- Migration 0081 — a call's audit records its parts (SDK 6.0; risk model §12): each part with
-- its resource, its type, its action and the label it was placed in when the call was decided,
-- beside the rights read (the accepted set and the holdings' risks, unchanged).
--
--   audit.parts_json   a JSON list of { resource, type, action, label }, `label` null for a
--                      part placed in no label the mission holds; NULL for an entry of an SDK 5.x
--                      plugin (its slices are in slices_json), one refused before the plugin split
--                      the call, and every entry written before this migration.
--
-- Additive: no row is rewritten, so the migration has no dry-run report.

ALTER TABLE audit ADD COLUMN parts_json TEXT;
