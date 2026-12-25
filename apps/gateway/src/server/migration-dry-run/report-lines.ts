/**
 * What a migration's dry-run report is made of, apart from the list of reports so that a report
 * imports it without a cycle (handbook migration-dry-run).
 */
import type { StoreDb } from '../store/db';

/** One `SELECT COUNT(*) AS n …` on the copy. */
export type Count = (sql: string, ...params: (string | number)[]) => number;

/** One `SELECT …` on the copy, its rows; for a stop that must name what blocks (`blocked`). */
export type Rows = (
  sql: string,
  ...params: (string | number)[]
) => readonly Readonly<Record<string, string | number | null>>[];

export interface ReportLine {
  readonly label: string;
  readonly value: number;
}

export interface MigrationReport {
  /** The migration it reports on (`NNNN` of its file). */
  readonly version: number;
  /**
   * Counted on the copy just before this migration runs: the schema it meets. `rows` for a
   * report whose lines are per plugin or name an id (0083); never a value of a row.
   */
  before(count: Count, rows?: Rows): readonly ReportLine[];
  /** Counted just after this migration ran, before the next one. */
  after(count: Count): readonly ReportLine[];
  /**
   * Why this migration must not go on this gateway, read from the two counts (an access it
   * widens, a key it loses). Empty when it may. Each reason is a fixed sentence and numbers.
   */
  stopped(before: readonly ReportLine[], after: readonly ReportLine[]): readonly string[];
  /**
   * What this migration takes away by design, decided before the release (0083: the rights that
   * served in 5.x and drop): said apart from the reasons to stop, never one. Each a line's label
   * and its count; empty or absent when it takes nothing away.
   */
  losses?(before: readonly ReportLine[], after: readonly ReportLine[]): readonly string[];
  /**
   * Why this migration cannot even run on this gateway, read on the copy before it runs: its own
   * guard would stop it (and the start of the gateway with it). The dry run then stops there,
   * the migration not run, each reason naming what blocks — ids and counts, never a name.
   */
  blocked?(rows: Rows): readonly string[];
  /**
   * Run on the copy before `before` and `blocked`, for what both read: temporary tables a
   * report computes once rather than in every query (0083's definitions). `release` drops them
   * before the migration runs, which may create the same names.
   */
  prepare?(exec: Exec): void;
  release?(exec: Exec): void;
}

/** One statement run on the copy, returning nothing: for `prepare` and `release` only. */
export type Exec = (sql: string) => void;

/** `count` over a database: the one way a report reads it. */
export function countOn(db: StoreDb): Count {
  return (sql, ...params) => {
    const row = db.prepare(sql).get(...params) as { n: number } | undefined;
    return row?.n ?? 0;
  };
}

/** `rows` over a database. */
export function rowsOn(db: StoreDb): Rows {
  return (sql, ...params) =>
    db.prepare(sql).all(...params) as Readonly<Record<string, string | number | null>>[];
}

/** The value of a line by its label; a line a report does not give reads 0. */
export function valueOf(lines: readonly ReportLine[], label: string): number {
  return lines.find((l) => l.label === label)?.value ?? 0;
}
