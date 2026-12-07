-- Migration 0046 — a share gives the whole account (ADR a-share-gives-the-whole-connection).
--
-- A share names an account and a beneficiary, nothing else: through it the beneficiary
-- holds the account's live catalog as its owner does. The explicit list of risks each
-- share carried goes, and with it the table that held it.
--
-- Every active share is widened: its beneficiary now holds the whole account. A mission
-- that a narrowed share had orphaned serves again; nothing else changes. Revoked shares
-- stay revoked.
--
-- Portable SQL: one `DROP TABLE`, no backfill.

DROP TABLE share_restrictions;
