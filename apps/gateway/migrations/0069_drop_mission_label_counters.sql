-- Migration 0069 — `mission_label_counters` goes (ideal-model Lot 1). Created by 0057 for "each
-- mission's own counters against its labels' quotas", it was never read: a mission's counts
-- live in `mission_log_counters` (mission log, label, risk, period), which every decision
-- and every claim reads. Its only writers copied or deleted rows that nothing read (the
-- label-types and resource-tree start steps), and the labels migration command
-- (`migrate-labels`) never touches it.
--
-- Dry run: `migration-dry-run.mjs` on a copy of the store reports the rows it drops before and
-- that the table is gone after (`REPORT_0069`, handbook migration-dry-run); never a reason to
-- stop. `model-check.mjs` counts the same rows ahead of the release.

DROP TABLE mission_label_counters;
