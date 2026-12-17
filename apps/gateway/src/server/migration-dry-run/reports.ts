/**
 * What each migration of the move to the ideal model says about itself in a dry run (intent
 * "Rehearse a release's migrations on a copy of my store"; handbook migration-dry-run). A
 * migration that moves people, tokens or requests adds its report here in the commit that adds
 * its file: the counts that tell an operator what it moved, and the conditions under which it must
 * not go on a gateway.
 *
 * Numbers only. A report reads the copy through `count`, which returns one number per
 * `SELECT COUNT`; no value of a row ever reaches the report.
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
  /** Counted on the copy before any pending migration runs: the schema is the gateway's. */
  before(count: Count): readonly ReportLine[];
  /** Counted once every pending migration ran: the schema is the image's. */
  after(count: Count): readonly ReportLine[];
  /**
   * Why this migration must not go on this gateway, read from the two counts (an access it
   * widens, a key it loses). Empty when it may. Each reason is a fixed sentence and numbers.
   */
  stopped(before: readonly ReportLine[], after: readonly ReportLine[]): readonly string[];
}

/** Every report, by migration. A migration with none is listed as applied, nothing more. */
export const MIGRATION_REPORTS: readonly MigrationReport[] = [];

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
