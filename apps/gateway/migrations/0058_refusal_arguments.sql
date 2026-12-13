-- Migration 0058 — a permission request is for one call (spec §3.3 bis, ADR
-- permission-request-asked-by-the-agent, amendment 2026-12-13): its page shows the refused
-- call's arguments as an approval request does, so a refusal keeps them sealed until it is
-- asked with or swept (15 minutes).
--
--   planned_request_id  the id the request asked with this refusal will take; the arguments
--                       are sealed under `request:<planned_request_id>`, so the request is
--                       written with the same blob, in the synchronous ask transaction
--   args_blob           the refused call's arguments, sealed (sealed-blobs.ts)
--   key_version         the master key version of `args_blob`
--
-- Refusals recorded before this migration keep none: a request asked with one shows no
-- arguments. Nothing is backfilled.

ALTER TABLE permission_refusals ADD COLUMN planned_request_id TEXT;
ALTER TABLE permission_refusals ADD COLUMN args_blob BLOB;
ALTER TABLE permission_refusals ADD COLUMN key_version INTEGER;
CREATE UNIQUE INDEX permission_refusals_planned_request ON permission_refusals(planned_request_id);
