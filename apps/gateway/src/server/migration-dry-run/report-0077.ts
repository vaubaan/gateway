/**
 * Migration 0077 (one request, of five sorts) in a dry run: the requests per kind before, per
 * sort after, and the open ones. No claim, approval request or request for a label may be lost,
 * and none of them that was open may close: only the one-call permission requests close, and the
 * requests for an account go (ADR a-refused-call-raises-one-request-of-five-sorts).
 */
import { valueOf, type Count, type MigrationReport, type ReportLine } from './report-lines';

/** What each kept kind of the old table became, with its two labels: before and after. */
const KEPT = [
  { kind: "kind = 'claim'", sort: 'reset-counter', before: 'claims' },
  { kind: "kind = 'approval'", sort: 'approve-call', before: 'approval requests' },
  {
    kind: "kind = 'permission' AND label_id IS NOT NULL",
    sort: 'add-label',
    before: 'requests for a label',
  },
] as const;

const SORTS = ['sort-resource', 'add-label', 'grant-action', 'reset-counter', 'approve-call'];

const OPEN = "state = 'open'";

export const REPORT_0077: MigrationReport = {
  version: 77,
  before: (count: Count): ReportLine[] => [
    ...KEPT.map((k) => ({
      label: k.before,
      value: count(`SELECT COUNT(*) AS n FROM requests WHERE ${k.kind}`),
    })),
    {
      label: 'requests for an account (deleted)',
      value: count(
        `SELECT COUNT(*) AS n FROM requests
         WHERE kind = 'permission' AND label_id IS NULL AND service IS NOT NULL`,
      ),
    },
    {
      label: 'one-call permission requests',
      value: count(
        `SELECT COUNT(*) AS n FROM requests
         WHERE kind = 'permission' AND label_id IS NULL AND service IS NULL`,
      ),
    },
    { label: 'open requests', value: count(`SELECT COUNT(*) AS n FROM requests WHERE ${OPEN}`) },
    ...KEPT.map((k) => ({
      label: `open ${k.before}`,
      value: count(`SELECT COUNT(*) AS n FROM requests WHERE ${k.kind} AND ${OPEN}`),
    })),
    {
      label: 'open one-call permission requests (closed)',
      value: count(
        `SELECT COUNT(*) AS n FROM requests
         WHERE kind = 'permission' AND label_id IS NULL AND service IS NULL AND ${OPEN}`,
      ),
    },
  ],
  after: (count: Count): ReportLine[] => [
    ...SORTS.map((sort) => ({
      label: `requests ${sort}`,
      value: count('SELECT COUNT(*) AS n FROM requests WHERE sort = ?', sort),
    })),
    { label: 'open requests', value: count(`SELECT COUNT(*) AS n FROM requests WHERE ${OPEN}`) },
    ...SORTS.map((sort) => ({
      label: `open requests ${sort}`,
      value: count(`SELECT COUNT(*) AS n FROM requests WHERE sort = ? AND ${OPEN}`, sort),
    })),
  ],
  stopped: (before, after) =>
    KEPT.flatMap((k) => {
      const reasons: string[] = [];
      const [was, is] = [valueOf(before, k.before), valueOf(after, `requests ${k.sort}`)];
      if (is !== was) reasons.push(`${k.before}: ${was} before, ${is} ${k.sort} after`);
      const [open, stillOpen] = [
        valueOf(before, `open ${k.before}`),
        valueOf(after, `open requests ${k.sort}`),
      ];
      if (stillOpen !== open) {
        reasons.push(`open ${k.before}: ${open} before, ${stillOpen} open ${k.sort} after`);
      }
      return reasons;
    }),
};
