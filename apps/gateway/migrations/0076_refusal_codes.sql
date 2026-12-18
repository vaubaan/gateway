-- Migration 0076 — the refusal codes a call is answered with are the spec's (§4.1): the codes
-- retired by the ideal model are rewritten where a refusal is stored, so every stored code is
-- one the gateway still reads (ADR a-refused-call-raises-one-request-of-five-sorts).
--
--   mission-inactive → mission-revoked          a mission has no end, only revoked (D3)
--   account-revoked  → resource-not-in-mission  a revoked account's labels left the mission:
--                                               a call through it is outside the mission
--
-- Stored in audit.refusal_code (append-only: its trigger is dropped and written again, word
-- for word, as 0036 did) and in the details of the mission log's `call-refused` events.

DROP TRIGGER audit_no_update;

UPDATE audit SET refusal_code = 'mission-revoked' WHERE refusal_code = 'mission-inactive';
UPDATE audit SET refusal_code = 'resource-not-in-mission' WHERE refusal_code = 'account-revoked';

CREATE TRIGGER audit_no_update
BEFORE UPDATE ON audit
BEGIN
  SELECT RAISE(ABORT, 'audit is append-only'); -- sqlite: RAISE syntax
END;

UPDATE events SET details_json = json_set(details_json, '$.refusal_code', 'mission-revoked')
WHERE kind = 'call-refused' AND json_valid(details_json)
  AND json_extract(details_json, '$.refusal_code') = 'mission-inactive';
UPDATE events SET details_json = json_set(details_json, '$.refusal_code', 'resource-not-in-mission')
WHERE kind = 'call-refused' AND json_valid(details_json)
  AND json_extract(details_json, '$.refusal_code') = 'account-revoked';
