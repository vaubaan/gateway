-- Migration 0049 — an audited call keeps the whole path it named, level by level (intent
-- scope-a-mission-with-my-own-labels, "Label and grant each service at its own level";
-- spec §8 "A call").
--
-- The Activity's "Where" reads a call as the account, then each level of the service's
-- paths the call named, in the service's word: Vercel Acme › web › preview, not only the
-- item. The path is written when the call is decided, each item with the name it had then
-- (a project renamed later keeps its old name in the entries before).
--
--   audit.where_json   a JSON list of { level, word, ref, name } from the top of the
--                      plugin's paths down, as far as every slice of the call agrees;
--                      NULL for an entry written before, for an administrative act, and
--                      for a call refused before it was classified.
--
-- Entries written before keep what they have: the account and the item's ref.

ALTER TABLE audit ADD COLUMN where_json TEXT;
