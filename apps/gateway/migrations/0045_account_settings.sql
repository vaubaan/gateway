-- Migration 0045 — an account's settings, apart from its key (ADR
-- account-settings-live-outside-the-key).
--
--   accounts.settings_json   a JSON object { <setting name>: <string> } of the settings the
--                            account's plugin declares (`ServicePlugin.accountSettings`), in
--                            clear: never a secret. NULL, or a setting absent, means the
--                            owner left it empty and the plugin applies its default.
--
-- Its own column, not a key of `metadata_json`: discovery and the key check rewrite that
-- object whole, and the owner's edit must not race them.
--
-- Portable SQL: one nullable `ADD COLUMN`, no default, no backfill.

ALTER TABLE accounts ADD COLUMN settings_json TEXT;
