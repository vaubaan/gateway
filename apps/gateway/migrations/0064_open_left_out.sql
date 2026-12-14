-- Migration 0064 — "open" is a label a mission picks, ticked by default (ADR
-- each-label-carries-its-rights-a-mission-picks-labels, amendment 2026-12-14): it now carries
-- rights, so the mission creator may leave it out. What is stored is the untick, never the
-- tick, so a mission issued or migrated before holds "open" exactly when it holds a label of the
-- account, and the labels migration command (which rewrites `mission_labels` and never writes
-- "open") keeps an untick when it runs again.
--
--   mission_open_left_out   the accounts on which a mission leaves "open" out.
--   mission_held_labels     the one reading of the labels a mission holds: its picks, plus the
--                           account's "open" when it picks any label of that account and has
--                           not left it out. Nothing else infers "open".

CREATE TABLE mission_open_left_out (
  mission_id  TEXT NOT NULL,
  account_id  TEXT NOT NULL,
  PRIMARY KEY (mission_id, account_id),
  FOREIGN KEY (mission_id, account_id) REFERENCES mission_accounts (mission_id, account_id) ON DELETE CASCADE
) STRICT; -- sqlite: STRICT

CREATE VIEW mission_held_labels AS
  SELECT mission_id, account_id, label_id FROM mission_labels
  UNION
  SELECT DISTINCT m.mission_id, m.account_id, l.id
  FROM mission_labels m
  JOIN labels l ON l.account_id = m.account_id AND l.builtin = 'open'
  WHERE NOT EXISTS (
    SELECT 1 FROM mission_open_left_out o
    WHERE o.mission_id = m.mission_id AND o.account_id = m.account_id
  );
