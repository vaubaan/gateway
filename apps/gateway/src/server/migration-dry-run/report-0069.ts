/**
 * Migration 0069 in a dry run: it drops `mission_label_counters`, which nothing ever read: the
 * rows it counts go with the table and no mission's count moves (those live in
 * `mission_log_counters`). Never a reason to stop; the table is gone after.
 */
import type { MigrationReport } from './report-lines';

/** The table 0069 drops, and the line that counts it. */
const LABEL_COUNTERS = 'mission_label_counters';
const LABEL_COUNTER_ROWS = 'rows in mission_label_counters (read by nothing, dropped)';

export const REPORT_0069: MigrationReport = {
  version: 69,
  before: (count) => [
    { label: LABEL_COUNTER_ROWS, value: count(`SELECT COUNT(*) AS n FROM ${LABEL_COUNTERS}`) },
  ],
  after: (count) => [
    {
      label: 'mission_label_counters tables left',
      value: count(
        "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?",
        LABEL_COUNTERS,
      ),
    },
  ],
  stopped: () => [],
};
