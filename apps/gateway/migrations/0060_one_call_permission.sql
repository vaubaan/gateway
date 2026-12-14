-- Migration 0060 — one action for one call (spec §3.3 bis): a validator's yes to a request
-- for an action the label does not accept lets that one call run once, for the holder that
-- asked.
--
--   approvals.holder               the holder of the token the yes is for (`member:<user id>`
--                                  or `named:<name>`), as the permission request records it.
--                                  A replay by another holder of the mission asks again. NULL
--                                  for the yes to an approval request (spec §3.5), which any
--                                  holder of the mission replays.
--
-- The refused call's arguments stay in `permission_refusals.args_blob` (0058), now sealed under
-- `permission-refusal:<id>` and sealed again under the request's id when the agent asks:
-- 0058's `planned_request_id`, which bound them to a request id chosen in advance, goes.

ALTER TABLE approvals ADD COLUMN holder TEXT;

DROP INDEX permission_refusals_planned_request;

ALTER TABLE permission_refusals DROP COLUMN planned_request_id;
