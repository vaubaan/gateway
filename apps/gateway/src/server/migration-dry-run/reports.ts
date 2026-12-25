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
import { REPORT_0069 } from './report-0069';
import { REPORT_0070 } from './report-0070';
import { REPORT_0071 } from './report-0071';
import { REPORT_0072 } from './report-0072';
import { REPORT_0073 } from './report-0073';
import { REPORT_0074 } from './report-0074';
import { REPORT_0075 } from './report-0075';
import { REPORT_0077 } from './report-0077';
import { REPORT_0078 } from './report-0078';
import { REPORT_0079 } from './report-0079';
import { REPORT_0083 } from './report-0083';
import { REPORT_0085 } from './report-0085';
import type { MigrationReport } from './report-lines';

export {
  countOn,
  rowsOn,
  valueOf,
  type Count,
  type MigrationReport,
  type ReportLine,
  type Rows,
} from './report-lines';

/** Every report, by migration. A migration with none is listed as applied, nothing more. */
export const MIGRATION_REPORTS: readonly MigrationReport[] = [
  REPORT_0069,
  REPORT_0070,
  REPORT_0071,
  REPORT_0072,
  REPORT_0073,
  REPORT_0074,
  REPORT_0075,
  REPORT_0077,
  REPORT_0078,
  REPORT_0079,
  REPORT_0083,
  REPORT_0085,
];
