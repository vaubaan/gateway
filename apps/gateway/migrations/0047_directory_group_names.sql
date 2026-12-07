-- Migration 0047 — a group of Entra ID shows the name its directory gives (intent
-- "See my directory's teams by their names", handbook authentication "Entra ID group
-- names").
--
-- Entra ID sends group object ids in the `groups` claim, so an Entra group's `name` is a
-- GUID. At a member's sign-in through an Entra ID sign-in provider, the gateway reads the
-- names of the groups the claim carries from Microsoft Graph, with the sign-in's own
-- access token; `name` stays the object id (the key the claims, the shares and the admin
-- rule match on).
--
--   groups.display_name   the name the directory last gave; NULL when never read.
--   groups.name_read_at   when Graph last answered for this group.
--   groups.name_state     'read' (a name came back) or 'not-readable' (Graph answered
--                         without a name, or refused the read); NULL when never read.
--   groups.last_seen_at   the last sign-in at which a member carried the group in the
--                         claim; NULL until the next one.
--
-- A Graph read that fails (a timeout, an error of Graph's own) writes nothing: the last
-- name read stays.
--
-- Portable SQL: four nullable `ADD COLUMN`s, no default, no backfill.

ALTER TABLE groups ADD COLUMN display_name TEXT;
ALTER TABLE groups ADD COLUMN name_read_at TEXT;
ALTER TABLE groups ADD COLUMN name_state TEXT CHECK (name_state IN ('read', 'not-readable'));
ALTER TABLE groups ADD COLUMN last_seen_at TEXT;
