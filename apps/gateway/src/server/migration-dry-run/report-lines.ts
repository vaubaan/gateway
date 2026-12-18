/**
 * What a migration's dry-run report is made of, apart from the list of reports so that a report
 * imports it without a cycle (handbook migration-dry-run).
 */
import type { StoreDb } from '../store/db';

/** One `SELECT COUNT(*) AS n …` on the copy. */
export type Count = (sql: string, ...params: (string | number)[]) => number;

export interface ReportLine {
  readonly label: string;
  readonly value: number;
}

export interface MigrationReport {
  /** The migration it reports on (`NNNN` of its file). */
  readonly version: number;
  /** Counted on the copy just before this migration runs: the schema it meets. */
  before(count: Count): readonly ReportLine[];
  /** Counted just after this migration ran, before the next one. */
  after(count: Count): readonly ReportLine[];
  /**
   * Why this migration must not go on this gateway, read from the two counts (an access it
   * widens, a key it loses). Empty when it may. Each reason is a fixed sentence and numbers.
   */
  stopped(before: readonly ReportLine[], after: readonly ReportLine[]): readonly string[];
}

/** `count` over a database: the one way a report reads it. */
export function countOn(db: StoreDb): Count {
  return (sql, ...params) => {
    const row = db.prepare(sql).get(...params) as { n: number } | undefined;
    return row?.n ?? 0;
  };
}

/** The value of a line by its label; a line a report does not give reads 0. */
export function valueOf(lines: readonly ReportLine[], label: string): number {
  return lines.find((l) => l.label === label)?.value ?? 0;
}
