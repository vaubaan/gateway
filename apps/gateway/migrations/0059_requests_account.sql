-- Migration 0059 — the account a request touches (spec §3.6 "A request reaches only the
-- validators of the account it touches"): its validators read it, answer it and are told of
-- it.
--
--   account_id  written when the request is dropped: the account of its labels (a claim, an
--               approval request and a one-call request each touch one account), or the
--               account a request for one more label or account names. NULL for a request
--               of the old model, whose lines name no label; nobody answers those, and the
--               database is reset before the release that ships labels.

ALTER TABLE requests ADD COLUMN account_id TEXT REFERENCES accounts (id) ON DELETE SET NULL;

CREATE INDEX requests_open_by_account ON requests (account_id, state);
