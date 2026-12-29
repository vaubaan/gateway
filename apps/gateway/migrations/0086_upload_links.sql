-- Migration 0086 — one-time upload links (spec §4.1 quinquies "Upload link", §2.4; ADR
-- an-upload-link-is-a-door-of-the-host; operator decision P1001).
--
-- A plugin's link tool, once decided, makes a link `PUT <instance>/upload/<service>/<secret>`
-- for one object and one size, valid 15 minutes. The secret is never stored: its SHA-256 is the
-- key. The first PUT claims the row (`used_at`) before any byte goes on; a used or expired row
-- answers nothing more and is deleted once a day past its expiry.
--
--   secret_hash    SHA-256 hex of the secret in the URL
--   service        the plugin id the path names
--   mission_id     the mission whose call made the link
--   account_id     the account the object goes to (not a foreign key: a revoked account
--                  leaves a row that no PUT can use)
--   resource_ref   the resource the object goes in (a bucket), for the upload's audit entry
--   target_json    the object, as the plugin named it (string to string), handed back to it
--   size           the bytes the body must have: the PUT's Content-Length is exactly this
--   token_id, token_holder, agent_label
--                  who made the link, written on the upload's audit entry
--   expires_at     15 minutes after created_at
--   used_at        when the first PUT claimed it; null until then
--
-- Portable SQL: one table, one index.

CREATE TABLE upload_links (
  secret_hash   TEXT    NOT NULL PRIMARY KEY,
  service       TEXT    NOT NULL,
  mission_id    TEXT    NOT NULL,
  account_id    TEXT    NOT NULL,
  resource_ref  TEXT    NOT NULL,
  target_json   TEXT    NOT NULL,
  size          INTEGER NOT NULL CHECK (size > 0),
  token_id      TEXT,
  token_holder  TEXT,
  agent_label   TEXT,
  expires_at    TEXT    NOT NULL,
  created_at    TEXT    NOT NULL,
  used_at       TEXT
) STRICT; -- sqlite: STRICT

CREATE INDEX upload_links_expires_at ON upload_links (expires_at);
