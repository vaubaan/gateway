-- Migration 0055 — the signing secret of a generic address (spec §4.2 bis; intent
-- let-my-agent-work-alone-on-a-mission, "Follow my requests in the tool I work in").
--
--   notification_address_secrets   one row per generic address: its signing secret sealed
--                                  (`blob`; `notification-address-secret:<id>` is the
--                                  associated data; `key_version` as in every sealed table,
--                                  `SEALED_COLUMNS`). Shown once to the person when the
--                                  address is added, read again only by the notifier, which
--                                  signs every message to the address with it.
--
-- A generic address added before this migration has no secret and nothing could show one:
-- it is removed, and its person adds it again to get one (alpha: no unsigned message is kept
-- for it). Its audit entry `address-added` stays.
--
-- Portable SQL: one table, one delete.

CREATE TABLE notification_address_secrets (
  id           TEXT NOT NULL PRIMARY KEY REFERENCES notification_addresses (id) ON DELETE CASCADE,
  blob         BLOB NOT NULL,
  key_version  INTEGER NOT NULL
) STRICT; -- sqlite: STRICT

DELETE FROM notification_addresses WHERE kind = 'generic';
