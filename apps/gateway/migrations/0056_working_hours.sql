-- Migration 0056 — a person's working hours (spec vocabulary "Working hours", §4.1 "Usual
-- answer time"): the days and hours they usually answer, in their time zone.
--
--   days          ISO weekdays, comma-separated, ascending ("1,2,3,4,5"); may be empty
--   start_minute  minutes after midnight, 0 to 1439
--   end_minute    after start_minute, at most 1440 (24:00)
--   time_zone     an IANA zone name, checked by the application
--
-- No row: Monday to Friday 9:00 to 18:00, read in UTC. Nothing is backfilled.

CREATE TABLE user_working_hours (
  user_id       TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  days          TEXT NOT NULL,
  start_minute  INTEGER NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute    INTEGER NOT NULL CHECK (end_minute BETWEEN 1 AND 1440),
  time_zone     TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  CHECK (end_minute > start_minute)
) STRICT;
