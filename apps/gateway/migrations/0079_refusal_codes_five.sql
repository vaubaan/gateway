-- Migration 0079 — five refusals, each raising its request (risk model §8; spec §4.1; ADR
-- a-refused-call-raises-one-request-of-five-sorts), and the plugin's rate ceiling out of the
-- rights (risk model §4bis).
--
-- 1. The stored refusal codes become the five's, so every stored code is one the gateway still
--    reads:
--
--      risk-not-accepted        → action-not-granted
--      budget-exhausted         → limit-reached
--      resource-not-in-mission  → resource-unsorted   when what is stored says the resource was
--                                                     in Unsorted (below)
--                               → label-not-in-mission otherwise
--
--    A `resource-not-in-mission` was in Unsorted when its audit row's hint says so (the
--    sentence every refusal of a resource in Unsorted carried: "… is in Unsorted: no rule of the
--    account sorts it"), or when a "sort this resource" request names the same mission, tool and
--    arguments (the request it raised: what reads the refused call of a request matches on
--    these). A mission-log event of it is in Unsorted when the request it points to is a "sort
--    this resource".
--
--    Stored in audit.refusal_code (append-only: its trigger is dropped and written again, word
--    for word, as 0036 and 0076 did) and in the details of the mission log's `call-refused`
--    events. No other table keeps a refusal code.
--
-- 2. label_rights loses rate_limit and rate_window_seconds: a label's right carries a quota, a
--    period and a gate. The speed of a service is the plugin's ceiling, applied at every call on
--    the account whatever the mission, never set by a user. The legacy mission_policy keeps its
--    columns until a later migration drops it (0066).

-- 1. The codes.
DROP TRIGGER audit_no_update;

UPDATE audit SET refusal_code = 'action-not-granted' WHERE refusal_code = 'risk-not-accepted';
UPDATE audit SET refusal_code = 'limit-reached' WHERE refusal_code = 'budget-exhausted';
UPDATE audit SET refusal_code = 'resource-unsorted'
WHERE refusal_code = 'resource-not-in-mission'
  AND (instr(coalesce(refusal_reason, ''), ' is in Unsorted: no rule of the account sorts it') > 0
    OR EXISTS (
      SELECT 1 FROM requests r
      WHERE r.sort = 'sort-resource' AND r.mission_id = audit.mission_id
        AND r.tool = audit.tool AND r.fingerprint = audit.arguments_hash));
UPDATE audit SET refusal_code = 'label-not-in-mission'
WHERE refusal_code = 'resource-not-in-mission';

CREATE TRIGGER audit_no_update
BEFORE UPDATE ON audit
BEGIN
  SELECT RAISE(ABORT, 'audit is append-only'); -- sqlite: RAISE syntax
END;

UPDATE events SET details_json = json_set(details_json, '$.refusal_code', 'action-not-granted')
WHERE kind = 'call-refused' AND json_valid(details_json)
  AND json_extract(details_json, '$.refusal_code') = 'risk-not-accepted';
UPDATE events SET details_json = json_set(details_json, '$.refusal_code', 'limit-reached')
WHERE kind = 'call-refused' AND json_valid(details_json)
  AND json_extract(details_json, '$.refusal_code') = 'budget-exhausted';
UPDATE events SET details_json = json_set(details_json, '$.refusal_code', 'resource-unsorted')
WHERE kind = 'call-refused' AND json_valid(details_json)
  AND json_extract(details_json, '$.refusal_code') = 'resource-not-in-mission'
  AND EXISTS (
    SELECT 1 FROM requests r
    WHERE r.id = json_extract(events.details_json, '$.request_id') AND r.sort = 'sort-resource');
UPDATE events SET details_json = json_set(details_json, '$.refusal_code', 'label-not-in-mission')
WHERE kind = 'call-refused' AND json_valid(details_json)
  AND json_extract(details_json, '$.refusal_code') = 'resource-not-in-mission';

-- 2. No rate in a right.
ALTER TABLE label_rights DROP COLUMN rate_limit;
ALTER TABLE label_rights DROP COLUMN rate_window_seconds;
