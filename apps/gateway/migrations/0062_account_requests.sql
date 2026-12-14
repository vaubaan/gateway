-- Migration 0062 — one more account (spec §3.3 bis): an agent asks by a service's id, never by
-- account, and the request goes to the validators of that service's accounts the mission's
-- creator can use now and the mission does not hold; those accounts are read when the
-- request is listed or answered, never stored.
--
--   requests.service   the service a request for one more account asks for. The row keeps the
--                      kind `permission` (its CHECK is not rebuilt) and no account: the store
--                      reads a row with a service as a request of kind `account`.

ALTER TABLE requests ADD COLUMN service TEXT;
