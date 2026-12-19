/**
 * Migration 0079 (five refusals; the plugin's ceiling out of the rights) in a dry run: the
 * stored refusals per old code before, per new code after, in the audit and in the mission
 * log's refused calls; and the rights that carried a rate before, none after.
 *
 * Every refusal stored under an old code is rewritten, none lost: the new codes after must add
 * up to the old ones before, in each place, and no old code may remain. A right that still has
 * a rate column after stops it.
 */
import { valueOf, type Count, type MigrationReport, type ReportLine } from './report-lines';

/** The old codes, and what each becomes (`resource-not-in-mission` splits in two). */
export const RETIRED_REFUSAL_CODES = [
  'risk-not-accepted',
  'budget-exhausted',
  'resource-not-in-mission',
] as const;
const OLD = RETIRED_REFUSAL_CODES;
const NEW = [
  'action-not-granted',
  'limit-reached',
  'resource-unsorted',
  'label-not-in-mission',
] as const;

/** Where a refusal code is stored: the audit, the mission log's refused calls. */
const PLACES = [
  {
    name: 'audit',
    count: (count: Count, code: string) =>
      count('SELECT COUNT(*) AS n FROM audit WHERE refusal_code = ?', code),
  },
  {
    name: 'refused-call events',
    count: (count: Count, code: string) =>
      count(
        `SELECT COUNT(*) AS n FROM events WHERE kind = 'call-refused' AND json_valid(details_json)
           AND json_extract(details_json, '$.refusal_code') = ?`,
        code,
      ),
  },
] as const;

const RIGHTS = 'label rights';
const RIGHTS_WITH_RATE = 'label rights carrying a rate';

/** Whether label_rights still has its rate columns: 1, or 0 once they are gone. */
const HAS_RATE = `SELECT COUNT(*) AS n FROM pragma_table_info('label_rights')
  WHERE name IN ('rate_limit', 'rate_window_seconds')`;

const sum = (lines: readonly ReportLine[], labels: readonly string[]): number =>
  labels.reduce((total, label) => total + valueOf(lines, label), 0);

export const REPORT_0079: MigrationReport = {
  version: 79,
  before: (count: Count): ReportLine[] => [
    ...PLACES.flatMap((place) =>
      [...OLD, ...NEW].map((code) => ({
        label: `${place.name} ${code}`,
        value: place.count(count, code),
      })),
    ),
    { label: RIGHTS, value: count('SELECT COUNT(*) AS n FROM label_rights') },
    {
      label: RIGHTS_WITH_RATE,
      value: count(HAS_RATE) > 0 ? count('SELECT COUNT(*) AS n FROM label_rights') : 0,
    },
  ],
  after: (count: Count): ReportLine[] => [
    ...PLACES.flatMap((place) =>
      [...NEW, ...OLD].map((code) => ({
        label: `${place.name} ${code}`,
        value: place.count(count, code),
      })),
    ),
    { label: RIGHTS, value: count('SELECT COUNT(*) AS n FROM label_rights') },
    {
      label: RIGHTS_WITH_RATE,
      value: count(HAS_RATE) > 0 ? count('SELECT COUNT(*) AS n FROM label_rights') : 0,
    },
  ],
  stopped: (before, after) => [
    ...PLACES.flatMap((place) => {
      const reasons: string[] = [];
      const was = sum(
        before,
        OLD.map((code) => `${place.name} ${code}`),
      );
      const is = sum(
        after,
        NEW.map((code) => `${place.name} ${code}`),
      );
      // The new codes may already hold refusals written since: only the old ones move.
      const already = sum(
        before,
        NEW.map((code) => `${place.name} ${code}`),
      );
      if (is - already !== was) {
        reasons.push(
          `${place.name}: ${was} refusals under an old code before, ${is - already} moved to the new codes after`,
        );
      }
      const left = sum(
        after,
        OLD.map((code) => `${place.name} ${code}`),
      );
      if (left !== 0) reasons.push(`${place.name}: ${left} refusals still under an old code after`);
      return reasons;
    }),
    ...(valueOf(after, RIGHTS) !== valueOf(before, RIGHTS)
      ? [`${RIGHTS}: ${valueOf(before, RIGHTS)} before, ${valueOf(after, RIGHTS)} after`]
      : []),
    ...(valueOf(after, RIGHTS_WITH_RATE) !== 0
      ? [`${RIGHTS_WITH_RATE}: ${valueOf(after, RIGHTS_WITH_RATE)} after, 0 expected`]
      : []),
  ],
};
