-- Migration 0054 — a holding may hold the account's unlabelled items, now and later
-- (intent scope-a-mission-with-my-own-labels, "Reach every unlabelled item, now and
-- later"; ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment
-- 2026-12-10; risk model §4.7).
--
-- `unlabelled = 1`: the holding reaches each item carrying none of the owner's user
-- labels, one found later included, in place of a label (`label_id` stays NULL). No row
-- changes here: the holdings an update leaves on items no longer found are moved at the
-- start, by the routine that cleans them (`accounts/unlabelled-at-start.ts`), which runs
-- again after each reconnect.

ALTER TABLE mission_holdings
  ADD COLUMN unlabelled INTEGER NOT NULL DEFAULT 0 CHECK (unlabelled IN (0, 1));
